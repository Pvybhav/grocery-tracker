import { useCallback, useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { useColorScheme } from 'nativewind';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  listExpirySchedules,
  listReminderSettings,
  saveReminderSetting,
  type ExpirySchedule,
  type ItemReminderSetting,
} from '../../src/notifications/reminders';
import { router } from 'expo-router';
import {
  getExpiryNotificationPermission,
  requestExpiryNotificationPermission,
  synchronizeExpiryNotifications,
  synchronizeRecurringNotifications,
} from '../../src/notifications/notificationEngine';

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
}

export default function NotificationsScreen() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { user, households } = useAuth();
  const household = households[0];
  const [settings, setSettings] = useState<ItemReminderSetting[]>([]);
  const [schedules, setSchedules] = useState<ExpirySchedule[]>([]);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!user || !household) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [granted, itemSettings] = await Promise.all([
        getExpiryNotificationPermission(),
        listReminderSettings(household.id),
      ]);
      setPermissionGranted(granted);
      setSettings(itemSettings);
      await Promise.all([
        synchronizeExpiryNotifications(household.id),
        synchronizeRecurringNotifications(household.id),
      ]);
      setSchedules(await listExpirySchedules(household.id));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Unable to load reminder settings.',
      );
    } finally {
      setLoading(false);
    }
  }, [household, user]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const requestPermission = async () => {
    if (!household) return;
    setError(null);
    try {
      const granted = await requestExpiryNotificationPermission();
      setPermissionGranted(granted);
      await Promise.all([
        synchronizeExpiryNotifications(household.id),
        synchronizeRecurringNotifications(household.id),
      ]);
      setSchedules(await listExpirySchedules(household.id));
      if (!granted) {
        setError(
          'Notifications are not allowed. Enable them in your device settings to receive expiry reminders.',
        );
        return;
      }
    } catch (permissionError) {
      setError(
        permissionError instanceof Error
          ? permissionError.message
          : 'Unable to enable expiry reminders.',
      );
    }
  };

  const updateSetting = async (
    setting: ItemReminderSetting,
    enabled: boolean,
    leadTimeDays: number,
    recurringIntervalDays = setting.recurringIntervalDays,
  ) => {
    if (!household) return;
    setSavingItemId(setting.groceryItemId);
    setError(null);
    try {
      if ((enabled || recurringIntervalDays > 0) && !permissionGranted) {
        const granted = await requestExpiryNotificationPermission();
        setPermissionGranted(granted);
        if (!granted) {
          setError(
            'Allow notifications in your device settings before enabling a reminder.',
          );
          return;
        }
      }
      await saveReminderSetting(
        household.id,
        setting.groceryItemId,
        enabled,
        leadTimeDays,
        recurringIntervalDays,
      );
      await Promise.all([
        synchronizeExpiryNotifications(household.id),
        synchronizeRecurringNotifications(household.id),
      ]);
      setSettings((current) =>
        current.map((item) =>
          item.groceryItemId === setting.groceryItemId
            ? { ...item, enabled, leadTimeDays, recurringIntervalDays }
            : item,
        ),
      );
      setSchedules(await listExpirySchedules(household.id));
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Unable to update this reminder.',
      );
    } finally {
      setSavingItemId(null);
    }
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow="STAY IN THE LOOP"
        title="Reminders"
        subtitle="Get notified before groceries expire or when it is time to check your stock."
      />

      <Card className="mt-6">
        <Text className="text-base font-semibold text-slate-900 dark:text-white">
          Device notifications
        </Text>
        <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
          {permissionGranted
            ? 'Notifications are enabled on this device. Expiry and out-of-stock alerts work offline.'
            : 'Allow notifications to receive expiry and out-of-stock alerts on this device.'}
        </Text>
        {!permissionGranted ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void requestPermission()}
            className="mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4"
          >
            <Text className="font-semibold text-white">
              Enable notifications
            </Text>
          </Pressable>
        ) : null}
      </Card>

      {error ? (
        <Text
          accessibilityRole="alert"
          className="mt-4 text-sm leading-5 text-red-600"
        >
          {error}
        </Text>
      ) : null}

      <SectionHeading
        className="mt-8"
        eyebrow="YOUR PANTRY"
        title="Item reminders"
        subtitle="Set a reminder lead time for each item. Batches without an expiry date are not scheduled."
      />
      {loading ? (
        <Text className="mt-5 text-sm text-slate-500 dark:text-slate-400">
          Loading reminder settings…
        </Text>
      ) : settings.length === 0 ? (
        <Card className="mt-4">
          <Text className="text-base font-semibold text-slate-900 dark:text-white">
            No pantry items yet
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Add items and expiry dates in your pantry to configure reminders.
          </Text>
        </Card>
      ) : (
        settings.map((setting) => {
          const saving = savingItemId === setting.groceryItemId;
          return (
            <Card className="mt-4" key={setting.groceryItemId}>
              <View className="flex-row items-center justify-between gap-4">
                <View className="flex-1">
                  <Text className="text-base font-semibold text-slate-900 dark:text-white">
                    {setting.itemName}
                  </Text>
                  <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {setting.enabled ? 'Reminder on' : 'Reminder off'}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={`Expiry reminder for ${setting.itemName}`}
                  disabled={saving}
                  onValueChange={(enabled) =>
                    void updateSetting(setting, enabled, setting.leadTimeDays)
                  }
                  trackColor={{
                    false: isDark ? '#475569' : '#cbd5e1',
                    true: '#52b597',
                  }}
                  value={setting.enabled}
                  thumbColor={setting.enabled ? '#207a64' : '#f8fafc'}
                />
              </View>
              <View className="mt-4 flex-row items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
                <View className="flex-1 pr-3">
                  <Text className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    Remind me before
                  </Text>
                  <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {setting.leadTimeDays === 0
                      ? 'The day it expires'
                      : `${setting.leadTimeDays} ${
                          setting.leadTimeDays === 1 ? 'day' : 'days'
                        } before`}
                  </Text>
                </View>
                <View className="flex-row items-center gap-3">
                  <Pressable
                    accessibilityLabel={`Remind fewer days before ${setting.itemName} expires`}
                    accessibilityRole="button"
                    disabled={
                      saving || !setting.enabled || setting.leadTimeDays <= 0
                    }
                    onPress={() =>
                      void updateSetting(
                        setting,
                        true,
                        setting.leadTimeDays - 1,
                      )
                    }
                    className="h-10 w-10 items-center justify-center rounded-full border border-slate-300 dark:border-slate-700"
                  >
                    <Text className="text-lg font-semibold text-slate-800 dark:text-white">
                      −
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Remind more days before ${setting.itemName} expires`}
                    accessibilityRole="button"
                    disabled={
                      saving || !setting.enabled || setting.leadTimeDays >= 30
                    }
                    onPress={() =>
                      void updateSetting(
                        setting,
                        true,
                        setting.leadTimeDays + 1,
                      )
                    }
                    className="h-10 w-10 items-center justify-center rounded-full border border-slate-300 dark:border-slate-700"
                  >
                    <Text className="text-lg font-semibold text-slate-800 dark:text-white">
                      +
                    </Text>
                  </Pressable>
                </View>
              </View>
              <View className="mt-4 flex-row items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
                <View className="flex-1 pr-3">
                  <Text className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    Recurring restock reminder
                  </Text>
                  <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {setting.recurringIntervalDays === 0
                      ? 'Off'
                      : `Every ${setting.recurringIntervalDays} ${
                          setting.recurringIntervalDays === 1 ? 'day' : 'days'
                        }`}
                  </Text>
                </View>
                <View className="flex-row items-center gap-3">
                  <Pressable
                    accessibilityLabel={`Remind less often about ${setting.itemName}`}
                    accessibilityRole="button"
                    disabled={saving || setting.recurringIntervalDays <= 0}
                    onPress={() =>
                      void updateSetting(
                        setting,
                        setting.enabled,
                        setting.leadTimeDays,
                        Math.max(0, setting.recurringIntervalDays - 1),
                      )
                    }
                    className="h-10 w-10 items-center justify-center rounded-full border border-slate-300 dark:border-slate-700"
                  >
                    <Text className="text-lg font-semibold text-slate-800 dark:text-white">
                      −
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Remind more often about ${setting.itemName}`}
                    accessibilityRole="button"
                    disabled={saving || setting.recurringIntervalDays >= 365}
                    onPress={() =>
                      void updateSetting(
                        setting,
                        setting.enabled,
                        setting.leadTimeDays,
                        Math.max(1, setting.recurringIntervalDays + 1),
                      )
                    }
                    className="h-10 w-10 items-center justify-center rounded-full border border-slate-300 dark:border-slate-700"
                  >
                    <Text className="text-lg font-semibold text-slate-800 dark:text-white">
                      +
                    </Text>
                  </Pressable>
                </View>
              </View>
            </Card>
          );
        })
      )}

      <SectionHeading
        className="mt-8"
        eyebrow="SCHEDULED ON THIS DEVICE"
        title="Upcoming reminders"
      />
      {schedules.length === 0 ? (
        <Text className="mt-4 text-sm leading-5 text-slate-500 dark:text-slate-400">
          {permissionGranted
            ? 'No future expiry reminders are scheduled. Add an expiry date or enable a reminder above.'
            : 'Enable device notifications to schedule expiry reminders.'}
        </Text>
      ) : (
        <Card className="mt-4">
          {schedules.map((schedule, index) => (
            <View
              className={`py-3 ${
                index > 0
                  ? 'border-t border-slate-100 dark:border-slate-800'
                  : ''
              }`}
              key={schedule.batchId}
            >
              <Text className="font-medium text-slate-900 dark:text-white">
                {schedule.itemName}
              </Text>
              <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Reminder {formatDate(schedule.scheduledFor)} · expires{' '}
                {new Date(schedule.expiresAt).toLocaleDateString()}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: '/pantry-items',
                    params: { search: schedule.itemName },
                  })
                }
                className="mt-2 self-start rounded-lg border border-brand-600 px-3 py-1.5"
              >
                <Text className="text-xs font-semibold text-brand-700 dark:text-brand-200">
                  View pantry item
                </Text>
              </Pressable>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
