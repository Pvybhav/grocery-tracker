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
