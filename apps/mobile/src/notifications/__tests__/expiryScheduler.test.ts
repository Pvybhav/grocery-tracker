import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { HouseholdMembership, User } from '@grocery/shared';
import { initializeDatabase } from '../../database/initialize';
import { createInventoryRepository } from '../../database/inventory';
import type { SqliteDatabase } from '../../database/types';
import {
  getExpiryReminderDate,
  reconcileExpiryNotifications,
  type LocalNotificationPort,
} from '../expiryScheduler';
import { createReminderRepository } from '../reminders';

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
  id: 'reminder-user',
  email: 'reminders@example.com',
  displayName: 'Reminder user',
  createdAt: '2039-01-01T00:00:00.000Z',
  updatedAt: '2039-01-01T00:00:00.000Z',
};

const household: HouseholdMembership = {
  id: 'reminder-household',
  name: 'Reminder home',
  ownerId: user.id,
  role: 'owner' as HouseholdMembership['role'],
  createdAt: '2039-01-01T00:00:00.000Z',
};

function createNotificationPort() {
  let nextId = 0;
  const scheduled = new Map<
    string,
    {
      request: Parameters<
        LocalNotificationPort['scheduleNotificationAsync']
      >[0];
    }
  >();
  const cancelled: string[] = [];
  const port: LocalNotificationPort = {
    async getAllScheduledNotificationsAsync() {
      return [...scheduled.keys()].map((identifier) => ({ identifier }));
    },
    async scheduleNotificationAsync(request) {
      const identifier = `notification-${++nextId}`;
      scheduled.set(identifier, { request });
      return identifier;
    },
    async cancelScheduledNotificationAsync(identifier) {
      cancelled.push(identifier);
      scheduled.delete(identifier);
    },
  };
  return { port, scheduled, cancelled };
}

test('expiry reminder timing respects lead days and omits past reminders', () => {
  const now = new Date(2040, 3, 1, 8, 0);
  assert.deepEqual(
    getExpiryReminderDate('2040-04-05T00:00:00.000Z', 2, now),
    new Date(2040, 3, 3, 9, 0),
  );
  assert.equal(getExpiryReminderDate('2040-04-01T00:00:00.000Z', 1, now), null);
  assert.equal(getExpiryReminderDate('invalid', 1, now), null);
  assert.equal(getExpiryReminderDate('2040-02-31T00:00:00.000Z', 1, now), null);
});

test('expiry scheduler reconciles duplicate, disabled, and rescheduled batch reminders', async () => {
  const database = createTestDatabase();
  try {
    await initializeDatabase(database.adapter);
    let id = 0;
    const inventory = createInventoryRepository(
      database.adapter,
      () => `item-${++id}`,
    );
    const reminders = createReminderRepository(
      database.adapter,
      () => `setting-${++id}`,
    );
    await inventory.provisionLocalHousehold(user, household);
    await inventory.addStock({
      householdId: household.id,
      name: 'Yogurt',
      baseUnit: 'cups',
      quantity: 2,
      expiresAt: '2040-04-20',
      storageLocation: 'Fridge',
    });
    const [item] = await inventory.listInventory(household.id);
    assert.ok(item);

    const notificationPort = createNotificationPort();
    const now = new Date(2040, 3, 1, 8);
    await reconcileExpiryNotifications(
      database.adapter,
      household.id,
      notificationPort.port,
      now,
    );
    assert.equal(notificationPort.scheduled.size, 1);
    const [firstNotification] = notificationPort.scheduled.values();
    assert.equal(
      firstNotification?.request.content.body.includes('Fridge'),
      true,
    );

    await reconcileExpiryNotifications(
      database.adapter,
      household.id,
      notificationPort.port,
      now,
    );
    assert.equal(notificationPort.scheduled.size, 1);

    await reminders.saveReminderSetting(household.id, item.id, false, 1);
    await reconcileExpiryNotifications(
      database.adapter,
      household.id,
      notificationPort.port,
      now,
    );
    assert.equal(notificationPort.scheduled.size, 0);
    assert.equal(notificationPort.cancelled.length, 1);

    await reminders.saveReminderSetting(household.id, item.id, true, 5);
    await reconcileExpiryNotifications(
      database.adapter,
      household.id,
      notificationPort.port,
      now,
      false,
    );
    assert.equal(notificationPort.scheduled.size, 0);
    assert.deepEqual(await reminders.listExpirySchedules(household.id), []);
  } finally {
    database.close();
  }
});
