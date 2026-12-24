import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { HouseholdMembership, User } from '@grocery/shared';
import { initializeDatabase } from '../initialize';
import { createInventoryRepository, InventoryError } from '../inventory';
import type { SqliteDatabase } from '../types';

function createTestDatabase(): {
  adapter: SqliteDatabase;
  close: () => void;
} {
  const raw = new DatabaseSync(':memory:');
  const adapter: SqliteDatabase = {
    async execAsync(source) {
      raw.exec(source);
    },
    async getFirstAsync<T>(
      source: string,
      ...params: (string | number | null)[]
    ) {
      return (raw.prepare(source).get(...params) as T | undefined) ?? null;
    },
    async getAllAsync<T>(
      source: string,
      ...params: (string | number | null)[]
    ) {
      return raw.prepare(source).all(...params) as T[];
    },
    async runAsync(source: string, ...params: (string | number | null)[]) {
      const result = raw.prepare(source).run(...params);
      return {
        changes: Number(result.changes),
        lastInsertRowId: Number(result.lastInsertRowid),
      };
    },
    async withTransactionAsync(task) {
      raw.exec('BEGIN');
      try {
        await task();
        raw.exec('COMMIT');
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { adapter, close: () => raw.close() };
}

const user: User = {
  id: 'user-1',
  email: 'person@example.com',
  displayName: 'Pantry owner',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const household: HouseholdMembership = {
  id: 'household-1',
  name: 'Home',
  ownerId: user.id,
  role: 'owner' as HouseholdMembership['role'],
  createdAt: '2026-01-01T00:00:00.000Z',
};

test('restocks create dated batches and consume records atomic stock transactions', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const inventory = createInventoryRepository(
      database.adapter,
      () => `id-${++id}`,
    );
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Milk',
      category: 'Dairy',
      baseUnit: 'cartons',
      quantity: 3,
      expiresAt: '2026-07-01',
      storageLocation: 'Fridge',
    });
    await inventory.addStock({
      householdId: household.id,
      name: 'milk',
      baseUnit: 'cartons',
      quantity: 2,
    });

    let items = await inventory.listInventory(household.id);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.totalQuantity, 5);
    assert.equal(items[0]?.batches.length, 2);

    const firstBatchId = items[0]?.batches[0]?.id;
    assert.ok(firstBatchId);
    await inventory.consumeStock(household.id, firstBatchId, 1.5);

    items = await inventory.listInventory(household.id);
    assert.equal(items[0]?.totalQuantity, 3.5);
    assert.equal(items[0]?.batches[0]?.quantity, 1.5);
    assert.deepEqual(
      (await inventory.listStockTransactions(household.id)).map(
        ({ reason, changeAmount }) => [reason, changeAmount],
      ),
      [
        ['consumed', -1.5],
        ['restock', 2],
        ['restock', 3],
      ],
    );
  } finally {
    database.close();
  }
});

test('stock cannot be reduced below zero and failed updates leave no transaction', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const inventory = createInventoryRepository(
      database.adapter,
      () => `id-${++id}`,
    );
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Rice',
      baseUnit: 'kg',
      quantity: 1,
    });
    const [item] = await inventory.listInventory(household.id);
    const batch = item?.batches[0];
    assert.ok(batch);

    await assert.rejects(
      inventory.consumeStock(household.id, batch.id, 2),
      InventoryError,
    );
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.totalQuantity,
      1,
    );
    assert.equal(
      (await inventory.listStockTransactions(household.id)).length,
      1,
    );
    await assert.rejects(
      inventory.addStock({
        householdId: household.id,
        name: 'Rice',
        baseUnit: 'bags',
        quantity: 1,
      }),
      InventoryError,
    );
    await assert.rejects(
      inventory.addStock({
        householdId: household.id,
        name: 'Beans',
        baseUnit: 'cans',
        quantity: 1,
        expiresAt: '2040-02-31',
      }),
      InventoryError,
    );
  } finally {
    database.close();
  }
});
