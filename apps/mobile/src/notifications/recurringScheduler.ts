import { withDatabaseTransaction } from '../database/transaction';
import type { SqliteDatabase } from '../database/types';

interface ReminderRow {
  grocery_item_id: string;
  item_name: string;
  interval_days: number;
}

interface StoredReminderRow {
  grocery_item_id: string;
  notification_id: string;
  interval_days: number;
}

export interface LocalRecurringNotificationPort {
  getAllScheduledNotificationsAsync(): Promise<{ identifier: string }[]>;
  scheduleNotificationAsync(request: {
    content: {
      title: string;
      body: string;
      data: { householdId: string; groceryItemId: string };
    };
    trigger: { type: 'timeInterval'; seconds: number; repeats: true };
  }): Promise<string>;
  cancelScheduledNotificationAsync(identifier: string): Promise<void>;
}

export async function reconcileRecurringNotifications(
  database: SqliteDatabase,
  householdId: string,
  notifications: LocalRecurringNotificationPort,
  now = new Date(),
): Promise<void> {
  const [reminders, storedSchedules, nativeSchedules] = await Promise.all([
    database.getAllAsync<ReminderRow>(
      `SELECT i.id AS grocery_item_id, i.name AS item_name,
              r.recurring_interval_days AS interval_days
       FROM reminder_settings r
       JOIN grocery_items i ON i.id = r.grocery_item_id
       WHERE r.household_id = ? AND r.recurring_interval_days > 0`,
      householdId,
    ),
    database.getAllAsync<StoredReminderRow>(
      `SELECT grocery_item_id, notification_id, interval_days
       FROM recurring_notification_schedules
       WHERE household_id = ?`,
      householdId,
    ),
    notifications.getAllScheduledNotificationsAsync(),
  ]);
  const nativeIds = new Set(
    nativeSchedules.map(({ identifier }) => identifier),
  );
  const desired = new Map(
    reminders.map((reminder) => [reminder.grocery_item_id, reminder]),
  );
  const existing = new Map(
    storedSchedules.map((schedule) => [schedule.grocery_item_id, schedule]),
  );

  for (const stored of storedSchedules) {
    const target = desired.get(stored.grocery_item_id);
    if (
      target &&
      stored.interval_days === target.interval_days &&
      nativeIds.has(stored.notification_id)
    ) {
      continue;
    }
    if (nativeIds.has(stored.notification_id)) {
      await notifications.cancelScheduledNotificationAsync(
        stored.notification_id,
      );
    }
    await database.runAsync(
      'DELETE FROM recurring_notification_schedules WHERE grocery_item_id = ?',
      stored.grocery_item_id,
    );
    existing.delete(stored.grocery_item_id);
  }

  for (const reminder of reminders) {
    if (existing.has(reminder.grocery_item_id)) continue;
    const notificationId = await notifications.scheduleNotificationAsync({
      content: {
        title: `Restock ${reminder.item_name}`,
        body: `It's time to check whether ${reminder.item_name} needs replenishing.`,
        data: { householdId, groceryItemId: reminder.grocery_item_id },
      },
      trigger: {
        type: 'timeInterval',
        seconds: reminder.interval_days * 24 * 60 * 60,
        repeats: true,
      },
    });
    try {
      await withDatabaseTransaction(database, async () => {
        await database.runAsync(
          `INSERT INTO recurring_notification_schedules
            (grocery_item_id, household_id, notification_id, interval_days, scheduled_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(grocery_item_id) DO UPDATE SET
             household_id = excluded.household_id,
             notification_id = excluded.notification_id,
             interval_days = excluded.interval_days,
             scheduled_at = excluded.scheduled_at,
             updated_at = excluded.updated_at`,
          reminder.grocery_item_id,
          householdId,
          notificationId,
          reminder.interval_days,
          now.toISOString(),
          now.toISOString(),
        );
      });
    } catch (error) {
      await notifications.cancelScheduledNotificationAsync(notificationId);
      throw error;
    }
  }
}
