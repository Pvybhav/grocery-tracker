import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type {
  HouseholdMembership,
  SyncConflictResolution,
  SyncResponse,
  User,
} from '@grocery/shared';
import { initializeDatabase } from '../initialize';
import { createInventoryRepository } from '../inventory';
import { createSyncRepository } from '../sync';
import { withDatabaseTransaction } from '../transaction';
import type { SqliteDatabase } from '../types';

function createTestDatabase(): {
  adapter: SqliteDatabase;
  close: () => void;
} {
  const raw = new DatabaseSync(':memory:');
  const adapter: SqliteDatabase = {
    async execAsync(source) {
      raw.exec(source);
    },
    async getFirstAsync<T>(
      source: string,
      ...params: (string | number | null)[]
    ) {
      return (raw.prepare(source).get(...params) as T | undefined) ?? null;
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
  return { adapter, close: () => raw.close() };
}

const user: User = {
  id: 'user-1',
  email: 'person@example.com',
  displayName: 'Pantry owner',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const household: HouseholdMembership = {
  id: 'household-1',
  name: 'Home',
  ownerId: user.id,
  role: 'owner' as HouseholdMembership['role'],
  createdAt: '2026-01-01T00:00:00.000Z',
};

test('serializes concurrent transactions on the same database connection', async () => {
  const database = createTestDatabase();
  try {
    let markFirstStarted = () => {};
    let releaseFirst: () => void = () => {};
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = withDatabaseTransaction(database.adapter, async () => {
      markFirstStarted();
      await firstGate;
      return 'first';
    });

    await firstStarted;
    const second = withDatabaseTransaction(
      database.adapter,
      async () => 'second',
    );
    releaseFirst();

    assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  } finally {
    database.close();
  }
});

test('outbox atomically captures local writes and applies remote sync without echoing', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const sync = createSyncRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Rice',
      baseUnit: 'kg',
      quantity: 3,
      lowStockThreshold: 1,
    });

    const pending = await sync.listPendingOutbox(household.id, 100);
    assert.equal(await sync.countPendingOutbox(household.id), 3);
    assert.deepEqual(pending.map(({ entityType }) => entityType).sort(), [
      'grocery_item',
      'inventory_batch',
      'stock_transaction',
    ]);
    assert.ok(
      pending.every((change) => change.payload.household_id === household.id),
    );
    assert.equal(pending[0]?.baseRevision, 0);

    const deviceId = '00000000-0000-4000-8000-000000000001';
    const initialResponse: SyncResponse = {
      accepted: pending.map((change) => ({
        mutationId: change.mutationId,
        revision: 1,
        entityType: change.entityType,
        entityId: change.entityId,
      })),
      conflicts: [],
      changes: pending.map((change) => ({
        cursor: '0123456789abcdef01234567',
        mutationId: change.mutationId,
        deviceId,
        entityType: change.entityType,
        entityId: change.entityId,
        operation: change.operation,
        revision: 1,
        payload: change.payload,
      })),
      cursor: '0123456789abcdef01234567',
      hasMore: false,
    };
    await sync.applyResponse(household.id, deviceId, initialResponse);
    assert.deepEqual(await sync.listPendingOutbox(household.id, 100), []);
    assert.equal(await sync.countPendingOutbox(household.id), 0);

    await inventory.addStock({
      householdId: household.id,
      name: 'Rice',
      baseUnit: 'kg',
      quantity: 1,
      lowStockThreshold: 2,
    });
    const nextPending = await sync.listPendingOutbox(household.id, 100);
    const localItemChange = nextPending.find(
      (change) => change.entityType === 'grocery_item',
    );
    assert.ok(localItemChange);
    assert.equal(localItemChange.baseRevision, 1);
    const remotePayload = {
      ...localItemChange.payload,
      low_stock_threshold: 5,
    };
    const conflictResponse: SyncResponse = {
      accepted: nextPending
        .filter((change) => change.mutationId !== localItemChange.mutationId)
        .map(({ mutationId, entityType, entityId }) => ({
          mutationId,
          revision: 1,
          entityType,
          entityId,
        })),
      conflicts: [
        {
          id: 'server-conflict-1',
          mutationId: localItemChange.mutationId,
          entityType: 'grocery_item',
          entityId: localItemChange.entityId,
          remoteRevision: 2,
          localPayload: localItemChange.payload,
          remotePayload,
        },
      ],
      changes: [
        {
          cursor: '1123456789abcdef01234567',
          mutationId: 'remote-mutation-1',
          deviceId: '00000000-0000-4000-8000-000000000002',
          entityType: 'grocery_item',
          entityId: localItemChange.entityId,
          operation: 'upsert',
          revision: 2,
          payload: remotePayload,
        },
      ],
      cursor: '1123456789abcdef01234567',
      hasMore: false,
    };
    await sync.applyResponse(household.id, deviceId, conflictResponse);

    const localItem = (await inventory.listInventory(household.id))[0];
    assert.equal(localItem?.lowStockThreshold, 2);
    const conflicts = await database.adapter.getAllAsync<{
      server_conflict_id: string;
      local_data: string;
      remote_data: string;
      resolved_at: string | null;
    }>(
      'SELECT server_conflict_id, local_data, remote_data, resolved_at FROM sync_conflicts',
    );
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0]?.server_conflict_id, 'server-conflict-1');
    assert.equal(
      JSON.parse(conflicts[0]?.local_data ?? '{}').low_stock_threshold,
      2,
    );
    assert.equal(
      JSON.parse(conflicts[0]?.remote_data ?? '{}').low_stock_threshold,
      5,
    );
    assert.equal(conflicts[0]?.resolved_at, null);
    assert.deepEqual(await sync.listPendingOutbox(household.id, 100), []);

    const storedConflict = await database.adapter.getFirstAsync<{ id: string }>(
      'SELECT id FROM sync_conflicts WHERE household_id = ?',
      household.id,
    );
    assert.ok(storedConflict);
    const resolution: SyncConflictResolution = {
      resolution: 'remote',
      entityType: 'grocery_item',
      entityId: localItemChange.entityId,
      operation: 'upsert',
      payload: remotePayload,
      revision: 2,
    };
    await sync.applyConflictResolution(
      household.id,
      storedConflict.id,
      resolution,
    );
    assert.equal(
      (await inventory.listInventory(household.id))[0]?.lowStockThreshold,
      5,
    );
    assert.deepEqual(await sync.listUnresolvedConflicts(household.id), []);
    assert.deepEqual(await sync.listPendingOutbox(household.id, 100), []);
  } finally {
    database.close();
  }
});
