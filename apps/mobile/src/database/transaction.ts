import type { SqliteDatabase } from './types';
import { LocalDatabaseError } from './errors';

export async function withDatabaseTransaction<T>(
  database: SqliteDatabase,
  operation: () => Promise<T>,
): Promise<T> {
  let outcome: { value: T } | undefined;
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
    throw new LocalDatabaseError('Local database transaction failed', {
      cause: error,
    });
  }
}
