import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { initializeDatabase } from '../initialize';
import { latestSchemaVersion } from '../migrations';
import type { SqliteDatabase } from '../types';

function createTestDatabase(): {
  adapter: SqliteDatabase;
  close: () => void;
  raw: DatabaseSync;
} {
  const raw = new DatabaseSync(':memory:');
  const adapter: SqliteDatabase = {
    async execAsync(source) {
      raw.exec(source);
    },
    async getFirstAsync<T>(source: string) {
      return (raw.prepare(source).get() as T | undefined) ?? null;
    },
    async getAllAsync<T>(
      source: string,
      ...params: (string | number | null)[]
    ) {
      return raw.prepare(source).all(...params) as T[];
    },
    async runAsync(source: string, ...params: (string | number | null)[]) {
      const result = raw.prepare(source).run(...params);
      return {
        changes: Number(result.changes),
        lastInsertRowId: Number(result.lastInsertRowid),
      };
    },
    async withTransactionAsync(task) {
      raw.exec('BEGIN');
      try {
        await task();
        raw.exec('COMMIT');
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { adapter, raw, close: () => raw.close() };
}

test('initialization creates the versioned schema and enforces foreign keys', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    await initializeDatabase(database.adapter);

    const version = database.raw.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    assert.equal(version.user_version, latestSchemaVersion);
    assert.equal(
      (database.raw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'outbox'",
        )
        .get() as object | undefined) !== undefined,
      true,
    );
    assert.equal(
      (database.raw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'expiry_notification_schedules'",
        )
        .get() as object | undefined) !== undefined,
      true,
    );
    assert.equal(
      (database.raw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'outbox_stock_transactions_delete'",
        )
        .get() as object | undefined) !== undefined,
      true,
    );
    const shoppingColumns = database.raw
      .prepare('PRAGMA table_info(shopping_list_items)')
      .all() as { name: string }[];
    assert.ok(shoppingColumns.some(({ name }) => name === 'base_unit'));
    assert.ok(shoppingColumns.some(({ name }) => name === 'stock_added'));
    assert.throws(() =>
      database.raw
        .prepare(
          'INSERT INTO households (id, name, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run('household', 'Home', 'missing-user', 'now', 'now'),
    );
  } finally {
    database.close();
  }
});
