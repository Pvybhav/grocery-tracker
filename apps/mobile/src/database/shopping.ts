import {
  nextStockTransactionTimestamp,
  withDatabaseTransaction,
} from './transaction';
import { LocalDatabaseError } from './errors';
import type { SqliteDatabase } from './types';
import { notifyLocalDataChanged } from '../sync/local-change-events';

export interface ShoppingListItem {
  id: string;
  name: string;
  quantity: number;
  baseUnit: string;
  checked: boolean;
  stockAdded: boolean;
  unitPrice: number | null;
  currentUnitPrice: number | null;
  checkedAt: string | null;
}

export interface PurchaseOptions {
  unitPrice?: number;
  updateCurrentPrice?: boolean;
  expiresAt?: string;
}

export interface ShoppingList {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  items: ShoppingListItem[];
}

interface ShoppingListQueryRow {
  list_id: string;
  title: string;
  list_created_at: string;
  list_updated_at: string;
  item_id: string | null;
  item_name: string | null;
  quantity: number | null;
  base_unit: string | null;
  checked: number | null;
  stock_added: number | null;
  unit_price: number | null;
  current_unit_price: number | null;
  checked_at: string | null;
}

export class ShoppingError extends LocalDatabaseError {
  constructor(message: string) {
    super(message);
    this.name = 'ShoppingError';
  }
}

function assertText(value: string, label: string, maximum: number): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > maximum) {
    throw new ShoppingError(
      `${label} is required and must be at most ${maximum} characters`,
    );
  }
  return normalized;
}

function assertQuantity(quantity: number): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new ShoppingError('Quantity must be greater than zero');
  }
}

function assertUnitPrice(unitPrice: number): void {
  if (!Number.isFinite(unitPrice) || unitPrice < 0) {
    throw new ShoppingError(
      'A valid unit price of zero or greater is required',
    );
  }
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
      throw new ShoppingError('Expiration date must be a valid date');
    }
    return parsedDate.toISOString();
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ShoppingError('Expiration date must be a valid date');
  }
  return parsed.toISOString();
}

async function listShoppingListsWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<ShoppingList[]> {
  const rows = await database.getAllAsync<ShoppingListQueryRow>(
    `SELECT l.id AS list_id, l.title, l.created_at AS list_created_at,
            l.updated_at AS list_updated_at,
            i.id AS item_id, i.name AS item_name, i.quantity, i.base_unit,
            i.checked, i.stock_added, i.unit_price, g.current_unit_price,
            i.checked_at
     FROM shopping_lists l
     LEFT JOIN shopping_list_items i ON i.shopping_list_id = l.id
     LEFT JOIN grocery_items g ON g.id = i.grocery_item_id
     WHERE l.household_id = ? AND l.status = 'active'
     ORDER BY l.updated_at DESC, l.created_at DESC, i.created_at, i.id`,
    householdId,
  );
  const lists = new Map<string, ShoppingList>();
  for (const row of rows) {
    let list = lists.get(row.list_id);
    if (!list) {
      list = {
        id: row.list_id,
        title: row.title,
        createdAt: row.list_created_at,
        updatedAt: row.list_updated_at,
        items: [],
      };
      lists.set(list.id, list);
    }
    if (
      row.item_id !== null &&
      row.item_name !== null &&
      row.quantity !== null &&
      row.base_unit !== null &&
      row.checked !== null &&
      row.stock_added !== null
    ) {
      list.items.push({
        id: row.item_id,
        name: row.item_name,
        quantity: row.quantity,
        baseUnit: row.base_unit,
        checked: row.checked === 1,
        stockAdded: row.stock_added === 1,
        unitPrice: row.unit_price,
        currentUnitPrice: row.current_unit_price,
        checkedAt: row.checked_at,
      });
    }
  }
  return [...lists.values()];
}

async function createShoppingListWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  title: string,
  makeId: () => string,
): Promise<string> {
  const normalizedTitle = assertText(title, 'List title', 100);
  const now = new Date().toISOString();
  const id = makeId();
  await withDatabaseTransaction(database, async () => {
    const household = await database.getFirstAsync<{ id: string }>(
      'SELECT id FROM households WHERE id = ?',
      householdId,
    );
    if (!household) throw new ShoppingError('Household is not available');
    await database.runAsync(
      `INSERT INTO shopping_lists
        (id, household_id, title, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`,
      id,
      householdId,
      normalizedTitle,
      now,
      now,
    );
  });
  return id;
}

async function addShoppingListItemWithDatabase(
  database: SqliteDatabase,
  listId: string,
  name: string,
  quantity: number,
  unitPrice: number | undefined,
  baseUnit: string,
  makeId: () => string,
): Promise<void> {
  const normalizedName = assertText(name, 'Item name', 120);
  const normalizedUnit = assertText(baseUnit, 'Unit', 32);
  assertQuantity(quantity);
  if (unitPrice !== undefined) assertUnitPrice(unitPrice);
  const now = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    const list = await database.getFirstAsync<{
      id: string;
      household_id: string;
    }>(
      `SELECT id, household_id FROM shopping_lists
       WHERE id = ? AND status = 'active'`,
      listId,
    );
    if (!list) throw new ShoppingError('Active shopping list was not found');
    const groceryItem = await database.getFirstAsync<{
      id: string;
      base_unit: string;
    }>(
      `SELECT id, base_unit FROM grocery_items
       WHERE household_id = ? AND name = ? COLLATE NOCASE`,
      list.household_id,
      normalizedName,
    );
    if (
      groceryItem &&
      groceryItem.base_unit.toLowerCase() !== normalizedUnit.toLowerCase()
    ) {
      throw new ShoppingError(
        `This item is already tracked in ${groceryItem.base_unit}; use the same unit`,
      );
    }
    await database.runAsync(
      `INSERT INTO shopping_list_items
        (id, shopping_list_id, grocery_item_id, name, quantity, base_unit,
         checked, stock_added, unit_price, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      makeId(),
      listId,
      groceryItem?.id ?? null,
      normalizedName,
      quantity,
      normalizedUnit,
      unitPrice ?? null,
      now,
    );
    await database.runAsync(
      'UPDATE shopping_lists SET updated_at = ? WHERE id = ?',
      now,
      listId,
    );
  });
}

async function setShoppingListItemCheckedWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  itemId: string,
  checked: boolean,
  options: PurchaseOptions,
  makeId: () => string,
): Promise<void> {
  let now = new Date().toISOString();
  const expiresAt = normalizeExpiration(options.expiresAt);
  await withDatabaseTransaction(database, async () => {
    const item = await database.getFirstAsync<{
      shopping_list_id: string;
      name: string;
      quantity: number;
      base_unit: string;
      checked: number;
      stock_added: number;
      unit_price: number | null;
      grocery_item_id: string | null;
    }>(
      `SELECT i.shopping_list_id, i.name, i.quantity, i.base_unit,
              i.checked, i.stock_added, i.unit_price, i.grocery_item_id
       FROM shopping_list_items i
       JOIN shopping_lists l ON l.id = i.shopping_list_id
       WHERE i.id = ? AND l.household_id = ? AND l.status = 'active'`,
      itemId,
      householdId,
    );
    if (!item) throw new ShoppingError('Shopping list item was not found');

    let groceryItemId = item.grocery_item_id;
    if (checked && item.checked === 0) {
      const purchasePrice = options.unitPrice ?? item.unit_price;
      if (purchasePrice === null || purchasePrice === undefined) {
        throw new ShoppingError(
          'Enter a unit price before marking this item as purchased',
        );
      }
      assertUnitPrice(purchasePrice);

      let groceryItem = groceryItemId
        ? await database.getFirstAsync<{ id: string; base_unit: string }>(
            `SELECT id, base_unit FROM grocery_items
             WHERE id = ? AND household_id = ?`,
            groceryItemId,
            householdId,
          )
        : null;
      if (!groceryItem) {
        groceryItem = await database.getFirstAsync<{
          id: string;
          base_unit: string;
        }>(
          `SELECT id, base_unit FROM grocery_items
           WHERE household_id = ? AND name = ? COLLATE NOCASE`,
          householdId,
          item.name,
        );
        groceryItemId = groceryItem?.id ?? null;
      }
      if (
        groceryItem &&
        groceryItem.base_unit.toLowerCase() !== item.base_unit.toLowerCase()
      ) {
        throw new ShoppingError(
          `${item.name} is tracked in ${groceryItem.base_unit}; update the shopping unit before marking it purchased`,
        );
      }
      if (!groceryItem) {
        groceryItemId = makeId();
        await database.runAsync(
          `INSERT INTO grocery_items
            (id, household_id, name, category, base_unit,
             low_stock_threshold, current_unit_price, created_at, updated_at)
           VALUES (?, ?, ?, NULL, ?, 0, NULL, ?, ?)`,
          groceryItemId,
          householdId,
          item.name,
          item.base_unit,
          now,
          now,
        );
      }
      now = await nextStockTransactionTimestamp(database, householdId, now);
      const batchId = makeId();
      await database.runAsync(
        `INSERT INTO inventory_batches
          (id, grocery_item_id, quantity, expires_at, storage_location, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`,
        batchId,
        groceryItemId,
        item.quantity,
        expiresAt,
        now,
      );
      await database.runAsync(
        `INSERT INTO stock_transactions
          (id, household_id, grocery_item_id, batch_id, change_amount,
           reason, created_at, purchase_unit_price)
         VALUES (?, ?, ?, ?, ?, 'restock', ?, ?)`,
        makeId(),
        householdId,
        groceryItemId,
        batchId,
        item.quantity,
        now,
        purchasePrice,
      );
      const result = await database.runAsync(
        `UPDATE shopping_list_items
         SET checked = 1, checked_at = ?, grocery_item_id = ?, stock_added = 1,
             unit_price = ?
         WHERE id = ?`,
        now,
        groceryItemId,
        purchasePrice,
        itemId,
      );
      if (result.changes !== 1) {
        throw new ShoppingError('Shopping list item could not be updated');
      }
      if (options.updateCurrentPrice) {
        await database.runAsync(
          `UPDATE grocery_items
           SET current_unit_price = ?, updated_at = ?
           WHERE id = ? AND household_id = ?`,
          purchasePrice,
          now,
          groceryItemId,
          householdId,
        );
      }
    } else if (!checked && item.checked === 1) {
      const result = await database.runAsync(
        `UPDATE shopping_list_items
         SET checked = 0, stock_added = 0, checked_at = NULL
         WHERE id = ? AND checked = 1`,
        itemId,
      );
      if (result.changes !== 1) {
        throw new ShoppingError('Shopping list item could not be updated');
      }
    }
    await database.runAsync(
      'UPDATE shopping_lists SET updated_at = ? WHERE id = ?',
      now,
      item.shopping_list_id,
    );
  });
}

async function removeShoppingListItemWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  itemId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    const item = await database.getFirstAsync<{
      shopping_list_id: string;
    }>(
      `SELECT i.shopping_list_id
       FROM shopping_list_items i
       JOIN shopping_lists l ON l.id = i.shopping_list_id
       WHERE i.id = ? AND l.household_id = ? AND l.status = 'active'`,
      itemId,
      householdId,
    );
    if (!item) throw new ShoppingError('Shopping list item was not found');
    await database.runAsync(
      'DELETE FROM shopping_list_items WHERE id = ?',
      itemId,
    );
    await database.runAsync(
      'UPDATE shopping_lists SET updated_at = ? WHERE id = ?',
      now,
      item.shopping_list_id,
    );
  });
}

async function moveShoppingListItemWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  itemId: string,
  destinationListId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    const item = await database.getFirstAsync<{
      shopping_list_id: string;
      checked: number;
      stock_added: number;
    }>(
      `SELECT i.shopping_list_id, i.checked, i.stock_added
       FROM shopping_list_items i
       JOIN shopping_lists l ON l.id = i.shopping_list_id
       WHERE i.id = ? AND l.household_id = ? AND l.status = 'active'`,
      itemId,
      householdId,
    );
    if (!item) throw new ShoppingError('Shopping list item was not found');
    if (item.checked === 1 || item.stock_added === 1) {
      throw new ShoppingError(
        'Purchased items cannot be moved between shopping lists',
      );
    }
    if (item.shopping_list_id === destinationListId) {
      throw new ShoppingError('Choose a different shopping list');
    }

    const destination = await database.getFirstAsync<{ id: string }>(
      `SELECT id FROM shopping_lists
       WHERE id = ? AND household_id = ? AND status = 'active'`,
      destinationListId,
      householdId,
    );
    if (!destination) {
      throw new ShoppingError('Destination shopping list was not found');
    }

    const updated = await database.runAsync(
      `UPDATE shopping_list_items SET shopping_list_id = ?
       WHERE id = ? AND shopping_list_id = ?`,
      destinationListId,
      itemId,
      item.shopping_list_id,
    );
    if (updated.changes !== 1) {
      throw new ShoppingError(
        'Shopping list item changed before it could be moved',
      );
    }
    await database.runAsync(
      'UPDATE shopping_lists SET updated_at = ? WHERE id IN (?, ?)',
      now,
      item.shopping_list_id,
      destinationListId,
    );
  });
}

async function archiveShoppingListWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  listId: string,
): Promise<void> {
  const result = await database.runAsync(
    `UPDATE shopping_lists
     SET status = 'archived', updated_at = ?
     WHERE id = ? AND household_id = ? AND status = 'active'`,
    new Date().toISOString(),
    listId,
    householdId,
  );
  if (result.changes !== 1) {
    throw new ShoppingError('Active shopping list was not found');
  }
}

export function createShoppingRepository(
  database: SqliteDatabase,
  makeId: () => string,
) {
  return {
    listShoppingLists: (householdId: string) =>
      listShoppingListsWithDatabase(database, householdId),
    createShoppingList: (householdId: string, title: string) =>
      createShoppingListWithDatabase(database, householdId, title, makeId),
    addShoppingListItem: (
      listId: string,
      name: string,
      quantity: number,
      unitPrice?: number,
      baseUnit = 'pcs',
    ) =>
      addShoppingListItemWithDatabase(
        database,
        listId,
        name,
        quantity,
        unitPrice,
        baseUnit,
        makeId,
      ),
    setShoppingListItemChecked: (
      householdId: string,
      itemId: string,
      checked: boolean,
      options: PurchaseOptions = {},
    ) =>
      setShoppingListItemCheckedWithDatabase(
        database,
        householdId,
        itemId,
        checked,
        options,
        makeId,
      ),
    removeShoppingListItem: (householdId: string, itemId: string) =>
      removeShoppingListItemWithDatabase(database, householdId, itemId),
    moveShoppingListItem: (
      householdId: string,
      itemId: string,
      destinationListId: string,
    ) =>
      moveShoppingListItemWithDatabase(
        database,
        householdId,
        itemId,
        destinationListId,
      ),
    archiveShoppingList: (householdId: string, listId: string) =>
      archiveShoppingListWithDatabase(database, householdId, listId),
  };
}

async function getRepository() {
  const [{ getDatabase }, { createId }] = await Promise.all([
    import('./connection'),
    import('./ids'),
  ]);
  return createShoppingRepository(await getDatabase(), createId);
}

export async function listShoppingLists(
  householdId: string,
): Promise<ShoppingList[]> {
  return (await getRepository()).listShoppingLists(householdId);
}

export async function createShoppingList(
  householdId: string,
  title: string,
): Promise<string> {
  const id = await (
    await getRepository()
  ).createShoppingList(householdId, title);
  notifyLocalDataChanged();
  return id;
}

export async function addShoppingListItem(
  listId: string,
  name: string,
  quantity: number,
  unitPrice?: number,
  baseUnit = 'pcs',
): Promise<void> {
  await (
    await getRepository()
  ).addShoppingListItem(listId, name, quantity, unitPrice, baseUnit);
  notifyLocalDataChanged();
}

export async function setShoppingListItemChecked(
  householdId: string,
  itemId: string,
  checked: boolean,
  options: PurchaseOptions = {},
): Promise<void> {
  await (
    await getRepository()
  ).setShoppingListItemChecked(householdId, itemId, checked, options);
  notifyLocalDataChanged();
}

export async function removeShoppingListItem(
  householdId: string,
  itemId: string,
): Promise<void> {
  await (await getRepository()).removeShoppingListItem(householdId, itemId);
  notifyLocalDataChanged();
}

export async function moveShoppingListItem(
  householdId: string,
  itemId: string,
  destinationListId: string,
): Promise<void> {
  await (
    await getRepository()
  ).moveShoppingListItem(householdId, itemId, destinationListId);
  notifyLocalDataChanged();
}

export async function archiveShoppingList(
  householdId: string,
  listId: string,
): Promise<void> {
  await (await getRepository()).archiveShoppingList(householdId, listId);
  notifyLocalDataChanged();
}
