import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { HouseholdMembership, User } from '@grocery/shared';
import { initializeDatabase } from '../initialize';
import { createInventoryRepository, InventoryError } from '../inventory';
import { createShoppingRepository } from '../shopping';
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

test('undoing stock use restores the same batch and removes its activity', async () => {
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
      name: 'Rice',
      baseUnit: 'kg',
      quantity: 5,
      lowStockThreshold: 4,
    });
    const [item] = await inventory.listInventory(household.id);
    const batch = item?.batches[0];
    assert.ok(batch);
    await inventory.consumeStock(household.id, batch.id, 2);
    const [consumption] = await inventory.listStockTransactions(household.id);
    assert.ok(consumption);

    const result = await inventory.undoStockTransaction(
      household.id,
      consumption.id,
    );
    assert.equal(result.changeAmount, -2);
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.totalQuantity,
      5,
    );
    assert.equal(
      (await shopping.listShoppingLists(household.id))[0]?.items.length,
      1,
    );
    const remainingActivity = await inventory.listStockTransactions(
      household.id,
    );
    assert.equal(remainingActivity.length, 1);
    assert.equal(remainingActivity[0]?.changeAmount, 5);
    const deleteMutation = await database.adapter.getFirstAsync<{
      operation: string;
    }>(
      `SELECT operation FROM outbox
       WHERE entity_type = 'stock_transaction' AND entity_id = ?
       ORDER BY rowid DESC LIMIT 1`,
      consumption.id,
    );
    assert.equal(deleteMutation?.operation, 'delete');
    await assert.rejects(
      inventory.undoStockTransaction(household.id, consumption.id),
      /no longer available/i,
    );
  } finally {
    database.close();
  }
});

test('restock undo requires its remaining quantity and reopens its purchase item', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const shopping = createShoppingRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    const listId = await shopping.createShoppingList(household.id, 'Weekly');
    await shopping.addShoppingListItem(listId, 'Milk', 2, 0, 'cartons');
    const list = (await shopping.listShoppingLists(household.id))[0];
    const shoppingItem = list?.items[0];
    assert.ok(shoppingItem);
    await shopping.setShoppingListItemChecked(
      household.id,
      shoppingItem.id,
      true,
    );
    const [restock] = await inventory.listStockTransactions(household.id);
    assert.ok(restock);

    const result = await inventory.undoStockTransaction(
      household.id,
      restock.id,
    );
    assert.equal(result.changeAmount, 2);
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.totalQuantity,
      0,
    );
    const updatedList = (await shopping.listShoppingLists(household.id))[0];
    assert.equal(updatedList?.items[0]?.checked, false);
    assert.equal(updatedList?.items[0]?.stockAdded, false);
    assert.deepEqual(await inventory.listStockTransactions(household.id), []);

    await inventory.addStock({
      householdId: household.id,
      name: 'Rice',
      baseUnit: 'kg',
      quantity: 5,
    });
    const rice = (await inventory.listInventory(household.id)).find(
      ({ name }) => name === 'Rice',
    );
    const riceBatch = rice?.batches[0];
    assert.ok(riceBatch);
    await inventory.consumeStock(household.id, riceBatch.id, 2);
    const riceRestock = (
      await inventory.listStockTransactions(household.id)
    ).find(({ reason }) => reason === 'restock');
    assert.ok(riceRestock);
    await assert.rejects(
      inventory.undoStockTransaction(household.id, riceRestock.id),
      /already been used/i,
    );
    assert.equal(
      (await inventory.listInventory(household.id)).find(
        ({ name }) => name === 'Rice',
      )?.totalQuantity,
      3,
    );
  } finally {
    database.close();
  }
});

test('saved pantry items can be edited and restocked without duplicating them', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const inventory = createInventoryRepository(
      database.adapter,
      () => `id-${++id}`,
    );
    await inventory.provisionLocalHousehold(user, household);
    await inventory.createInventoryItem({
      householdId: household.id,
      name: 'Rolled oats',
      category: 'Grains',
      baseUnit: 'kg',
      lowStockThreshold: 1,
    });

    const [savedItem] = await inventory.listInventory(household.id);
    assert.ok(savedItem);
    assert.equal(savedItem.totalQuantity, 0);
    assert.equal(savedItem.baseUnit, 'kg');
    await assert.rejects(
      inventory.createInventoryItem({
        householdId: household.id,
        name: 'rolled oats',
        baseUnit: 'kg',
      }),
      /already exists/i,
    );

    await inventory.updateInventoryItem(household.id, savedItem.id, {
      name: 'Oats',
      category: 'Breakfast',
      baseUnit: 'g',
      lowStockThreshold: 500,
    });
    await inventory.addStock({
      householdId: household.id,
      name: 'Oats',
      category: 'Breakfast',
      baseUnit: 'g',
      quantity: 800,
      unitPrice: 2.5,
      lowStockThreshold: 500,
    });

    const [restockedItem] = await inventory.listInventory(household.id);
    assert.equal(restockedItem?.name, 'Oats');
    assert.equal(restockedItem?.baseUnit, 'g');
    assert.equal(restockedItem?.totalQuantity, 800);
    assert.equal(restockedItem?.currentUnitPrice, 2.5);
    await inventory.addStock({
      householdId: household.id,
      name: 'Oats',
      baseUnit: 'g',
      quantity: 1,
      unitPrice: 3.25,
    });
    const [stockedUpItem] = await inventory.listInventory(household.id);
    assert.equal(stockedUpItem?.totalQuantity, 801);
    assert.equal(stockedUpItem?.currentUnitPrice, 3.25);
    await assert.rejects(
      inventory.updateInventoryItem(household.id, savedItem.id, {
        name: 'Oats',
        category: 'Breakfast',
        baseUnit: 'kg',
        lowStockThreshold: 1,
      }),
      /unit cannot be changed/i,
    );
  } finally {
    database.close();
  }
});

test('deleting a pantry item clears its stock and preserves shopping names', async () => {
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
      name: 'Milk',
      baseUnit: 'cartons',
      quantity: 2,
    });
    const [item] = await inventory.listInventory(household.id);
    assert.ok(item);

    const listId = await shopping.createShoppingList(household.id, 'Weekly');
    await shopping.addShoppingListItem(listId, item.name, 1, 0, 'cartons');
    await inventory.deleteInventoryItem(household.id, item.id);

    assert.deepEqual(await inventory.listInventory(household.id), []);
    const savedShoppingItem = await database.adapter.getFirstAsync<{
      name: string;
      grocery_item_id: string | null;
    }>(
      `SELECT i.name, i.grocery_item_id
       FROM shopping_list_items i WHERE i.shopping_list_id = ?`,
      listId,
    );
    assert.equal(savedShoppingItem?.name, 'Milk');
    assert.equal(savedShoppingItem?.grocery_item_id, null);

    const deletes = await database.adapter.getAllAsync<{
      entity_type: string;
      household_id: string;
    }>(
      `SELECT entity_type, json_extract(payload, '$.household_id') AS household_id
       FROM outbox WHERE operation = 'delete'`,
    );
    assert.deepEqual(
      deletes.map(({ entity_type, household_id }) => [
        entity_type,
        household_id,
      ]),
      [
        ['stock_transaction', household.id],
        ['inventory_batch', household.id],
        ['grocery_item', household.id],
      ],
    );
  } finally {
    database.close();
  }
});

test('crossing low stock adds one cumulative item to an active restock list', async () => {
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
      name: 'Rice',
      baseUnit: 'kg',
      quantity: 5,
      lowStockThreshold: 3,
    });
    const [pantryItem] = await inventory.listInventory(household.id);
    const batch = pantryItem?.batches[0];
    assert.ok(batch);

    const firstUse = await inventory.consumeStock(household.id, batch.id, 2);
    assert.equal(firstUse.remainingQuantity, 3);
    assert.equal(firstUse.restockQuantityAdded, 2);
    const depleted = await inventory.consumeStock(household.id, batch.id, 3);
    assert.equal(depleted.depleted, true);
    assert.equal(depleted.restockQuantityAdded, 3);

    const lists = await shopping.listShoppingLists(household.id);
    assert.equal(lists.length, 1);
    assert.equal(lists[0]?.title, 'Restock');
    assert.equal(lists[0]?.items.length, 1);
    assert.equal(lists[0]?.items[0]?.quantity, 5);
    assert.equal(lists[0]?.items[0]?.baseUnit, 'kg');
  } finally {
    database.close();
  }
});
