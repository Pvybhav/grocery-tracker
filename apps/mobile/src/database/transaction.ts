import type { SqliteDatabase } from './types';
import { LocalDatabaseError } from './errors';

const transactionQueues = new WeakMap<SqliteDatabase, Promise<void>>();

export async function withDatabaseTransaction<T>(
  database: SqliteDatabase,
  operation: () => Promise<T>,
): Promise<T> {
  let outcome: { value: T } | undefined;
  const previous = transactionQueues.get(database) ?? Promise.resolve();
  let release: () => void = () => undefined;
  transactionQueues.set(
    database,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );

  await previous;
  try {
    await database.withTransactionAsync(async () => {
      outcome = { value: await operation() };
    });
    if (!outcome) {
      throw new Error('Transaction completed without returning a result');
    }
    return outcome.value;
  } catch (error) {
    if (error instanceof LocalDatabaseError) throw error;
    const details = error instanceof Error ? `: ${error.message}` : '';
    throw new LocalDatabaseError(
      `Local database transaction failed${details}`,
      { cause: error },
    );
  } finally {
    release();
  }
}

export async function nextStockTransactionTimestamp(
  database: SqliteDatabase,
  householdId: string,
  candidate = new Date().toISOString(),
): Promise<string> {
  const latest = await database.getFirstAsync<{ created_at: string | null }>(
    `SELECT MAX(created_at) AS created_at
     FROM stock_transactions WHERE household_id = ?`,
    householdId,
  );
  if (!latest?.created_at || latest.created_at < candidate) return candidate;

  const latestTime = Date.parse(latest.created_at);
  if (!Number.isFinite(latestTime)) {
    throw new LocalDatabaseError(
      'The latest stock transaction has an invalid timestamp',
    );
  }
  return new Date(latestTime + 1).toISOString();
}
