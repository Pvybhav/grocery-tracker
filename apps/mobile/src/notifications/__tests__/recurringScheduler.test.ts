import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { HouseholdMembership, User } from '@grocery/shared';
import { initializeDatabase } from '../../database/initialize';
import { createInventoryRepository } from '../../database/inventory';
import { createReminderRepository } from '../reminders';
import {
  reconcileRecurringNotifications,
  type LocalRecurringNotificationPort,
} from '../recurringScheduler';
import type { SqliteDatabase } from '../../database/types';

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

test('recurring reminders reconcile schedules, interval changes, and disabling', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const makeId = () => `id-${++id}`;
    const inventory = createInventoryRepository(database.adapter, makeId);
    const reminders = createReminderRepository(database.adapter, makeId);
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Coffee',
      baseUnit: 'bags',
      quantity: 1,
    });
    const [setting] = await reminders.listReminderSettings(household.id);
    assert.ok(setting);

    const scheduled = new Map<string, number>();
    let notificationId = 0;
    const port: LocalRecurringNotificationPort = {
      async getAllScheduledNotificationsAsync() {
        return [...scheduled.keys()].map((identifier) => ({ identifier }));
      },
      async scheduleNotificationAsync({ trigger }) {
        const identifier = `notification-${++notificationId}`;
        scheduled.set(identifier, trigger.seconds);
        return identifier;
      },
      async cancelScheduledNotificationAsync(identifier) {
        scheduled.delete(identifier);
      },
    };

    await reminders.saveReminderSetting(
      household.id,
      setting.groceryItemId,
      setting.enabled,
      setting.leadTimeDays,
      7,
    );
    await reconcileRecurringNotifications(
      database.adapter,
      household.id,
      port,
      new Date('2026-05-01T00:00:00.000Z'),
    );
    assert.deepEqual([...scheduled.values()], [7 * 24 * 60 * 60]);

    await reconcileRecurringNotifications(
      database.adapter,
      household.id,
      port,
      new Date('2026-05-01T00:00:00.000Z'),
    );
    assert.equal(scheduled.size, 1);

    await reminders.saveReminderSetting(
      household.id,
      setting.groceryItemId,
      setting.enabled,
      setting.leadTimeDays,
      2,
    );
    await reconcileRecurringNotifications(
      database.adapter,
      household.id,
      port,
      new Date('2026-05-01T00:00:00.000Z'),
    );
    assert.deepEqual([...scheduled.values()], [2 * 24 * 60 * 60]);

    await reminders.saveReminderSetting(
      household.id,
      setting.groceryItemId,
      setting.enabled,
      setting.leadTimeDays,
      0,
    );
    await reconcileRecurringNotifications(
      database.adapter,
      household.id,
      port,
      new Date('2026-05-01T00:00:00.000Z'),
    );
    assert.equal(scheduled.size, 0);
  } finally {
    database.close();
  }
});
