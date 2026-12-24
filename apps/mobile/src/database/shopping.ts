import { withDatabaseTransaction } from './transaction';
import { LocalDatabaseError } from './errors';
import type { SqliteDatabase } from './types';

export interface ShoppingListItem {
  id: string;
  name: string;
  quantity: number;
  checked: boolean;
  unitPrice: number | null;
  checkedAt: string | null;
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
  checked: number | null;
  unit_price: number | null;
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

function assertUnitPrice(unitPrice: number | undefined): void {
  if (
    unitPrice !== undefined &&
    (!Number.isFinite(unitPrice) || unitPrice < 0)
  ) {
    throw new ShoppingError('Unit price must be zero or greater');
  }
}

async function listShoppingListsWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<ShoppingList[]> {
  const rows = await database.getAllAsync<ShoppingListQueryRow>(
    `SELECT l.id AS list_id, l.title, l.created_at AS list_created_at,
            l.updated_at AS list_updated_at,
            i.id AS item_id, i.name AS item_name, i.quantity, i.checked,
            i.unit_price, i.checked_at
     FROM shopping_lists l
     LEFT JOIN shopping_list_items i ON i.shopping_list_id = l.id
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
      row.checked !== null
    ) {
      list.items.push({
        id: row.item_id,
        name: row.item_name,
        quantity: row.quantity,
        checked: row.checked === 1,
        unitPrice: row.unit_price,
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
  makeId: () => string,
): Promise<void> {
  const normalizedName = assertText(name, 'Item name', 120);
  assertQuantity(quantity);
  assertUnitPrice(unitPrice);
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
    const groceryItem = await database.getFirstAsync<{ id: string }>(
      `SELECT id FROM grocery_items
       WHERE household_id = ? AND name = ? COLLATE NOCASE`,
      list.household_id,
      normalizedName,
    );
    await database.runAsync(
      `INSERT INTO shopping_list_items
        (id, shopping_list_id, grocery_item_id, name, quantity, checked, unit_price, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      makeId(),
      listId,
      groceryItem?.id ?? null,
      normalizedName,
      quantity,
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
    const result = await database.runAsync(
      `UPDATE shopping_list_items
       SET checked = ?, checked_at = ?
       WHERE id = ?`,
      checked ? 1 : 0,
      checked ? now : null,
      itemId,
    );
    if (result.changes !== 1) {
      throw new ShoppingError('Shopping list item could not be updated');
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
    ) =>
      addShoppingListItemWithDatabase(
        database,
        listId,
        name,
        quantity,
        unitPrice,
        makeId,
      ),
    setShoppingListItemChecked: (
      householdId: string,
      itemId: string,
      checked: boolean,
    ) =>
      setShoppingListItemCheckedWithDatabase(
        database,
        householdId,
        itemId,
        checked,
      ),
    removeShoppingListItem: (householdId: string, itemId: string) =>
      removeShoppingListItemWithDatabase(database, householdId, itemId),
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
  return (await getRepository()).createShoppingList(householdId, title);
}

export async function addShoppingListItem(
  listId: string,
  name: string,
  quantity: number,
  unitPrice?: number,
): Promise<void> {
  await (
    await getRepository()
  ).addShoppingListItem(listId, name, quantity, unitPrice);
}

export async function setShoppingListItemChecked(
  householdId: string,
  itemId: string,
  checked: boolean,
): Promise<void> {
  await (
    await getRepository()
  ).setShoppingListItemChecked(householdId, itemId, checked);
}

export async function removeShoppingListItem(
  householdId: string,
  itemId: string,
): Promise<void> {
  await (await getRepository()).removeShoppingListItem(householdId, itemId);
}

export async function archiveShoppingList(
  householdId: string,
  listId: string,
): Promise<void> {
  await (await getRepository()).archiveShoppingList(householdId, listId);
}
