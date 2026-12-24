import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { HouseholdMembership, User } from '@grocery/shared';
import { initializeDatabase } from '../initialize';
import { createInventoryRepository } from '../inventory';
import {
  getDashboardInsightsWithDatabase,
  getExpenseReportWithDatabase,
} from '../reports';
import { createShoppingRepository, ShoppingError } from '../shopping';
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

test('shopping lists track checked purchases, expenses, and household insights', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const shopping = createShoppingRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Oats',
      category: 'Grains',
      baseUnit: 'kg',
      quantity: 1,
      lowStockThreshold: 2,
      expiresAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10),
    });

    const listId = await shopping.createShoppingList(
      household.id,
      'Weekly groceries',
    );
    await shopping.addShoppingListItem(listId, 'Oats', 2, 3.25);
    const [list] = await shopping.listShoppingLists(household.id);
    const item = list?.items[0];
    assert.ok(item);
    assert.equal(item.unitPrice, 3.25);
    assert.equal(item.checked, false);

    await shopping.setShoppingListItemChecked(household.id, item.id, true);
    const checkedList = (await shopping.listShoppingLists(household.id))[0];
    assert.equal(checkedList?.items[0]?.checked, true);
    assert.ok(checkedList?.items[0]?.checkedAt);

    const insights = await getDashboardInsightsWithDatabase(
      database.adapter,
      household.id,
    );
    assert.equal(insights.inventoryItemCount, 1);
    assert.equal(insights.lowStockItems[0]?.name, 'Oats');
    assert.equal(insights.expiringSoonItems[0]?.name, 'Oats');
    assert.equal(insights.currentMonthSpend, 6.5);
    assert.equal(insights.frequentlyPurchasedItem?.name, 'Oats');

    const report = await getExpenseReportWithDatabase(
      database.adapter,
      household.id,
      '2000-01-01T00:00:00.000Z',
      '9999-01-01T00:00:00.000Z',
    );
    assert.equal(report.total, 6.5);
    assert.deepEqual(
      report.byCategory.map(({ category, amount }) => [category, amount]),
      [['Grains', 6.5]],
    );

    await shopping.archiveShoppingList(household.id, listId);
    assert.deepEqual(await shopping.listShoppingLists(household.id), []);
  } finally {
    database.close();
  }
});

test('shopping repositories reject invalid input and cross-household item updates', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const shopping = createShoppingRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    const listId = await shopping.createShoppingList(household.id, 'Errands');

    await assert.rejects(
      shopping.addShoppingListItem(listId, '   ', 1),
      ShoppingError,
    );
    await assert.rejects(
      shopping.addShoppingListItem(listId, 'Milk', -1),
      ShoppingError,
    );
    await shopping.addShoppingListItem(listId, 'Milk', 1);
    const item = (await shopping.listShoppingLists(household.id))[0]?.items[0];
    assert.ok(item);
    await assert.rejects(
      shopping.setShoppingListItemChecked('another-household', item.id, true),
      ShoppingError,
    );
  } finally {
    database.close();
  }
});
