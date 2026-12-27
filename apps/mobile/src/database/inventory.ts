import type { HouseholdMembership, User } from '@grocery/shared';
import {
  nextStockTransactionTimestamp,
  withDatabaseTransaction,
} from './transaction';
import type { SqliteDatabase } from './types';
import { LocalDatabaseError } from './errors';
import { notifyLocalDataChanged } from '../sync/local-change-events';

export interface InventoryBatch {
  id: string;
  quantity: number;
  expiresAt: string | null;
  storageLocation: string | null;
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  householdId: string;
  name: string;
  category: string | null;
  baseUnit: string;
  currentUnitPrice: number | null;
  lowStockThreshold: number;
  totalQuantity: number;
  batches: InventoryBatch[];
}

export interface StockTransaction {
  id: string;
  groceryItemId: string;
  itemName: string;
  batchId: string | null;
  changeAmount: number;
  baseUnit: string;
  reason: string;
  createdAt: string;
}

export interface StockConsumptionResult {
  itemId: string;
  itemName: string;
  baseUnit: string;
  remainingQuantity: number;
  depleted: boolean;
  restockQuantityAdded: number;
}

export interface StockUndoResult {
  itemName: string;
  changeAmount: number;
  baseUnit: string;
}

export interface AddStockInput {
  householdId: string;
  name: string;
  category?: string;
  baseUnit: string;
  quantity: number;
  unitPrice?: number;
  lowStockThreshold?: number;
  expiresAt?: string;
  storageLocation?: string;
}

export interface CreateInventoryItemInput {
  householdId: string;
  name: string;
  category?: string;
  baseUnit: string;
  lowStockThreshold?: number;
}

export interface UpdateInventoryItemInput {
  name: string;
  category?: string;
  baseUnit: string;
  lowStockThreshold: number;
}

interface InventoryItemQueryRow {
  id: string;
  household_id: string;
  name: string;
  category: string | null;
  base_unit: string;
  current_unit_price: number | null;
  low_stock_threshold: number;
  batch_id: string | null;
  quantity: number | null;
  expires_at: string | null;
  storage_location: string | null;
  batch_created_at: string | null;
}

interface StockTransactionQueryRow {
  id: string;
  grocery_item_id: string;
  item_name: string;
  batch_id: string | null;
  change_amount: number;
  base_unit: string;
  reason: string;
  created_at: string;
}

export class InventoryError extends LocalDatabaseError {
  constructor(message: string) {
    super(message);
    this.name = 'InventoryError';
  }
}

function assertText(value: string, label: string, maximum: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum) {
    throw new InventoryError(
      `${label} is required and must be at most ${maximum} characters`,
    );
  }
  return normalized;
}

function normalizeExpiration(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const parsedDate = new Date(Date.UTC(year, month - 1, day));
    if (
      parsedDate.getUTCFullYear() !== year ||
      parsedDate.getUTCMonth() !== month - 1 ||
      parsedDate.getUTCDate() !== day
    ) {
      throw new InventoryError('Expiration date must be a valid date');
    }
    return parsedDate.toISOString();
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new InventoryError('Expiration date must be a valid date');
  }
  return parsed.toISOString();
}

function assertQuantity(quantity: number): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new InventoryError('Quantity must be greater than zero');
  }
}

async function provisionLocalHouseholdWithDatabase(
  database: SqliteDatabase,
  user: User,
  household: HouseholdMembership,
): Promise<void> {
  const now = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    await database.runAsync(
      `INSERT INTO users (id, email, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         email = excluded.email,
         display_name = excluded.display_name,
         updated_at = excluded.updated_at`,
      user.id,
      user.email,
      user.displayName,
      user.createdAt,
      user.updatedAt,
    );
    if (household.ownerId !== user.id) {
      await database.runAsync(
        `INSERT OR IGNORE INTO users (id, email, display_name, created_at, updated_at)
         VALUES (?, NULL, 'Household owner', ?, ?)`,
        household.ownerId,
        now,
        now,
      );
    }
    await database.runAsync(
      `INSERT INTO households (id, name, owner_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         updated_at = excluded.updated_at`,
      household.id,
      household.name,
      household.ownerId,
      household.createdAt,
      now,
    );
    await database.runAsync(
      `INSERT INTO household_members (household_id, user_id, role, joined_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(household_id, user_id) DO UPDATE SET role = excluded.role`,
      household.id,
      user.id,
      household.role,
      now,
    );
  });
}

async function listInventoryWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<InventoryItem[]> {
  return readInventory(database, householdId);
}

async function createInventoryItemWithDatabase(
  database: SqliteDatabase,
  input: CreateInventoryItemInput,
  makeId: () => string,
): Promise<void> {
  const name = assertText(input.name, 'Item name', 120);
  const baseUnit = assertText(input.baseUnit, 'Unit', 32);
  const category = input.category?.trim().slice(0, 60) || null;
  const lowStockThreshold = input.lowStockThreshold ?? 0;
  if (!Number.isFinite(lowStockThreshold) || lowStockThreshold < 0) {
    throw new InventoryError('Low-stock threshold cannot be negative');
  }
  const now = new Date().toISOString();

  await withDatabaseTransaction(database, async () => {
    const household = await database.getFirstAsync<{ id: string }>(
      'SELECT id FROM households WHERE id = ?',
      input.householdId,
    );
    if (!household)
      throw new InventoryError('Household is not available in local storage');
    const duplicate = await database.getFirstAsync<{ id: string }>(
      `SELECT id FROM grocery_items
       WHERE household_id = ? AND name = ? COLLATE NOCASE`,
      input.householdId,
      name,
    );
    if (duplicate) {
      throw new InventoryError(
        'This pantry item already exists. Search for it and restock it instead.',
      );
    }

    await database.runAsync(
      `INSERT INTO grocery_items
        (id, household_id, name, category, base_unit, low_stock_threshold, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      makeId(),
      input.householdId,
      name,
      category,
      baseUnit,
      lowStockThreshold,
      now,
      now,
    );
  });
}

async function updateInventoryItemWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  itemId: string,
  input: UpdateInventoryItemInput,
): Promise<void> {
  const name = assertText(input.name, 'Item name', 120);
  const baseUnit = assertText(input.baseUnit, 'Unit', 32);
  const category = input.category?.trim().slice(0, 60) || null;
  if (
    !Number.isFinite(input.lowStockThreshold) ||
    input.lowStockThreshold < 0
  ) {
    throw new InventoryError('Low-stock threshold cannot be negative');
  }
  const now = new Date().toISOString();

  await withDatabaseTransaction(database, async () => {
    const item = await database.getFirstAsync<{
      id: string;
      base_unit: string;
    }>(
      `SELECT id, base_unit FROM grocery_items
       WHERE id = ? AND household_id = ?`,
      itemId,
      householdId,
    );
    if (!item) throw new InventoryError('Pantry item was not found');

    const duplicate = await database.getFirstAsync<{ id: string }>(
      `SELECT id FROM grocery_items
       WHERE household_id = ? AND name = ? COLLATE NOCASE AND id != ?`,
      householdId,
      name,
      itemId,
    );
    if (duplicate) {
      throw new InventoryError('Another pantry item already uses this name');
    }

    if (item.base_unit.toLowerCase() !== baseUnit.toLowerCase()) {
      const hasHistory = await database.getFirstAsync<{ id: string }>(
        `SELECT id FROM inventory_batches WHERE grocery_item_id = ?
         UNION ALL
         SELECT id FROM stock_transactions WHERE grocery_item_id = ?
         UNION ALL
         SELECT id FROM shopping_list_items WHERE grocery_item_id = ?
         LIMIT 1`,
        itemId,
        itemId,
        itemId,
      );
      if (hasHistory) {
        throw new InventoryError(
          'The unit cannot be changed after stock or shopping activity has been recorded',
        );
      }
    }

    await database.runAsync(
      `UPDATE grocery_items
       SET name = ?, category = ?, base_unit = ?, low_stock_threshold = ?, updated_at = ?
       WHERE id = ? AND household_id = ?`,
      name,
      category,
      baseUnit,
      input.lowStockThreshold,
      now,
      itemId,
      householdId,
    );
  });
}

async function deleteInventoryItemWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  itemId: string,
): Promise<void> {
  await withDatabaseTransaction(database, async () => {
    const item = await database.getFirstAsync<{ id: string }>(
      'SELECT id FROM grocery_items WHERE id = ? AND household_id = ?',
      itemId,
      householdId,
    );
    if (!item) throw new InventoryError('Pantry item was not found');

    await database.runAsync(
      'DELETE FROM reminder_settings WHERE grocery_item_id = ? AND household_id = ?',
      itemId,
      householdId,
    );
    await database.runAsync(
      `UPDATE shopping_list_items SET grocery_item_id = NULL
       WHERE grocery_item_id = ? AND shopping_list_id IN (
         SELECT id FROM shopping_lists WHERE household_id = ?
       )`,
      itemId,
      householdId,
    );
    await database.runAsync(
      'DELETE FROM stock_transactions WHERE grocery_item_id = ? AND household_id = ?',
      itemId,
      householdId,
    );
    await database.runAsync(
      'DELETE FROM inventory_batches WHERE grocery_item_id = ?',
      itemId,
    );
    await database.runAsync(
      'DELETE FROM grocery_items WHERE id = ? AND household_id = ?',
      itemId,
      householdId,
    );
  });
}

async function addStockWithDatabase(
  database: SqliteDatabase,
  input: AddStockInput,
  makeId: () => string,
): Promise<void> {
  const name = assertText(input.name, 'Item name', 120);
  const baseUnit = assertText(input.baseUnit, 'Unit', 32);
  const category = input.category?.trim().slice(0, 60) || null;
  const storageLocation = input.storageLocation?.trim().slice(0, 80) || null;
  const expiresAt = normalizeExpiration(input.expiresAt);
  assertQuantity(input.quantity);
  if (
    input.unitPrice !== undefined &&
    (!Number.isFinite(input.unitPrice) || input.unitPrice < 0)
  ) {
    throw new InventoryError('Unit price must be zero or greater');
  }
  if (
    input.lowStockThreshold !== undefined &&
    (!Number.isFinite(input.lowStockThreshold) || input.lowStockThreshold < 0)
  ) {
    throw new InventoryError('Low-stock threshold cannot be negative');
  }

  let createdAt = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    const household = await database.getFirstAsync<{ id: string }>(
      'SELECT id FROM households WHERE id = ?',
      input.householdId,
    );
    if (!household)
      throw new InventoryError('Household is not available in local storage');
    createdAt = await nextStockTransactionTimestamp(
      database,
      input.householdId,
      createdAt,
    );

    let item = await database.getFirstAsync<{
      id: string;
      base_unit: string;
      low_stock_threshold: number;
    }>(
      `SELECT id, base_unit, low_stock_threshold FROM grocery_items
       WHERE household_id = ? AND name = ? COLLATE NOCASE`,
      input.householdId,
      name,
    );
    if (item && item.base_unit.toLowerCase() !== baseUnit.toLowerCase()) {
      throw new InventoryError(
        `This item is already tracked in ${item.base_unit}; use the same unit`,
      );
    }
    if (!item) {
      item = {
        id: makeId(),
        base_unit: baseUnit,
        low_stock_threshold: input.lowStockThreshold ?? 0,
      };
      await database.runAsync(
        `INSERT INTO grocery_items
          (id, household_id, name, category, base_unit, low_stock_threshold,
           current_unit_price, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        item.id,
        input.householdId,
        name,
        category,
        baseUnit,
        item.low_stock_threshold,
        input.unitPrice ?? null,
        createdAt,
        createdAt,
      );
    } else if (
      input.lowStockThreshold !== undefined ||
      input.unitPrice !== undefined
    ) {
      await database.runAsync(
        `UPDATE grocery_items
         SET low_stock_threshold = COALESCE(?, low_stock_threshold),
             current_unit_price = COALESCE(?, current_unit_price),
             updated_at = ?
         WHERE id = ?`,
        input.lowStockThreshold ?? null,
        input.unitPrice ?? null,
        createdAt,
        item.id,
      );
    }

    const batchId = makeId();
    await database.runAsync(
      `INSERT INTO inventory_batches
        (id, grocery_item_id, quantity, expires_at, storage_location, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      batchId,
      item.id,
      input.quantity,
      expiresAt,
      storageLocation,
      createdAt,
    );
    await database.runAsync(
      `INSERT INTO stock_transactions
        (id, household_id, grocery_item_id, batch_id, change_amount, reason, created_at)
       VALUES (?, ?, ?, ?, ?, 'restock', ?)`,
      makeId(),
      input.householdId,
      item.id,
      batchId,
      input.quantity,
      createdAt,
    );
  });
}

async function consumeStockWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  batchId: string,
  quantity: number,
  makeId: () => string,
): Promise<StockConsumptionResult> {
  assertQuantity(quantity);
  let createdAt = new Date().toISOString();
  let consumption: StockConsumptionResult | undefined;

  await withDatabaseTransaction(database, async () => {
    const batch = await database.getFirstAsync<{
      grocery_item_id: string;
      quantity: number;
      item_name: string;
      base_unit: string;
      low_stock_threshold: number;
    }>(
      `SELECT b.grocery_item_id, b.quantity, i.name AS item_name,
              i.base_unit, i.low_stock_threshold
       FROM inventory_batches b
       JOIN grocery_items i ON i.id = b.grocery_item_id
       WHERE b.id = ? AND i.household_id = ?`,
      batchId,
      householdId,
    );
    if (!batch) throw new InventoryError('Inventory batch was not found');
    createdAt = await nextStockTransactionTimestamp(
      database,
      householdId,
      createdAt,
    );
    if (batch.quantity < quantity) {
      throw new InventoryError('There is not enough stock in this batch');
    }
    const totalBefore = await database.getFirstAsync<{ quantity: number }>(
      `SELECT COALESCE(SUM(quantity), 0) AS quantity
       FROM inventory_batches WHERE grocery_item_id = ?`,
      batch.grocery_item_id,
    );

    const update = await database.runAsync(
      `UPDATE inventory_batches SET quantity = quantity - ?
       WHERE id = ? AND quantity >= ?`,
      quantity,
      batchId,
      quantity,
    );
    if (update.changes !== 1) {
      throw new InventoryError(
        'Stock changed before this update; refresh and try again',
      );
    }
    await database.runAsync(
      `INSERT INTO stock_transactions
        (id, household_id, grocery_item_id, batch_id, change_amount, reason, created_at)
       VALUES (?, ?, ?, ?, ?, 'consumed', ?)`,
      makeId(),
      householdId,
      batch.grocery_item_id,
      batchId,
      -quantity,
      createdAt,
    );

    const totalAfter = await database.getFirstAsync<{ quantity: number }>(
      `SELECT COALESCE(SUM(quantity), 0) AS quantity
       FROM inventory_batches WHERE grocery_item_id = ?`,
      batch.grocery_item_id,
    );
    const remainingQuantity = totalAfter?.quantity ?? 0;
    const thresholdReached =
      ((totalBefore?.quantity ?? 0) > batch.low_stock_threshold &&
        remainingQuantity <= batch.low_stock_threshold) ||
      ((totalBefore?.quantity ?? 0) > 0 && remainingQuantity <= 0);
    let restockQuantityAdded = 0;
    if (thresholdReached) {
      await addAutomaticRestockToShoppingList(
        database,
        householdId,
        batch.grocery_item_id,
        batch.item_name,
        quantity,
        batch.base_unit,
        createdAt,
        makeId,
      );
      restockQuantityAdded = quantity;
    }
    consumption = {
      itemId: batch.grocery_item_id,
      itemName: batch.item_name,
      baseUnit: batch.base_unit,
      remainingQuantity,
      depleted: remainingQuantity <= 0,
      restockQuantityAdded,
    };
  });
  if (!consumption) {
    throw new InventoryError('Stock consumption completed without a result');
  }
  return consumption;
}

async function addAutomaticRestockToShoppingList(
  database: SqliteDatabase,
  householdId: string,
  itemId: string,
  itemName: string,
  quantity: number,
  baseUnit: string,
  now: string,
  makeId: () => string,
): Promise<void> {
  let list = await database.getFirstAsync<{ id: string }>(
    `SELECT id FROM shopping_lists
     WHERE household_id = ? AND status = 'active'
     ORDER BY updated_at DESC, created_at DESC
     LIMIT 1`,
    householdId,
  );
  if (!list) {
    const listId = makeId();
    await database.runAsync(
      `INSERT INTO shopping_lists
        (id, household_id, title, status, created_at, updated_at)
       VALUES (?, ?, 'Restock', 'active', ?, ?)`,
      listId,
      householdId,
      now,
      now,
    );
    list = { id: listId };
  }

  const existingItem = await database.getFirstAsync<{ id: string }>(
    `SELECT id FROM shopping_list_items
     WHERE shopping_list_id = ? AND grocery_item_id = ?
       AND checked = 0 AND stock_added = 0
     ORDER BY created_at DESC LIMIT 1`,
    list.id,
    itemId,
  );
  if (existingItem) {
    await database.runAsync(
      `UPDATE shopping_list_items
       SET quantity = quantity + ?, base_unit = ?
       WHERE id = ?`,
      quantity,
      baseUnit,
      existingItem.id,
    );
    await database.runAsync(
      'UPDATE shopping_lists SET updated_at = ? WHERE id = ?',
      now,
      list.id,
    );
    return;
  }

  await database.runAsync(
    `INSERT INTO shopping_list_items
      (id, shopping_list_id, grocery_item_id, name, quantity, base_unit,
       checked, stock_added, unit_price, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, NULL, ?)`,
    makeId(),
    list.id,
    itemId,
    itemName,
    quantity,
    baseUnit,
    now,
  );
  await database.runAsync(
    'UPDATE shopping_lists SET updated_at = ? WHERE id = ?',
    now,
    list.id,
  );
}

async function listStockTransactionsWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  limit = 20,
): Promise<StockTransaction[]> {
  const rows = await database.getAllAsync<StockTransactionQueryRow>(
    `SELECT t.id, t.grocery_item_id, i.name AS item_name, t.batch_id,
            t.change_amount, i.base_unit, t.reason, t.created_at
     FROM stock_transactions t
     JOIN grocery_items i ON i.id = t.grocery_item_id
     WHERE t.household_id = ?
     ORDER BY t.created_at DESC, t.rowid DESC
     LIMIT ?`,
    householdId,
    Math.max(1, Math.min(100, Math.floor(limit))),
  );
  return rows.map((row) => ({
    id: row.id,
    groceryItemId: row.grocery_item_id,
    itemName: row.item_name,
    batchId: row.batch_id,
    changeAmount: row.change_amount,
    baseUnit: row.base_unit,
    reason: row.reason,
    createdAt: row.created_at,
  }));
}

async function undoStockTransactionWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  transactionId: string,
): Promise<StockUndoResult> {
  let undone: StockUndoResult | undefined;
  await withDatabaseTransaction(database, async () => {
    const transaction = await database.getFirstAsync<{
      id: string;
      grocery_item_id: string;
      item_name: string;
      batch_id: string | null;
      change_amount: number;
      base_unit: string;
      created_at: string;
    }>(
      `SELECT t.id, t.grocery_item_id, i.name AS item_name, t.batch_id,
              t.change_amount, i.base_unit, t.created_at
       FROM stock_transactions t
       JOIN grocery_items i ON i.id = t.grocery_item_id
       WHERE t.id = ? AND t.household_id = ?`,
      transactionId,
      householdId,
    );
    if (!transaction) {
      throw new InventoryError('This stock activity is no longer available');
    }
    if (!transaction.batch_id || transaction.change_amount === 0) {
      throw new InventoryError('This stock activity can no longer be undone');
    }

    const batch = await database.getFirstAsync<{
      quantity: number;
    }>(
      `SELECT b.quantity FROM inventory_batches b
       JOIN grocery_items i ON i.id = b.grocery_item_id
       WHERE b.id = ? AND b.grocery_item_id = ? AND i.household_id = ?`,
      transaction.batch_id,
      transaction.grocery_item_id,
      householdId,
    );
    if (!batch) {
      throw new InventoryError(
        'The related stock batch is no longer available to undo',
      );
    }

    if (transaction.change_amount > 0) {
      if (batch.quantity < transaction.change_amount) {
        throw new InventoryError(
          'This restock cannot be undone because some of its stock has already been used',
        );
      }

      const purchasedItems = await database.getAllAsync<{
        id: string;
        shopping_list_id: string;
      }>(
        `SELECT id, shopping_list_id FROM shopping_list_items
         WHERE grocery_item_id = ? AND checked = 1 AND stock_added = 1
           AND checked_at = ?`,
        transaction.grocery_item_id,
        transaction.created_at,
      );
      if (purchasedItems.length > 1) {
        throw new InventoryError(
          'This purchase matches multiple shopping items and cannot be safely undone',
        );
      }

      const update = await database.runAsync(
        `UPDATE inventory_batches SET quantity = quantity - ?
         WHERE id = ? AND quantity >= ?`,
        transaction.change_amount,
        transaction.batch_id,
        transaction.change_amount,
      );
      if (update.changes !== 1) {
        throw new InventoryError(
          'Stock changed before this update; refresh and try again',
        );
      }

      const purchasedItem = purchasedItems[0];
      if (purchasedItem) {
        const shoppingItemUpdate = await database.runAsync(
          `UPDATE shopping_list_items
           SET checked = 0, stock_added = 0, checked_at = NULL
           WHERE id = ? AND checked = 1 AND stock_added = 1`,
          purchasedItem.id,
        );
        if (shoppingItemUpdate.changes !== 1) {
          throw new InventoryError(
            'The purchased shopping item changed before this undo; refresh and try again',
          );
        }
        await database.runAsync(
          'UPDATE shopping_lists SET updated_at = ? WHERE id = ?',
          new Date().toISOString(),
          purchasedItem.shopping_list_id,
        );
      }
    } else {
      const update = await database.runAsync(
        `UPDATE inventory_batches SET quantity = quantity + ?
         WHERE id = ?`,
        Math.abs(transaction.change_amount),
        transaction.batch_id,
      );
      if (update.changes !== 1) {
        throw new InventoryError(
          'Stock changed before this update; refresh and try again',
        );
      }
    }

    const deletion = await database.runAsync(
      'DELETE FROM stock_transactions WHERE id = ? AND household_id = ?',
      transactionId,
      householdId,
    );
    if (deletion.changes !== 1) {
      throw new InventoryError(
        'Stock activity changed before this update; refresh and try again',
      );
    }
    undone = {
      itemName: transaction.item_name,
      changeAmount: transaction.change_amount,
      baseUnit: transaction.base_unit,
    };
  });
  if (!undone) {
    throw new InventoryError('Stock activity completed without an undo result');
  }
  return undone;
}

export function createInventoryRepository(
  database: SqliteDatabase,
  makeId: () => string,
) {
  return {
    provisionLocalHousehold: (user: User, household: HouseholdMembership) =>
      provisionLocalHouseholdWithDatabase(database, user, household),
    listInventory: (householdId: string) =>
      listInventoryWithDatabase(database, householdId),
    createInventoryItem: (input: CreateInventoryItemInput) =>
      createInventoryItemWithDatabase(database, input, makeId),
    updateInventoryItem: (
      householdId: string,
      itemId: string,
      input: UpdateInventoryItemInput,
    ) => updateInventoryItemWithDatabase(database, householdId, itemId, input),
    deleteInventoryItem: (householdId: string, itemId: string) =>
      deleteInventoryItemWithDatabase(database, householdId, itemId),
    addStock: (input: AddStockInput) =>
      addStockWithDatabase(database, input, makeId),
    consumeStock: (householdId: string, batchId: string, quantity: number) =>
      consumeStockWithDatabase(
        database,
        householdId,
        batchId,
        quantity,
        makeId,
      ),
    listStockTransactions: (householdId: string, limit = 20) =>
      listStockTransactionsWithDatabase(database, householdId, limit),
    undoStockTransaction: (householdId: string, transactionId: string) =>
      undoStockTransactionWithDatabase(database, householdId, transactionId),
  };
}

async function getRepository() {
  const [{ getDatabase }, { createId }] = await Promise.all([
    import('./connection'),
    import('./ids'),
  ]);
  return createInventoryRepository(await getDatabase(), createId);
}

export async function provisionLocalHousehold(
  user: User,
  household: HouseholdMembership,
): Promise<void> {
  await (await getRepository()).provisionLocalHousehold(user, household);
}

export async function listInventory(
  householdId: string,
): Promise<InventoryItem[]> {
  return (await getRepository()).listInventory(householdId);
}

export async function addStock(input: AddStockInput): Promise<void> {
  await (await getRepository()).addStock(input);
  notifyLocalDataChanged();
}

export async function createInventoryItem(
  input: CreateInventoryItemInput,
): Promise<void> {
  await (await getRepository()).createInventoryItem(input);
  notifyLocalDataChanged();
}

export async function updateInventoryItem(
  householdId: string,
  itemId: string,
  input: UpdateInventoryItemInput,
): Promise<void> {
  await (await getRepository()).updateInventoryItem(householdId, itemId, input);
  notifyLocalDataChanged();
}

export async function deleteInventoryItem(
  householdId: string,
  itemId: string,
): Promise<void> {
  await (await getRepository()).deleteInventoryItem(householdId, itemId);
  notifyLocalDataChanged();
}

export async function consumeStock(
  householdId: string,
  batchId: string,
  quantity: number,
): Promise<StockConsumptionResult> {
  const result = await (
    await getRepository()
  ).consumeStock(householdId, batchId, quantity);
  notifyLocalDataChanged();
  return result;
}

export async function listStockTransactions(
  householdId: string,
  limit = 20,
): Promise<StockTransaction[]> {
  return (await getRepository()).listStockTransactions(householdId, limit);
}

export async function undoStockTransaction(
  householdId: string,
  transactionId: string,
): Promise<StockUndoResult> {
  const result = await (
    await getRepository()
  ).undoStockTransaction(householdId, transactionId);
  notifyLocalDataChanged();
  return result;
}

async function readInventory(
  database: SqliteDatabase,
  householdId: string,
): Promise<InventoryItem[]> {
  const rows = await database.getAllAsync<InventoryItemQueryRow>(
    `SELECT i.id, i.household_id, i.name, i.category, i.base_unit,
            i.current_unit_price,
            i.low_stock_threshold,
            b.id AS batch_id, b.quantity, b.expires_at, b.storage_location,
            b.created_at AS batch_created_at
     FROM grocery_items i
     LEFT JOIN inventory_batches b ON b.grocery_item_id = i.id
     WHERE i.household_id = ?
     ORDER BY i.name COLLATE NOCASE, b.expires_at IS NULL, b.expires_at, b.created_at`,
    householdId,
  );
  const items = new Map<string, InventoryItem>();
  for (const row of rows) {
    let item = items.get(row.id);
    if (!item) {
      item = {
        id: row.id,
        householdId: row.household_id,
        name: row.name,
        category: row.category,
        baseUnit: row.base_unit,
        currentUnitPrice: row.current_unit_price,
        lowStockThreshold: row.low_stock_threshold,
        totalQuantity: 0,
        batches: [],
      };
      items.set(item.id, item);
    }
    if (
      row.batch_id &&
      row.quantity !== null &&
      row.batch_created_at !== null
    ) {
      item.totalQuantity += row.quantity;
      item.batches.push({
        id: row.batch_id,
        quantity: row.quantity,
        expiresAt: row.expires_at,
        storageLocation: row.storage_location,
        createdAt: row.batch_created_at,
      });
    }
  }
  return [...items.values()];
}
