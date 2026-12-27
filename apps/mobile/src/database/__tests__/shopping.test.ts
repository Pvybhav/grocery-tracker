import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { HouseholdMembership, User } from '@grocery/shared';
import { initializeDatabase } from '../initialize';
import { createInventoryRepository } from '../inventory';
import { createSyncRepository } from '../sync';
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
    const sync = createSyncRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Oats',
      category: 'Grains',
      baseUnit: 'kg',
      quantity: 1,
      lowStockThreshold: 5,
      expiresAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10),
    });

    const listId = await shopping.createShoppingList(
      household.id,
      'Weekly groceries',
    );
    await shopping.addShoppingListItem(listId, 'Oats', 2, 3.25, 'kg');
    const [list] = await shopping.listShoppingLists(household.id);
    const item = list?.items[0];
    assert.ok(item);
    assert.equal(item.unitPrice, 3.25);
    assert.equal(item.checked, false);

    await shopping.setShoppingListItemChecked(household.id, item.id, true, {
      updateCurrentPrice: true,
      expiresAt: '2026-06-15',
    });
    const checkedList = (await shopping.listShoppingLists(household.id))[0];
    assert.equal(checkedList?.items[0]?.checked, true);
    assert.equal(checkedList?.items[0]?.stockAdded, true);
    assert.equal(checkedList?.items[0]?.baseUnit, 'kg');
    assert.ok(checkedList?.items[0]?.checkedAt);
    const pendingChanges = await sync.listPendingOutbox(household.id, 100);
    const syncedShoppingItem = pendingChanges.find(
      (change) =>
        change.entityType === 'shopping_list_item' &&
        change.entityId === item.id,
    );
    const syncedPurchaseTransaction = pendingChanges.find(
      (change) =>
        change.entityType === 'stock_transaction' &&
        change.payload.purchase_unit_price === 3.25,
    );
    assert.equal(syncedShoppingItem?.payload.base_unit, 'kg');
    assert.equal(syncedShoppingItem?.payload.stock_added, 1);
    assert.equal(syncedPurchaseTransaction?.payload.purchase_unit_price, 3.25);
    const [updatedPantryItem] = await inventory.listInventory(household.id);
    const syncedGroceryItem = pendingChanges.find(
      (change) =>
        change.entityType === 'grocery_item' &&
        change.entityId === updatedPantryItem?.id,
    );
    assert.equal(syncedGroceryItem?.payload.current_unit_price, 3.25);
    assert.equal(updatedPantryItem?.totalQuantity, 3);
    assert.equal(updatedPantryItem?.currentUnitPrice, 3.25);
    assert.equal(
      updatedPantryItem?.batches.find((batch) => batch.quantity === 2)
        ?.expiresAt,
      '2026-06-15T00:00:00.000Z',
    );

    await shopping.setShoppingListItemChecked(household.id, item.id, false);
    assert.equal(
      (await getDashboardInsightsWithDatabase(database.adapter, household.id))
        .currentMonthSpend,
      6.5,
    );
    await shopping.setShoppingListItemChecked(household.id, item.id, true);
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.totalQuantity,
      5,
    );
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.currentUnitPrice,
      3.25,
    );

    const insights = await getDashboardInsightsWithDatabase(
      database.adapter,
      household.id,
    );
    assert.equal(insights.inventoryItemCount, 1);
    assert.equal(insights.lowStockItems[0]?.name, 'Oats');
    assert.equal(insights.expiringSoonItems[0]?.name, 'Oats');
    assert.equal(insights.currentMonthSpend, 13);
    assert.equal(insights.frequentlyPurchasedItem?.name, 'Oats');

    const [pantryItem] = await inventory.listInventory(household.id);
    const batchToUse = pantryItem?.batches.find(
      ({ quantity }) => quantity >= 1,
    );
    assert.ok(batchToUse);
    await inventory.consumeStock(household.id, batchToUse.id, 1);
    assert.equal(
      (await getDashboardInsightsWithDatabase(database.adapter, household.id))
        .currentMonthSpend,
      13,
    );

    const report = await getExpenseReportWithDatabase(
      database.adapter,
      household.id,
      '2000-01-01T00:00:00.000Z',
      '9999-01-01T00:00:00.000Z',
    );
    assert.equal(report.total, 13);
    assert.deepEqual(
      report.byCategory.map(({ category, amount }) => [category, amount]),
      [['Grains', 13]],
    );

    await shopping.archiveShoppingList(household.id, listId);
    assert.deepEqual(await shopping.listShoppingLists(household.id), []);
  } finally {
    database.close();
  }
});

test('checking an item again after unchecking adds its quantity to pantry stock', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const shopping = createShoppingRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    const listId = await shopping.createShoppingList(
      household.id,
      'Weekly groceries',
    );
    await shopping.addShoppingListItem(listId, 'Lemons', 4, 1.5, 'pcs');
    const shoppingItem = (await shopping.listShoppingLists(household.id))[0]
      ?.items[0];
    assert.ok(shoppingItem);

    await shopping.setShoppingListItemChecked(
      household.id,
      shoppingItem.id,
      true,
    );
    const firstPurchaseAt = (await shopping.listShoppingLists(household.id))[0]
      ?.items[0]?.checkedAt;
    assert.ok(firstPurchaseAt);
    await shopping.setShoppingListItemChecked(
      household.id,
      shoppingItem.id,
      false,
    );
    await shopping.setShoppingListItemChecked(
      household.id,
      shoppingItem.id,
      true,
    );
    const secondPurchaseAt = (await shopping.listShoppingLists(household.id))[0]
      ?.items[0]?.checkedAt;
    assert.ok(secondPurchaseAt);
    assert.ok(Date.parse(secondPurchaseAt) > Date.parse(firstPurchaseAt));

    const [pantryItem] = await inventory.listInventory(household.id);
    assert.equal(pantryItem?.name, 'Lemons');
    assert.equal(pantryItem?.baseUnit, 'pcs');
    assert.equal(pantryItem?.totalQuantity, 8);

    const [latestPurchase] = await inventory.listStockTransactions(
      household.id,
    );
    assert.ok(latestPurchase);
    assert.equal(
      (
        await getExpenseReportWithDatabase(
          database.adapter,
          household.id,
          '2000-01-01T00:00:00.000Z',
          '9999-01-01T00:00:00.000Z',
        )
      ).total,
      12,
    );
    await inventory.undoStockTransaction(household.id, latestPurchase.id);
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.totalQuantity,
      4,
    );
    assert.equal(
      (
        await getExpenseReportWithDatabase(
          database.adapter,
          household.id,
          '2000-01-01T00:00:00.000Z',
          '9999-01-01T00:00:00.000Z',
        )
      ).total,
      6,
    );
    const reopenedItem = (await shopping.listShoppingLists(household.id))[0]
      ?.items[0];
    assert.equal(reopenedItem?.checked, false);
    assert.equal(reopenedItem?.stockAdded, false);
  } finally {
    database.close();
  }
});

test('purchases require a price and only replace the saved pantry price by choice', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const shopping = createShoppingRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    const listId = await shopping.createShoppingList(household.id, 'Weekly');
    await shopping.addShoppingListItem(listId, 'Oats', 1, 1.5, 'kg');
    await shopping.addShoppingListItem(listId, 'Oats', 1, undefined, 'kg');
    const [list] = await shopping.listShoppingLists(household.id);
    const firstItem = list?.items[0];
    const secondItem = list?.items[1];
    assert.ok(firstItem);
    assert.ok(secondItem);
    assert.equal(secondItem.unitPrice, null);

    await shopping.setShoppingListItemChecked(
      household.id,
      firstItem.id,
      true,
      { updateCurrentPrice: true },
    );
    await assert.rejects(
      shopping.setShoppingListItemChecked(household.id, secondItem.id, true),
      /Enter a unit price/i,
    );
    await shopping.setShoppingListItemChecked(
      household.id,
      secondItem.id,
      true,
      { unitPrice: 2.5 },
    );

    const [pantryItem] = await inventory.listInventory(household.id);
    assert.equal(pantryItem?.totalQuantity, 2);
    assert.equal(pantryItem?.currentUnitPrice, 1.5);
    const updatedList = (await shopping.listShoppingLists(household.id))[0];
    assert.equal(
      updatedList?.items.find(({ id: itemId }) => itemId === secondItem.id)
        ?.unitPrice,
      2.5,
    );
  } finally {
    database.close();
  }
});

test('shopping items move between active lists but purchased items stay put', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const shopping = createShoppingRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    const firstListId = await shopping.createShoppingList(
      household.id,
      'First',
    );
    const secondListId = await shopping.createShoppingList(
      household.id,
      'Second',
    );
    await shopping.addShoppingListItem(firstListId, 'Apples', 3, 1.5, 'pcs');
    const firstItem = (await shopping.listShoppingLists(household.id)).find(
      ({ id: listId }) => listId === firstListId,
    )?.items[0];
    assert.ok(firstItem);

    await shopping.moveShoppingListItem(
      household.id,
      firstItem.id,
      secondListId,
    );
    const lists = await shopping.listShoppingLists(household.id);
    assert.equal(
      lists.find(({ id: listId }) => listId === firstListId)?.items.length,
      0,
    );
    const movedItem = lists.find(({ id: listId }) => listId === secondListId)
      ?.items[0];
    assert.equal(movedItem?.name, 'Apples');
    assert.equal(movedItem?.quantity, 3);
    assert.equal(movedItem?.unitPrice, 1.5);

    await shopping.setShoppingListItemChecked(household.id, firstItem.id, true);
    await assert.rejects(
      shopping.moveShoppingListItem(household.id, firstItem.id, firstListId),
      /purchased items cannot be moved/i,
    );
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
      shopping.addShoppingListItem(listId, '   ', 1, 0),
      ShoppingError,
    );
    await assert.rejects(
      shopping.addShoppingListItem(listId, 'Milk', -1, 1),
      ShoppingError,
    );
    await assert.rejects(
      shopping.addShoppingListItem(listId, 'Milk', 1, Number.NaN),
      ShoppingError,
    );
    await shopping.addShoppingListItem(listId, 'Milk', 1);
    const shoppingItem = (await shopping.listShoppingLists(household.id))[0]
      ?.items[0];
    assert.equal(shoppingItem?.unitPrice, null);
    await shopping.addShoppingListItem(listId, 'Milk', 1, 0);
    const item = (await shopping.listShoppingLists(household.id))[0]?.items[1];
    assert.ok(item);
    await assert.rejects(
      shopping.setShoppingListItemChecked('another-household', item.id, true),
      ShoppingError,
    );
  } finally {
    database.close();
  }
});
