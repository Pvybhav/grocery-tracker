import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getDatabase } from '../database/connection';
import { reconcileExpiryNotifications } from './expiryScheduler';
import { reconcileRecurringNotifications } from './recurringScheduler';

const expiryChannelId = 'pantry-reminders';
let synchronizationQueue: Promise<void> = Promise.resolve();

function enqueueSynchronization(operation: () => Promise<void>): Promise<void> {
  const current = synchronizationQueue.catch(() => undefined).then(operation);
  synchronizationQueue = current;
  return current;
}

export async function initializeNotificationEngine(): Promise<void> {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: async ({ request }) => {
      const isStockDepleted = request.content.data?.type === 'stock-depleted';
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: isStockDepleted,
        shouldSetBadge: false,
      };
    },
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(expiryChannelId, {
      name: 'Pantry reminders',
      description: 'Expiry and out-of-stock reminders for pantry items',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#207a64',
      sound: 'default',
    });
  }
}

export async function getExpiryNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const permissions = await Notifications.getPermissionsAsync();
  return permissions.granted;
}

export async function requestExpiryNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  await initializeNotificationEngine();
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

export async function notifyStockDepleted(
  householdId: string,
  groceryItemId: string,
  itemName: string,
  restockQuantity: number,
  baseUnit: string,
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (!(await getExpiryNotificationPermission())) return false;
  await initializeNotificationEngine();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: `${itemName} is out of stock`,
      body:
        restockQuantity > 0
          ? `Added ${restockQuantity} ${baseUnit} to your shopping list.`
          : 'Add it to your shopping list when you are ready to restock.',
      data: { householdId, groceryItemId, type: 'stock-depleted' },
    },
    trigger: null,
  });
  return true;
}

export async function synchronizeExpiryNotifications(
  householdId: string,
): Promise<void> {
  if (Platform.OS === 'web') return;
  await enqueueSynchronization(() => synchronizeHousehold(householdId));
}

export async function synchronizeRecurringNotifications(
  householdId: string,
): Promise<void> {
  if (Platform.OS === 'web') return;
  await enqueueSynchronization(async () => {
    await initializeNotificationEngine();
    const database = await getDatabase();
    const permissionGranted = await getExpiryNotificationPermission();
    if (!permissionGranted) return;
    await reconcileRecurringNotifications(database, householdId, {
      getAllScheduledNotificationsAsync: async () =>
        (await Notifications.getAllScheduledNotificationsAsync()).map(
          ({ identifier }) => ({ identifier }),
        ),
      scheduleNotificationAsync: (request) =>
        Notifications.scheduleNotificationAsync({
          content: request.content,
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
            seconds: request.trigger.seconds,
            repeats: request.trigger.repeats,
            channelId: Platform.OS === 'android' ? expiryChannelId : undefined,
          },
        }),
      cancelScheduledNotificationAsync: (identifier) =>
        Notifications.cancelScheduledNotificationAsync(identifier),
    });
  });
}

async function synchronizeHousehold(householdId: string): Promise<void> {
  await initializeNotificationEngine();
  const database = await getDatabase();
  const permissionGranted = await getExpiryNotificationPermission();
  await reconcileExpiryNotifications(
    database,
    householdId,
    {
      getAllScheduledNotificationsAsync: async () =>
        (await Notifications.getAllScheduledNotificationsAsync()).map(
          ({ identifier }) => ({ identifier }),
        ),
      scheduleNotificationAsync: (request) =>
        Notifications.scheduleNotificationAsync({
          content: request.content,
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: request.trigger.date,
            ...(Platform.OS === 'android'
              ? { channelId: expiryChannelId }
              : {}),
          },
        }),
      cancelScheduledNotificationAsync: (identifier) =>
        Notifications.cancelScheduledNotificationAsync(identifier),
    },
    new Date(),
    permissionGranted,
  );
}

export async function cancelAllExpiryNotifications(): Promise<void> {
  if (Platform.OS === 'web') return;
  await enqueueSynchronization(async () => {
    const database = await getDatabase();
    const schedules = await database.getAllAsync<{ notification_id: string }>(
      'SELECT notification_id FROM expiry_notification_schedules',
    );
    const recurringSchedules = await database.getAllAsync<{
      notification_id: string;
    }>('SELECT notification_id FROM recurring_notification_schedules');
    const scheduledIds = new Set(
      (await Notifications.getAllScheduledNotificationsAsync()).map(
        ({ identifier }) => identifier,
      ),
    );
    for (const { notification_id: notificationId } of [
      ...schedules,
      ...recurringSchedules,
    ]) {
      if (scheduledIds.has(notificationId)) {
        await Notifications.cancelScheduledNotificationAsync(notificationId);
      }
    }
    await database.runAsync('DELETE FROM expiry_notification_schedules');
    await database.runAsync('DELETE FROM recurring_notification_schedules');
  });
}
