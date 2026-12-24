import * as SQLite from 'expo-sqlite';
import { initializeDatabase } from './initialize';
import { LocalDatabaseError } from './errors';

let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  databasePromise ??= openAndInitialize();
  return databasePromise;
}

async function openAndInitialize(): Promise<SQLite.SQLiteDatabase> {
  try {
    const database = await SQLite.openDatabaseAsync('grocery-tracker.db');
    await database.execAsync('PRAGMA journal_mode = WAL;');
    await initializeDatabase(database);
    return database;
  } catch (error) {
    databasePromise = undefined;
    if (error instanceof LocalDatabaseError) throw error;
    throw new LocalDatabaseError('Unable to open the local database', {
      cause: error,
    });
  }
}
