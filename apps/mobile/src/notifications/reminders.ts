import { withDatabaseTransaction } from '../database/transaction';
import type { SqliteDatabase } from '../database/types';
import { notifyLocalDataChanged } from '../sync/local-change-events';

export interface ItemReminderSetting {
  groceryItemId: string;
  itemName: string;
  enabled: boolean;
  leadTimeDays: number;
  recurringIntervalDays: number;
}

export interface ExpirySchedule {
  batchId: string;
  itemName: string;
  expiresAt: string;
  scheduledFor: string;
}

interface ReminderSettingRow {
  grocery_item_id: string;
  item_name: string;
  enabled: number;
  lead_time_days: number;
  recurring_interval_days: number;
}

interface ExpiryScheduleRow {
  batch_id: string;
  item_name: string;
  expires_at: string;
  scheduled_for: string;
}

async function listReminderSettingsWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<ItemReminderSetting[]> {
  const rows = await database.getAllAsync<ReminderSettingRow>(
    `SELECT i.id AS grocery_item_id, i.name AS item_name,
            COALESCE(r.enabled, 1) AS enabled,
            COALESCE(r.lead_time_days, 1) AS lead_time_days,
            COALESCE(r.recurring_interval_days, 0) AS recurring_interval_days
     FROM grocery_items i
     LEFT JOIN reminder_settings r
       ON r.grocery_item_id = i.id AND r.household_id = i.household_id
     WHERE i.household_id = ?
     ORDER BY i.name COLLATE NOCASE`,
    householdId,
  );
  return rows.map((row) => ({
    groceryItemId: row.grocery_item_id,
    itemName: row.item_name,
    enabled: row.enabled === 1,
    leadTimeDays: row.lead_time_days,
    recurringIntervalDays: row.recurring_interval_days,
  }));
}

async function saveReminderSettingWithDatabase(
  database: SqliteDatabase,
  householdId: string,
  groceryItemId: string,
  enabled: boolean,
  leadTimeDays: number,
  recurringIntervalDays = 0,
  makeId: () => string,
): Promise<void> {
  if (
    !Number.isInteger(leadTimeDays) ||
    leadTimeDays < 0 ||
    leadTimeDays > 365
  ) {
    throw new Error('Reminder lead time must be between 0 and 365 days');
  }
  if (
    !Number.isInteger(recurringIntervalDays) ||
    recurringIntervalDays < 0 ||
    recurringIntervalDays > 365
  ) {
    throw new Error(
      'Recurring reminder interval must be between 0 and 365 days',
    );
  }
  const updatedAt = new Date().toISOString();
  await withDatabaseTransaction(database, async () => {
    const item = await database.getFirstAsync<{ id: string }>(
      'SELECT id FROM grocery_items WHERE id = ? AND household_id = ?',
      groceryItemId,
      householdId,
    );
    if (!item) throw new Error('Grocery item was not found in this household');

    await database.runAsync(
      `INSERT INTO reminder_settings
        (id, household_id, grocery_item_id, enabled, lead_time_days, recurring_interval_days, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(household_id, grocery_item_id)
         WHERE grocery_item_id IS NOT NULL
       DO UPDATE SET
         enabled = excluded.enabled,
         lead_time_days = excluded.lead_time_days,
         recurring_interval_days = excluded.recurring_interval_days,
         updated_at = excluded.updated_at`,
      makeId(),
      householdId,
      groceryItemId,
      enabled ? 1 : 0,
      leadTimeDays,
      recurringIntervalDays,
      updatedAt,
    );
  });
}

async function listExpirySchedulesWithDatabase(
  database: SqliteDatabase,
  householdId: string,
): Promise<ExpirySchedule[]> {
  const rows = await database.getAllAsync<ExpiryScheduleRow>(
    `SELECT s.batch_id, i.name AS item_name, s.expires_at, s.scheduled_for
     FROM expiry_notification_schedules s
     JOIN inventory_batches b ON b.id = s.batch_id
     JOIN grocery_items i ON i.id = b.grocery_item_id
     WHERE s.household_id = ?
     ORDER BY s.scheduled_for`,
    householdId,
  );
  return rows.map((row) => ({
    batchId: row.batch_id,
    itemName: row.item_name,
    expiresAt: row.expires_at,
    scheduledFor: row.scheduled_for,
  }));
}

export function createReminderRepository(
  database: SqliteDatabase,
  makeId: () => string,
) {
  return {
    listReminderSettings: (householdId: string) =>
      listReminderSettingsWithDatabase(database, householdId),
    saveReminderSetting: (
      householdId: string,
      groceryItemId: string,
      enabled: boolean,
      leadTimeDays: number,
      recurringIntervalDays = 0,
    ) =>
      saveReminderSettingWithDatabase(
        database,
        householdId,
        groceryItemId,
        enabled,
        leadTimeDays,
        recurringIntervalDays,
        makeId,
      ),
    listExpirySchedules: (householdId: string) =>
      listExpirySchedulesWithDatabase(database, householdId),
  };
}

async function getRepository() {
  const [{ getDatabase }, { createId: makeId }] = await Promise.all([
    import('../database/connection'),
    import('../database/ids'),
  ]);
  return createReminderRepository(await getDatabase(), makeId);
}

export async function listReminderSettings(
  householdId: string,
): Promise<ItemReminderSetting[]> {
  return (await getRepository()).listReminderSettings(householdId);
}

export async function saveReminderSetting(
  householdId: string,
  groceryItemId: string,
  enabled: boolean,
  leadTimeDays: number,
  recurringIntervalDays = 0,
): Promise<void> {
  await (
    await getRepository()
  ).saveReminderSetting(
    householdId,
    groceryItemId,
    enabled,
    leadTimeDays,
    recurringIntervalDays,
  );
  notifyLocalDataChanged();
}

export async function listExpirySchedules(
  householdId: string,
): Promise<ExpirySchedule[]> {
  return (await getRepository()).listExpirySchedules(householdId);
}
