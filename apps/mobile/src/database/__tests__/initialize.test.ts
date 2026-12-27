import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { initializeDatabase } from '../initialize';
import { latestSchemaVersion, migrations } from '../migrations';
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
    const stockTransactionColumns = database.raw
      .prepare('PRAGMA table_info(stock_transactions)')
      .all() as { name: string }[];
    assert.ok(shoppingColumns.some(({ name }) => name === 'base_unit'));
    assert.ok(shoppingColumns.some(({ name }) => name === 'stock_added'));
    assert.ok(
      stockTransactionColumns.some(
        ({ name }) => name === 'purchase_unit_price',
      ),
    );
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

test('version 10 backfills prices for checked shopping purchases', async () => {
  const database = createTestDatabase();
  try {
    database.raw.exec('PRAGMA foreign_keys = ON;');
    for (const migration of migrations.slice(0, -1)) {
      await database.adapter.withTransactionAsync(async () => {
        await database.adapter.execAsync(migration.sql);
        await database.adapter.execAsync(
          `PRAGMA user_version = ${migration.version};`,
        );
      });
    }

    const purchasedAt = '2026-01-01T00:00:00.000Z';
    database.raw
      .prepare(
        'INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('user-1', 'person@example.com', 'Owner', purchasedAt, purchasedAt);
    database.raw
      .prepare(
        'INSERT INTO households (id, name, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('household-1', 'Home', 'user-1', purchasedAt, purchasedAt);
    database.raw
      .prepare(
        `INSERT INTO grocery_items
          (id, household_id, name, category, base_unit, low_stock_threshold,
           current_unit_price, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'item-1',
        'household-1',
        'Milk',
        'Dairy',
        'bottles',
        0,
        null,
        purchasedAt,
        purchasedAt,
      );
    database.raw
      .prepare(
        `INSERT INTO inventory_batches
          (id, grocery_item_id, quantity, expires_at, storage_location, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('batch-1', 'item-1', 2, null, null, purchasedAt);
    database.raw
      .prepare(
        `INSERT INTO stock_transactions
          (id, household_id, grocery_item_id, batch_id, change_amount, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'transaction-1',
        'household-1',
        'item-1',
        'batch-1',
        2,
        'restock',
        purchasedAt,
      );
    database.raw
      .prepare(
        `INSERT INTO shopping_lists
          (id, household_id, title, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'list-1',
        'household-1',
        'Weekly',
        'active',
        purchasedAt,
        purchasedAt,
      );
    database.raw
      .prepare(
        `INSERT INTO shopping_list_items
          (id, shopping_list_id, grocery_item_id, name, quantity, base_unit,
           checked, stock_added, unit_price, checked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'shopping-item-1',
        'list-1',
        'item-1',
        'Milk',
        2,
        'bottles',
        1,
        1,
        4.5,
        purchasedAt,
        purchasedAt,
      );

    await initializeDatabase(database.adapter);
    const transaction = database.raw
      .prepare(
        'SELECT purchase_unit_price FROM stock_transactions WHERE id = ?',
      )
      .get('transaction-1') as { purchase_unit_price: number | null };
    assert.equal(transaction.purchase_unit_price, 4.5);
  } finally {
    database.close();
  }
});
