import { LocalDatabaseError } from './errors';
import { latestSchemaVersion, migrations } from './migrations';
import type { SqliteDatabase } from './types';

export async function initializeDatabase(
  database: SqliteDatabase,
): Promise<void> {
  try {
    await database.execAsync('PRAGMA foreign_keys = ON;');
    const result = await database.getFirstAsync<{ user_version: number }>(
      'PRAGMA user_version;',
    );
    const currentVersion = result?.user_version ?? 0;
    if (currentVersion > latestSchemaVersion) {
      throw new Error(
        `Database schema version ${currentVersion} is newer than supported version ${latestSchemaVersion}`,
      );
    }

    for (const migration of migrations) {
      if (migration.version <= currentVersion) continue;
      await database.withTransactionAsync(async () => {
        await database.execAsync(migration.sql);
        await database.execAsync(`PRAGMA user_version = ${migration.version};`);
      });
    }
  } catch (error) {
    if (error instanceof LocalDatabaseError) throw error;
    throw new LocalDatabaseError('Failed to initialize the local database', {
      cause: error,
    });
  }
}
