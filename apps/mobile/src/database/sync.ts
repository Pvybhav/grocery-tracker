import type {
  SyncMutation,
  SyncRemoteChange,
  SyncConflictResolution,
  SyncResponse,
} from '@grocery/shared';
import { withDatabaseTransaction } from './transaction';
import { LocalDatabaseError } from './errors';
import type { SqliteDatabase } from './types';

interface OutboxQueryRow {
  id: string;
  entity_type: SyncMutation['entityType'];
  entity_id: string;
  operation: SyncMutation['operation'];
  payload: string;
  base_revision: number;
}

interface PendingOutboxCountRow {
  count: number;
}

interface SyncCursorQueryRow {
  cursor: string | null;
}

export interface LocalSyncConflict {
  id: string;
  serverConflictId: string;
  entityType: SyncMutation['entityType'];
  entityId: string;
  localPayload: Record<string, unknown>;
  remotePayload: Record<string, unknown>;
  remoteRevision: number;
  createdAt: string;
}

interface SyncConflictQueryRow {
  id: string;
  server_conflict_id: string;
  entity_type: SyncMutation['entityType'];
  entity_id: string;
  local_data: string;
  remote_data: string;
  remote_revision: number;
  created_at: string;
}

function assertPayload(
  payload: unknown,
  entityId: string,
  householdId: string,
): Record<string, unknown> {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new LocalDatabaseError('Sync payload is invalid');
  }
  const record = payload as Record<string, unknown>;
  if (record.id !== entityId || record.household_id !== householdId) {
    throw new LocalDatabaseError(
      'Sync payload does not match the current household or entity',
    );
  }
  return record;
}

function requiredString(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') {
    throw new LocalDatabaseError(`Sync payload field ${key} is invalid`);
  }
  return value;
}

function nullableString(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new LocalDatabaseError(`Sync payload field ${key} is invalid`);
  }
  return value;
}

function requiredNumber(payload: Record<string, unknown>, key: string): number {
  const value = payload[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LocalDatabaseError(`Sync payload field ${key} is invalid`);
  }
  return value;
}

function nullableNumber(
  payload: Record<string, unknown>,
  key: string,
): number | null {
  const value = payload[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LocalDatabaseError(`Sync payload field ${key} is invalid`);
  }
  return value;
}

async function applyRemoteChange(
  database: SqliteDatabase,
  householdId: string,
  change: SyncRemoteChange,
): Promise<void> {
  const payload = assertPayload(change.payload, change.entityId, householdId);
  if (change.operation === 'delete') {
    switch (change.entityType) {
      case 'grocery_item':
        await database.runAsync(
          'DELETE FROM grocery_items WHERE id = ? AND household_id = ?',
          change.entityId,
          householdId,
        );
        break;
      case 'inventory_batch':
        await database.runAsync(
          `DELETE FROM inventory_batches
           WHERE id = ? AND grocery_item_id IN (
             SELECT id FROM grocery_items WHERE household_id = ?
           )`,
          change.entityId,
          householdId,
        );
        break;
      case 'stock_transaction':
        await database.runAsync(
          'DELETE FROM stock_transactions WHERE id = ? AND household_id = ?',
          change.entityId,
          householdId,
        );
        break;
      case 'shopping_list':
        await database.runAsync(
          'DELETE FROM shopping_lists WHERE id = ? AND household_id = ?',
          change.entityId,
          householdId,
        );
        break;
      case 'shopping_list_item': {
        await database.runAsync(
          `DELETE FROM shopping_list_items WHERE id = ? AND shopping_list_id IN (
             SELECT id FROM shopping_lists WHERE household_id = ?
           )`,
          change.entityId,
          householdId,
        );
        break;
      }
      case 'reminder_setting':
        await database.runAsync(
          'DELETE FROM reminder_settings WHERE id = ? AND household_id = ?',
          change.entityId,
          householdId,
        );
        break;
    }
    return;
  }

  switch (change.entityType) {
    case 'grocery_item':
      await database.runAsync(
        `INSERT INTO grocery_items
          (id, household_id, name, category, base_unit, low_stock_threshold,
           current_unit_price, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           household_id = excluded.household_id,
           name = excluded.name,
           category = excluded.category,
           base_unit = excluded.base_unit,
           low_stock_threshold = excluded.low_stock_threshold,
           current_unit_price = excluded.current_unit_price,
           updated_at = excluded.updated_at`,
        change.entityId,
        householdId,
        requiredString(payload, 'name'),
        nullableString(payload, 'category'),
        requiredString(payload, 'base_unit'),
        requiredNumber(payload, 'low_stock_threshold'),
        nullableNumber(payload, 'current_unit_price'),
        requiredString(payload, 'created_at'),
        requiredString(payload, 'updated_at'),
      );
      break;
    case 'inventory_batch':
      await database.runAsync(
        `INSERT INTO inventory_batches
          (id, grocery_item_id, quantity, expires_at, storage_location, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           grocery_item_id = excluded.grocery_item_id,
           quantity = excluded.quantity,
           expires_at = excluded.expires_at,
           storage_location = excluded.storage_location`,
        change.entityId,
        requiredString(payload, 'grocery_item_id'),
        requiredNumber(payload, 'quantity'),
        nullableString(payload, 'expires_at'),
        nullableString(payload, 'storage_location'),
        requiredString(payload, 'created_at'),
      );
      break;
    case 'stock_transaction': {
      const groceryItemId = requiredString(payload, 'grocery_item_id');
      const createdAt = requiredString(payload, 'created_at');
      const purchaseUnitPrice =
        payload.purchase_unit_price === undefined
          ? ((
              await database.getFirstAsync<{ unit_price: number }>(
                `SELECT i.unit_price
                 FROM shopping_list_items i
                 WHERE i.grocery_item_id = ? AND i.checked = 1
                   AND i.stock_added = 1 AND i.checked_at = ?
                   AND i.unit_price IS NOT NULL
                 LIMIT 1`,
                groceryItemId,
                createdAt,
              )
            )?.unit_price ?? null)
          : nullableNumber(payload, 'purchase_unit_price');
      await database.runAsync(
        `INSERT INTO stock_transactions
          (id, household_id, grocery_item_id, batch_id, change_amount,
           reason, created_at, purchase_unit_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           grocery_item_id = excluded.grocery_item_id,
           batch_id = excluded.batch_id,
           change_amount = excluded.change_amount,
           reason = excluded.reason,
           purchase_unit_price = COALESCE(
             excluded.purchase_unit_price,
             stock_transactions.purchase_unit_price
           )`,
        change.entityId,
        householdId,
        groceryItemId,
        nullableString(payload, 'batch_id'),
        requiredNumber(payload, 'change_amount'),
        requiredString(payload, 'reason'),
        createdAt,
        purchaseUnitPrice,
      );
      break;
    }
    case 'shopping_list':
      await database.runAsync(
        `INSERT INTO shopping_lists
          (id, household_id, title, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           household_id = excluded.household_id,
           title = excluded.title,
           status = excluded.status,
           updated_at = excluded.updated_at`,
        change.entityId,
        householdId,
        requiredString(payload, 'title'),
        requiredString(payload, 'status'),
        requiredString(payload, 'created_at'),
        requiredString(payload, 'updated_at'),
      );
      break;
    case 'shopping_list_item': {
      const baseUnit = nullableString(payload, 'base_unit') ?? 'pcs';
      const stockAddedValue =
        payload.stock_added === undefined
          ? 0
          : requiredNumber(payload, 'stock_added');
      if (stockAddedValue !== 0 && stockAddedValue !== 1) {
        throw new LocalDatabaseError(
          'Sync payload field stock_added is invalid',
        );
      }
      const groceryItemId = nullableString(payload, 'grocery_item_id');
      const checked = requiredNumber(payload, 'checked');
      const unitPrice = nullableNumber(payload, 'unit_price');
      const checkedAt = nullableString(payload, 'checked_at');
      const createdAt = requiredString(payload, 'created_at');
      await database.runAsync(
        `INSERT INTO shopping_list_items
          (id, shopping_list_id, grocery_item_id, name, quantity, base_unit,
           checked, stock_added, unit_price, checked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           shopping_list_id = excluded.shopping_list_id,
           grocery_item_id = excluded.grocery_item_id,
           name = excluded.name,
           quantity = excluded.quantity,
           base_unit = excluded.base_unit,
           checked = excluded.checked,
           stock_added = excluded.stock_added,
           unit_price = excluded.unit_price,
           checked_at = excluded.checked_at`,
        change.entityId,
        requiredString(payload, 'shopping_list_id'),
        groceryItemId,
        requiredString(payload, 'name'),
        requiredNumber(payload, 'quantity'),
        baseUnit,
        checked,
        stockAddedValue,
        unitPrice,
        checkedAt,
        createdAt,
      );
      if (
        checked === 1 &&
        stockAddedValue === 1 &&
        groceryItemId &&
        unitPrice !== null &&
        checkedAt
      ) {
        await database.runAsync(
          `UPDATE stock_transactions
           SET purchase_unit_price = ?
           WHERE household_id = ? AND grocery_item_id = ?
             AND reason = 'restock' AND created_at = ?
             AND purchase_unit_price IS NULL`,
          unitPrice,
          householdId,
          groceryItemId,
          checkedAt,
        );
      }
      break;
    }
    case 'reminder_setting':
      await database.runAsync(
        `INSERT INTO reminder_settings
          (id, household_id, grocery_item_id, enabled, lead_time_days, recurring_interval_days, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(household_id, grocery_item_id)
           WHERE grocery_item_id IS NOT NULL
         DO UPDATE SET
           id = excluded.id,
           enabled = excluded.enabled,
           lead_time_days = excluded.lead_time_days,
           recurring_interval_days = excluded.recurring_interval_days,
           updated_at = excluded.updated_at`,
        change.entityId,
        householdId,
        nullableString(payload, 'grocery_item_id'),
        requiredNumber(payload, 'enabled'),
        requiredNumber(payload, 'lead_time_days'),
        requiredNumber(payload, 'recurring_interval_days'),
        requiredString(payload, 'updated_at'),
      );
      break;
  }
}

async function listPendingOutboxWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  limit: number,
): Promise<SyncMutation[]> {
  const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  return withDatabaseTransaction(database, async () => {
    await database.runAsync(
      `DELETE FROM outbox
       WHERE rowid IN (
         SELECT older.rowid
         FROM outbox older
         WHERE json_extract(older.payload, '$.household_id') = ?
           AND EXISTS (
           SELECT 1 FROM outbox newer
           WHERE newer.entity_type = older.entity_type
             AND newer.entity_id = older.entity_id
             AND json_extract(newer.payload, '$.household_id') = ?
             AND newer.rowid > older.rowid
         )
       )`,
      householdId,
      householdId,
    );
    const rows = await database.getAllAsync<OutboxQueryRow>(
      `SELECT id, entity_type, entity_id, operation, payload, base_revision
       FROM outbox
       WHERE json_extract(payload, '$.household_id') = ?
       ORDER BY created_at, rowid LIMIT ?`,
      householdId,
      boundedLimit,
    );
    for (const row of rows) {
      await database.runAsync(
        'UPDATE outbox SET attempts = attempts + 1, last_error = NULL WHERE id = ?',
        row.id,
      );
    }
    return rows.map((row) => {
      let payload: unknown;
      try {
        payload = JSON.parse(row.payload);
      } catch (error) {
        throw new LocalDatabaseError('Stored sync payload is invalid', {
          cause: error,
        });
      }
      if (
        typeof payload !== 'object' ||
        payload === null ||
        Array.isArray(payload)
      ) {
        throw new LocalDatabaseError('Stored sync payload is invalid');
      }
      return {
        mutationId: row.id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        operation: row.operation,
        baseRevision: row.base_revision,
        payload: payload as Record<string, unknown>,
      };
    });
  });
}

async function getCursorWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<string | null> {
  const cursor = await database.getFirstAsync<SyncCursorQueryRow>(
    'SELECT cursor FROM sync_cursors WHERE scope = ?',
    householdId,
  );
  return cursor?.cursor ?? null;
}

async function countPendingOutboxWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<number> {
  const result = await database.getFirstAsync<PendingOutboxCountRow>(
    `SELECT COUNT(*) AS count FROM outbox
     WHERE json_extract(payload, '$.household_id') = ?`,
    householdId,
  );
  return result?.count ?? 0;
}

async function listUnresolvedConflictsWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<LocalSyncConflict[]> {
  const rows = await database.getAllAsync<SyncConflictQueryRow>(
    `SELECT id, server_conflict_id, entity_type, entity_id, local_data,
            remote_data, remote_revision, created_at
     FROM sync_conflicts
     WHERE household_id = ? AND resolved_at IS NULL
     ORDER BY created_at DESC`,
    householdId,
  );
  return rows.map((row) => {
    try {
      const localPayload = assertPayload(
        JSON.parse(row.local_data),
        row.entity_id,
        householdId,
      );
      const remotePayload = assertPayload(
        JSON.parse(row.remote_data),
        row.entity_id,
        householdId,
      );
      return {
        id: row.id,
        serverConflictId: row.server_conflict_id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        localPayload,
        remotePayload,
        remoteRevision: row.remote_revision,
        createdAt: row.created_at,
      };
    } catch (error) {
      throw new LocalDatabaseError('Stored sync conflict is invalid', {
        cause: error,
      });
    }
  });
}

async function applyConflictResolutionWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  conflictId: string,
  resolution: SyncConflictResolution,
): Promise<void> {
  await withDatabaseTransaction(database, async () => {
    await database.runAsync(
      'UPDATE sync_runtime SET suppress_outbox = 1 WHERE id = 1',
    );
    await applyRemoteChange(database, householdId, {
      cursor: '',
      mutationId: `resolve-${conflictId}`,
      deviceId: '',
      entityType: resolution.entityType,
      entityId: resolution.entityId,
      operation: resolution.operation,
      revision: resolution.revision,
      payload: resolution.payload,
    });
    await database.runAsync(
      `INSERT INTO sync_entity_revisions
        (entity_type, entity_id, revision, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id) DO UPDATE SET
         revision = MAX(revision, excluded.revision),
         updated_at = excluded.updated_at`,
      resolution.entityType,
      resolution.entityId,
      resolution.revision,
      new Date().toISOString(),
    );
    const updated = await database.runAsync(
      `UPDATE sync_conflicts SET resolved_at = ?
       WHERE id = ? AND household_id = ? AND resolved_at IS NULL`,
      new Date().toISOString(),
      conflictId,
      householdId,
    );
    if (updated.changes !== 1) {
      throw new LocalDatabaseError('Sync conflict is no longer available');
    }
    await database.runAsync(
      'UPDATE sync_runtime SET suppress_outbox = 0 WHERE id = 1',
    );
  });
}

async function applySyncResponseWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  deviceId: string,
  response: SyncResponse,
  makeId: () => string,
): Promise<void> {
  await withDatabaseTransaction(database, async () => {
    await database.runAsync(
      'UPDATE sync_runtime SET suppress_outbox = 1 WHERE id = 1',
    );

    for (const accepted of response.accepted) {
      await database.runAsync(
        'DELETE FROM outbox WHERE id = ?',
        accepted.mutationId,
      );
      await database.runAsync(
        `INSERT INTO sync_entity_revisions
          (entity_type, entity_id, revision, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           revision = MAX(revision, excluded.revision),
           updated_at = excluded.updated_at`,
        accepted.entityType,
        accepted.entityId,
        accepted.revision,
        new Date().toISOString(),
      );
      await database.runAsync(
        `UPDATE outbox SET base_revision = ?
         WHERE entity_type = ? AND entity_id = ?`,
        accepted.revision,
        accepted.entityType,
        accepted.entityId,
      );
    }

    for (const conflict of response.conflicts) {
      await database.runAsync(
        `INSERT INTO sync_conflicts
          (id, household_id, server_conflict_id, entity_type, entity_id,
           local_data, remote_data, remote_revision, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(server_conflict_id)
           WHERE server_conflict_id IS NOT NULL
         DO UPDATE SET
           remote_data = excluded.remote_data,
           remote_revision = excluded.remote_revision`,
        makeId(),
        householdId,
        conflict.id,
        conflict.entityType,
        conflict.entityId,
        JSON.stringify(conflict.localPayload),
        JSON.stringify(conflict.remotePayload),
        conflict.remoteRevision,
        new Date().toISOString(),
      );
      await database.runAsync(
        'DELETE FROM outbox WHERE id = ?',
        conflict.mutationId,
      );
    }

    for (const change of response.changes) {
      if (change.resolvedConflictId) {
        await database.runAsync(
          `UPDATE sync_conflicts SET resolved_at = ?
           WHERE household_id = ? AND server_conflict_id = ?
             AND resolved_at IS NULL`,
          new Date().toISOString(),
          householdId,
          change.resolvedConflictId,
        );
      }
      if (change.deviceId === deviceId) {
        await database.runAsync(
          `INSERT INTO sync_entity_revisions
            (entity_type, entity_id, revision, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(entity_type, entity_id) DO UPDATE SET
             revision = MAX(revision, excluded.revision),
             updated_at = excluded.updated_at`,
          change.entityType,
          change.entityId,
          change.revision,
          new Date().toISOString(),
        );
        continue;
      }
      const hasLocalChange = await database.getFirstAsync<{ id: string }>(
        `SELECT id FROM outbox
         WHERE entity_type = ? AND entity_id = ?
         LIMIT 1`,
        change.entityType,
        change.entityId,
      );
      const hasOpenConflict = await database.getFirstAsync<{ id: string }>(
        `SELECT id FROM sync_conflicts
         WHERE entity_type = ? AND entity_id = ? AND resolved_at IS NULL
         LIMIT 1`,
        change.entityType,
        change.entityId,
      );
      if (hasLocalChange || hasOpenConflict) continue;

      const current = await database.getFirstAsync<{ revision: number }>(
        `SELECT revision FROM sync_entity_revisions
         WHERE entity_type = ? AND entity_id = ?`,
        change.entityType,
        change.entityId,
      );
      if (change.revision <= (current?.revision ?? 0)) continue;
      await applyRemoteChange(database, householdId, change);
      await database.runAsync(
        `INSERT INTO sync_entity_revisions
          (entity_type, entity_id, revision, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           revision = MAX(revision, excluded.revision),
           updated_at = excluded.updated_at`,
        change.entityType,
        change.entityId,
        change.revision,
        new Date().toISOString(),
      );
    }

    if (response.cursor) {
      await database.runAsync(
        `INSERT INTO sync_cursors (id, scope, cursor, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET
           cursor = excluded.cursor,
           updated_at = excluded.updated_at`,
        makeId(),
        householdId,
        response.cursor,
        new Date().toISOString(),
      );
    }
    await database.runAsync(
      `INSERT INTO device_sync_states (id, device_id, last_sync_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         last_sync_at = excluded.last_sync_at,
         updated_at = excluded.updated_at`,
      makeId(),
      deviceId,
      new Date().toISOString(),
      new Date().toISOString(),
    );
    await database.runAsync(
      'UPDATE sync_runtime SET suppress_outbox = 0 WHERE id = 1',
    );
  });
}

async function recordOutboxErrorWithDatabase(
  database: SqliteDatabase,
  mutationIds: readonly string[],
  message: string,
): Promise<void> {
  await withDatabaseTransaction(database, async () => {
    for (const id of mutationIds) {
      await database.runAsync(
        'UPDATE outbox SET last_error = ? WHERE id = ?',
        message.slice(0, 500),
        id,
      );
    }
  });
}

export function createSyncRepository(
  database: SqliteDatabase,
  makeId: () => string,
) {
  return {
    listPendingOutbox: (householdId: string, limit: number) =>
      listPendingOutboxWithDatabase(database, householdId, limit),
    countPendingOutbox: (householdId: string) =>
      countPendingOutboxWithDatabase(database, householdId),
    getCursor: (householdId: string) =>
      getCursorWithDatabase(database, householdId),
    listUnresolvedConflicts: (householdId: string) =>
      listUnresolvedConflictsWithDatabase(database, householdId),
    applyResponse: (
      householdId: string,
      deviceId: string,
      response: SyncResponse,
    ) =>
      applySyncResponseWithDatabase(
        database,
        householdId,
        deviceId,
        response,
        makeId,
      ),
    applyConflictResolution: (
      householdId: string,
      conflictId: string,
      resolution: SyncConflictResolution,
    ) =>
      applyConflictResolutionWithDatabase(
        database,
        householdId,
        conflictId,
        resolution,
      ),
    recordOutboxError: (mutationIds: readonly string[], message: string) =>
      recordOutboxErrorWithDatabase(database, mutationIds, message),
  };
}

async function getRepository() {
  const [{ getDatabase }, { createId }] = await Promise.all([
    import('./connection'),
    import('./ids'),
  ]);
  return createSyncRepository(await getDatabase(), createId);
}

export async function listPendingOutbox(
  householdId: string,
  limit = 100,
): Promise<SyncMutation[]> {
  return (await getRepository()).listPendingOutbox(householdId, limit);
}

export async function countPendingOutbox(householdId: string): Promise<number> {
  return (await getRepository()).countPendingOutbox(householdId);
}

export async function getSyncCursor(
  householdId: string,
): Promise<string | null> {
  return (await getRepository()).getCursor(householdId);
}

export async function listUnresolvedSyncConflicts(
  householdId: string,
): Promise<LocalSyncConflict[]> {
  return (await getRepository()).listUnresolvedConflicts(householdId);
}

export async function applySyncResponse(
  householdId: string,
  deviceId: string,
  response: SyncResponse,
): Promise<void> {
  await (await getRepository()).applyResponse(householdId, deviceId, response);
}

export async function applySyncConflictResolution(
  householdId: string,
  conflictId: string,
  resolution: SyncConflictResolution,
): Promise<void> {
  await (
    await getRepository()
  ).applyConflictResolution(householdId, conflictId, resolution);
}

export async function recordOutboxError(
  mutationIds: readonly string[],
  message: string,
): Promise<void> {
  await (await getRepository()).recordOutboxError(mutationIds, message);
}
