import type { SqliteDatabase } from '../database/types';
import { withDatabaseTransaction } from '../database/transaction';

interface BatchReminderRow {
  batch_id: string;
  item_id: string;
  item_name: string;
  quantity: number;
  expires_at: string | null;
  storage_location: string | null;
  enabled: number;
  lead_time_days: number;
}

interface StoredScheduleRow {
  batch_id: string;
  notification_id: string;
  expires_at: string;
  scheduled_for: string;
}

export interface LocalNotificationPort {
  getAllScheduledNotificationsAsync(): Promise<{ identifier: string }[]>;
  scheduleNotificationAsync(request: {
    content: {
      title: string;
      body: string;
      data: { householdId: string; batchId: string; groceryItemId: string };
    };
    trigger: { type: 'date'; date: Date; channelId?: string };
  }): Promise<string>;
  cancelScheduledNotificationAsync(identifier: string): Promise<void>;
}

export interface ExpiryReminderCandidate {
  batchId: string;
  itemId: string;
  itemName: string;
  quantity: number;
  expiresAt: string;
  storageLocation: string | null;
  leadTimeDays: number;
}

export function getExpiryReminderDate(
  expiresAt: string,
  leadTimeDays: number,
  now: Date,
): Date | null {
  if (!Number.isInteger(leadTimeDays) || leadTimeDays < 0) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(expiresAt);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const expiry = new Date(year, month - 1, day, 9, 0, 0, 0);
  if (
    expiry.getFullYear() !== year ||
    expiry.getMonth() !== month - 1 ||
    expiry.getDate() !== day
  ) {
    return null;
  }
  expiry.setDate(expiry.getDate() - leadTimeDays);
  return expiry.getTime() > now.getTime() ? expiry : null;
}

export function buildExpiryReminderBody(
  candidate: ExpiryReminderCandidate,
): string {
  const expiryDate = candidate.expiresAt.slice(0, 10);
  const timing =
    candidate.leadTimeDays === 0 ? 'expires today' : `expires on ${expiryDate}`;
  const storage = candidate.storageLocation
    ? ` Stored in ${candidate.storageLocation}.`
    : '';
  return `${candidate.itemName} ${timing}.${storage} You have ${candidate.quantity} remaining.`;
}

export async function reconcileExpiryNotifications(
  database: SqliteDatabase,
  householdId: string,
  notifications: LocalNotificationPort,
  now = new Date(),
  permissionGranted = true,
): Promise<void> {
  const [batches, storedSchedules, nativeSchedules] = await Promise.all([
    database.getAllAsync<BatchReminderRow>(
      `SELECT b.id AS batch_id, i.id AS item_id, i.name AS item_name,
              b.quantity, b.expires_at, b.storage_location,
              COALESCE(r.enabled, 1) AS enabled,
              COALESCE(r.lead_time_days, 1) AS lead_time_days
       FROM inventory_batches b
       JOIN grocery_items i ON i.id = b.grocery_item_id
       LEFT JOIN reminder_settings r
         ON r.grocery_item_id = i.id AND r.household_id = i.household_id
       WHERE i.household_id = ?`,
      householdId,
    ),
    database.getAllAsync<StoredScheduleRow>(
      `SELECT batch_id, notification_id, expires_at, scheduled_for
       FROM expiry_notification_schedules
       WHERE household_id = ?`,
      householdId,
    ),
    notifications.getAllScheduledNotificationsAsync(),
  ]);

  const nativeIds = new Set(
    nativeSchedules.map(({ identifier }) => identifier),
  );
  const existingByBatch = new Map(
    storedSchedules.map((schedule) => [schedule.batch_id, schedule]),
  );
  const desired = new Map<
    string,
    { batch: BatchReminderRow; scheduledFor: Date }
  >();

  for (const batch of batches) {
    if (!permissionGranted) break;
    if (batch.quantity <= 0 || !batch.expires_at || batch.enabled !== 1) {
      continue;
    }
    const scheduledFor = getExpiryReminderDate(
      batch.expires_at,
      batch.lead_time_days,
      now,
    );
    if (scheduledFor) desired.set(batch.batch_id, { batch, scheduledFor });
  }

  for (const stored of storedSchedules) {
    const target = desired.get(stored.batch_id);
    const expectedDate = target?.scheduledFor.toISOString();
    const unchanged =
      target !== undefined &&
      stored.expires_at === target.batch.expires_at &&
      stored.scheduled_for === expectedDate &&
      nativeIds.has(stored.notification_id);
    if (unchanged) continue;

    if (nativeIds.has(stored.notification_id)) {
      await notifications.cancelScheduledNotificationAsync(
        stored.notification_id,
      );
    }
    await database.runAsync(
      'DELETE FROM expiry_notification_schedules WHERE batch_id = ?',
      stored.batch_id,
    );
    existingByBatch.delete(stored.batch_id);
  }

  for (const [batchId, target] of desired) {
    if (existingByBatch.has(batchId)) continue;
    const notificationId = await notifications.scheduleNotificationAsync({
      content: {
        title: `${target.batch.item_name} expires soon`,
        body: buildExpiryReminderBody({
          batchId,
          itemId: target.batch.item_id,
          itemName: target.batch.item_name,
          quantity: target.batch.quantity,
          expiresAt: target.batch.expires_at ?? '',
          storageLocation: target.batch.storage_location,
          leadTimeDays: target.batch.lead_time_days,
        }),
        data: {
          householdId,
          batchId,
          groceryItemId: target.batch.item_id,
        },
      },
      trigger: { type: 'date', date: target.scheduledFor },
    });

    try {
      await withDatabaseTransaction(database, async () => {
        await database.runAsync(
          `INSERT INTO expiry_notification_schedules
            (batch_id, household_id, notification_id, expires_at, scheduled_for, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(batch_id) DO UPDATE SET
             household_id = excluded.household_id,
             notification_id = excluded.notification_id,
             expires_at = excluded.expires_at,
             scheduled_for = excluded.scheduled_for,
             updated_at = excluded.updated_at`,
          batchId,
          householdId,
          notificationId,
          target.batch.expires_at,
          target.scheduledFor.toISOString(),
          now.toISOString(),
        );
      });
    } catch (error) {
      await notifications.cancelScheduledNotificationAsync(notificationId);
      throw error;
    }
  }
}
