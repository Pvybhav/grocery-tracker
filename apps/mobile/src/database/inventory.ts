import type { HouseholdMembership, User } from '@grocery/shared';
import { withDatabaseTransaction } from './transaction';
import type { SqliteDatabase } from './types';
import { LocalDatabaseError } from './errors';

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

export interface AddStockInput {
  householdId: string;
  name: string;
  category?: string;
  baseUnit: string;
  quantity: number;
  lowStockThreshold?: number;
  expiresAt?: string;
  storageLocation?: string;
}

interface InventoryItemQueryRow {
  id: string;
  household_id: string;
  name: string;
  category: string | null;
  base_unit: string;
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
    input.lowStockThreshold !== undefined &&
    (!Number.isFinite(input.lowStockThreshold) || input.lowStockThreshold < 0)
  ) {
    throw new InventoryError('Low-stock threshold cannot be negative');
  }

  const createdAt = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    const household = await database.getFirstAsync<{ id: string }>(
      'SELECT id FROM households WHERE id = ?',
      input.householdId,
    );
    if (!household)
      throw new InventoryError('Household is not available in local storage');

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
          (id, household_id, name, category, base_unit, low_stock_threshold, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        item.id,
        input.householdId,
        name,
        category,
        baseUnit,
        item.low_stock_threshold,
        createdAt,
        createdAt,
      );
    } else if (input.lowStockThreshold !== undefined) {
      await database.runAsync(
        `UPDATE grocery_items
         SET low_stock_threshold = ?, updated_at = ?
         WHERE id = ?`,
        input.lowStockThreshold,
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
): Promise<void> {
  assertQuantity(quantity);
  const createdAt = new Date().toISOString();

  await withDatabaseTransaction(database, async () => {
    const batch = await database.getFirstAsync<{
      grocery_item_id: string;
      quantity: number;
    }>(
      `SELECT b.grocery_item_id, b.quantity
       FROM inventory_batches b
       JOIN grocery_items i ON i.id = b.grocery_item_id
       WHERE b.id = ? AND i.household_id = ?`,
      batchId,
      householdId,
    );
    if (!batch) throw new InventoryError('Inventory batch was not found');
    if (batch.quantity < quantity) {
      throw new InventoryError('There is not enough stock in this batch');
    }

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
  });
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

export function createInventoryRepository(
  database: SqliteDatabase,
  makeId: () => string,
) {
  return {
    provisionLocalHousehold: (user: User, household: HouseholdMembership) =>
      provisionLocalHouseholdWithDatabase(database, user, household),
    listInventory: (householdId: string) =>
      listInventoryWithDatabase(database, householdId),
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
}

export async function consumeStock(
  householdId: string,
  batchId: string,
  quantity: number,
): Promise<void> {
  await (await getRepository()).consumeStock(householdId, batchId, quantity);
}

export async function listStockTransactions(
  householdId: string,
  limit = 20,
): Promise<StockTransaction[]> {
  return (await getRepository()).listStockTransactions(householdId, limit);
}

async function readInventory(
  database: SqliteDatabase,
  householdId: string,
): Promise<InventoryItem[]> {
  const rows = await database.getAllAsync<InventoryItemQueryRow>(
    `SELECT i.id, i.household_id, i.name, i.category, i.base_unit,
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
