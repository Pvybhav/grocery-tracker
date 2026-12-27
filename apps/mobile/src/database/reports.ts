import type { SqliteDatabase } from './types';
import { LocalDatabaseError } from './errors';

export interface StockInsight {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  threshold: number;
  expiresAt?: string;
}

export interface DashboardInsights {
  inventoryItemCount: number;
  lowStockItems: StockInsight[];
  expiringSoonItems: StockInsight[];
  currentMonthSpend: number;
  frequentlyPurchasedItem: { name: string; quantity: number } | null;
}

export interface ExpenseReport {
  total: number;
  byCategory: { category: string; amount: number }[];
  byMonth: { month: string; amount: number }[];
}

interface StockInsightRow {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  threshold: number;
  expires_at?: string;
}

interface SpendRow {
  total: number | null;
}

function assertDateRange(from: string, toExclusive: string): void {
  const start = new Date(from);
  const end = new Date(toExclusive);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start.getTime() >= end.getTime()
  ) {
    throw new LocalDatabaseError('Expense report date range is invalid');
  }
}

function monthStart(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

function nextMonthStart(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
}

async function getStockRows(
  database: SqliteDatabase,
  householdId: string,
): Promise<StockInsightRow[]> {
  return database.getAllAsync<StockInsightRow>(
    `SELECT i.id, i.name, i.base_unit AS unit, i.low_stock_threshold AS threshold,
            COALESCE(SUM(b.quantity), 0) AS quantity
     FROM grocery_items i
     LEFT JOIN inventory_batches b ON b.grocery_item_id = i.id
     WHERE i.household_id = ?
     GROUP BY i.id
     ORDER BY i.name COLLATE NOCASE`,
    householdId,
  );
}

async function getExpiringRows(
  database: SqliteDatabase,
  householdId: string,
  from: string,
  toExclusive: string,
): Promise<StockInsightRow[]> {
  return database.getAllAsync<StockInsightRow>(
    `SELECT i.id, i.name, i.base_unit AS unit, i.low_stock_threshold AS threshold,
            SUM(b.quantity) AS quantity, MIN(b.expires_at) AS expires_at
     FROM inventory_batches b
     JOIN grocery_items i ON i.id = b.grocery_item_id
     WHERE i.household_id = ? AND b.quantity > 0
       AND b.expires_at >= ? AND b.expires_at < ?
     GROUP BY i.id
     ORDER BY MIN(b.expires_at), i.name COLLATE NOCASE
     LIMIT 10`,
    householdId,
    from,
    toExclusive,
  );
}

export async function getDashboardInsightsWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  now = new Date(),
): Promise<DashboardInsights> {
  const start = monthStart(now);
  const next = nextMonthStart(now);
  const soon = new Date(now);
  soon.setDate(soon.getDate() + 7);
  const [stockRows, expiringRows, spend, frequent] = await Promise.all([
    getStockRows(database, householdId),
    getExpiringRows(
      database,
      householdId,
      now.toISOString(),
      soon.toISOString(),
    ),
    database.getFirstAsync<SpendRow>(
      `SELECT COALESCE(SUM(t.change_amount * t.purchase_unit_price), 0) AS total
       FROM stock_transactions t
       WHERE t.household_id = ? AND t.reason = 'restock'
         AND t.change_amount > 0 AND t.purchase_unit_price IS NOT NULL
         AND t.created_at >= ? AND t.created_at < ?`,
      householdId,
      start,
      next,
    ),
    database.getFirstAsync<{ name: string; quantity: number }>(
      `SELECT i.name, SUM(t.change_amount) AS quantity
       FROM stock_transactions t
       JOIN grocery_items i ON i.id = t.grocery_item_id
       WHERE t.household_id = ? AND t.reason = 'restock'
         AND t.change_amount > 0 AND t.purchase_unit_price IS NOT NULL
         AND t.created_at >= ? AND t.created_at < ?
       GROUP BY i.name COLLATE NOCASE
       ORDER BY quantity DESC, i.name COLLATE NOCASE
       LIMIT 1`,
      householdId,
      start,
      next,
    ),
  ]);
  return {
    inventoryItemCount: stockRows.length,
    lowStockItems: stockRows
      .filter((item) => item.threshold > 0 && item.quantity <= item.threshold)
      .map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        threshold: item.threshold,
      })),
    expiringSoonItems: expiringRows.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      threshold: item.threshold,
      expiresAt: item.expires_at,
    })),
    currentMonthSpend: spend?.total ?? 0,
    frequentlyPurchasedItem: frequent ?? null,
  };
}

export async function getExpenseReportWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  from: string,
  toExclusive: string,
): Promise<ExpenseReport> {
  assertDateRange(from, toExclusive);
  const [total, categories, months] = await Promise.all([
    database.getFirstAsync<SpendRow>(
      `SELECT COALESCE(SUM(t.change_amount * t.purchase_unit_price), 0) AS total
       FROM stock_transactions t
       WHERE t.household_id = ? AND t.reason = 'restock'
         AND t.change_amount > 0 AND t.purchase_unit_price IS NOT NULL
         AND t.created_at >= ? AND t.created_at < ?`,
      householdId,
      from,
      toExclusive,
    ),
    database.getAllAsync<{ category: string; amount: number }>(
      `SELECT COALESCE(g.category, 'Uncategorized') AS category,
              SUM(t.change_amount * t.purchase_unit_price) AS amount
       FROM stock_transactions t
       JOIN grocery_items g ON g.id = t.grocery_item_id
       WHERE t.household_id = ? AND t.reason = 'restock'
         AND t.change_amount > 0 AND t.purchase_unit_price IS NOT NULL
         AND t.created_at >= ? AND t.created_at < ?
       GROUP BY COALESCE(g.category, 'Uncategorized')
       ORDER BY amount DESC, category COLLATE NOCASE`,
      householdId,
      from,
      toExclusive,
    ),
    database.getAllAsync<{ month: string; amount: number }>(
      `SELECT substr(t.created_at, 1, 7) AS month,
              SUM(t.change_amount * t.purchase_unit_price) AS amount
       FROM stock_transactions t
       WHERE t.household_id = ? AND t.reason = 'restock'
         AND t.change_amount > 0 AND t.purchase_unit_price IS NOT NULL
         AND t.created_at >= ? AND t.created_at < ?
       GROUP BY substr(t.created_at, 1, 7)
       ORDER BY month`,
      householdId,
      from,
      toExclusive,
    ),
  ]);
  return {
    total: total?.total ?? 0,
    byCategory: categories,
    byMonth: months,
  };
}

async function getRepository() {
  const { getDatabase } = await import('./connection');
  return getDatabase();
}

export async function getDashboardInsights(
  householdId: string,
): Promise<DashboardInsights> {
  return getDashboardInsightsWithDatabase(await getRepository(), householdId);
}

export async function getExpenseReport(
  householdId: string,
  from: string,
  toExclusive: string,
): Promise<ExpenseReport> {
  return getExpenseReportWithDatabase(
    await getRepository(),
    householdId,
    from,
    toExclusive,
  );
}
