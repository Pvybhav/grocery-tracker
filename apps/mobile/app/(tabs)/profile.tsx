import { useCallback, useState, type ComponentProps } from 'react';
import { Alert, Pressable, Share, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  countPendingOutbox,
  listUnresolvedSyncConflicts,
  type LocalSyncConflict,
} from '../../src/database/sync';
import { resolveSyncConflict, syncHousehold } from '../../src/sync/syncEngine';
import {
  useThemePreference,
  type ThemePreference,
} from '../../src/theme/ThemePreferenceProvider';

const themeOptions: {
  label: string;
  value: ThemePreference;
  icon: ComponentProps<typeof Ionicons>['name'];
}[] = [
  { label: 'System', value: 'system', icon: 'phone-portrait-outline' },
  { label: 'Light', value: 'light', icon: 'sunny-outline' },
  { label: 'Dark', value: 'dark', icon: 'moon-outline' },
];

export default function ProfileScreen() {
  const router = useRouter();
  const { mode, loadError: themeLoadError, setMode } = useThemePreference();
  const {
    user,
    token,
    households,
    isOfflineMode,
    error,
    clearError,
    createInvitation,
    signOut,
  } = useAuth();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [invitation, setInvitation] = useState<string | null>(null);
  const [syncConflicts, setSyncConflicts] = useState<LocalSyncConflict[]>([]);
  const [pendingChanges, setPendingChanges] = useState(0);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);
  const household = households[0];

  const refreshSyncState = useCallback(async () => {
    if (!household) return;
    const [conflicts, changeCount] = await Promise.all([
      listUnresolvedSyncConflicts(household.id),
      countPendingOutbox(household.id),
    ]);
    setSyncConflicts(conflicts);
    setPendingChanges(changeCount);
  }, [household]);

  useFocusEffect(
    useCallback(() => {
      void refreshSyncState().catch((loadError: unknown) => {
        setSyncError(
          loadError instanceof Error
            ? loadError.message
            : 'Unable to load sync status.',
        );
      });
    }, [refreshSyncState]),
  );

  const syncNow = async () => {
    if (!household || !token) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      await syncHousehold(household.id, token);
      await refreshSyncState();
    } catch (syncFailure) {
      setSyncError(
        syncFailure instanceof Error
          ? syncFailure.message
          : 'Unable to synchronize this household.',
      );
    } finally {
      setSyncBusy(false);
    }
  };

  const chooseConflictVersion = async (
    conflict: LocalSyncConflict,
    resolution: 'local' | 'remote',
  ) => {
    if (!household || !token) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      await resolveSyncConflict(household.id, token, conflict, resolution);
      await syncHousehold(household.id, token);
      await refreshSyncState();
    } catch (resolveError) {
      setSyncError(
        resolveError instanceof Error
          ? resolveError.message
          : 'Unable to resolve this sync conflict.',
      );
    } finally {
      setSyncBusy(false);
    }
  };

  const describeConflictValue = (payload: Record<string, unknown>): string => {
    const value = payload.name ?? payload.title;
    return typeof value === 'string' ? value : 'Saved version';
  };

  const inviteMember = async () => {
    if (!household) return;
    setBusy(true);
    setInvitation(null);
    clearError();
    try {
      const result = await createInvitation(household.id, email);
      setInvitation(result.token);
      setEmail('');
      await Share.share({
        message: `Join ${household.name} on Grocery Tracker. Sign in with ${result.email} and enter this invitation code: ${result.token}`,
      });
    } catch {
      // The auth provider exposes server errors in the screen.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow={isOfflineMode ? 'LOCAL ONLY' : 'YOUR ACCOUNT'}
        title="Profile"
        subtitle={
          isOfflineMode
            ? 'Your pantry is stored on this device and does not require Render.'
            : 'Manage your account and household members.'
        }
      />
      <Card className="mt-6 border-brand-800 bg-brand-800 dark:border-brand-900 dark:bg-brand-900">
        <View className="flex-row items-center gap-4">
          <View className="h-16 w-16 items-center justify-center rounded-2xl bg-white/15">
            <Ionicons name="person" size={30} color="#ffffff" />
          </View>
          <View className="flex-1">
            <Text className="text-xl font-bold text-white">
              {user?.displayName}
            </Text>
            <Text className="mt-1 text-sm text-white/75">
              {isOfflineMode ? 'Local pantry on this device' : user?.email}
            </Text>
          </View>
        </View>
        <View className="mt-5 flex-row items-center justify-between border-t border-white/15 pt-4">
          <View className="flex-row items-center gap-2">
            <Ionicons
              name={isOfflineMode ? 'phone-portrait-outline' : 'cloud-done-outline'}
              size={16}
              color="#c8f0df"
            />
            <Text className="text-sm font-medium text-white/90">
              {isOfflineMode ? 'Device-only data' : household?.name ?? 'Account'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isOfflineMode ? 'Exit local pantry' : 'Sign out'}
            onPress={() => {
              void (async () => {
                try {
                  await signOut();
                } catch {
                  Alert.alert(
                    'Signed out on this device',
                    'The server could not revoke this session. It may remain active until it expires.',
                  );
                } finally {
                  router.replace('/(auth)');
                }
              })();
            }}
            className="flex-row items-center gap-2 rounded-xl bg-white/15 px-3 py-2"
          >
            <Ionicons name="log-out-outline" size={17} color="#ffffff" />
            <Text className="text-sm font-semibold text-white">
              {isOfflineMode ? 'Exit' : 'Sign out'}
            </Text>
          </Pressable>
        </View>
      </Card>

      <Card className="mt-4">
        <View className="flex-row items-center gap-3">
          <View className="h-10 w-10 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-900/50">
            <Ionicons name="color-palette-outline" size={21} color="#207a64" />
          </View>
          <View className="flex-1">
            <Text className="text-base font-semibold text-slate-900 dark:text-white">
              Appearance
            </Text>
            <Text className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Choose how Grocery Tracker looks
            </Text>
          </View>
        </View>
        <View className="mt-4 flex-row gap-2">
          {themeOptions.map((option) => {
            const selected = mode === option.value;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                key={option.value}
                onPress={() => {
                  setThemeError(null);
                  void setMode(option.value).catch((error: unknown) => {
                    setThemeError(
                      error instanceof Error
                        ? error.message
                        : 'Unable to save the appearance preference.',
                    );
                  });
                }}
                className={`flex-1 items-center gap-2 rounded-2xl border px-2 py-3 ${
                  selected
                    ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/40'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <Ionicons
                  name={option.icon}
                  size={19}
                  color={selected ? '#207a64' : '#7b8790'}
                />
                <Text
                  className={`text-xs font-semibold ${
                    selected
                      ? 'text-brand-700 dark:text-brand-100'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {themeLoadError || themeError ? (
          <Text accessibilityRole="alert" className="mt-3 text-sm text-red-600">
            {themeError ?? themeLoadError}
          </Text>
        ) : null}
      </Card>

      {household && !isOfflineMode && pendingChanges > 0 ? (
        <Card className="mt-4">
          <View className="flex-row items-center gap-3">
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-900/50">
              <Ionicons name="cloud-upload-outline" size={22} color="#207a64" />
            </View>
            <View className="flex-1">
              <Text className="text-lg font-semibold text-slate-900 dark:text-white">
                Changes ready to sync
              </Text>
              <Text className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {pendingChanges} unsynced local{' '}
                {pendingChanges === 1 ? 'change' : 'changes'}
              </Text>
            </View>
          </View>
          <Text className="mt-3 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Changes sync automatically when this device is online.
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={syncBusy || !token}
            onPress={() => void syncNow()}
            className={`mt-4 flex-row items-center justify-center gap-2 rounded-2xl bg-brand-600 px-5 py-4 ${
              syncBusy ? 'opacity-50' : ''
            }`}
          >
            <Ionicons name="sync-outline" size={18} color="#ffffff" />
            <Text className="font-semibold text-white">
              {syncBusy ? 'Synchronizing…' : 'Sync now'}
            </Text>
          </Pressable>
        </Card>
      ) : null}
      {syncError ? (
        <Text accessibilityRole="alert" className="mt-3 text-sm text-red-600">
          {syncError}
        </Text>
      ) : null}
      {household && !isOfflineMode && syncConflicts.length > 0 ? (
        <Card className="mt-4">
          <Text className="text-lg font-semibold text-slate-900 dark:text-white">
            Review device conflicts
          </Text>
          {syncConflicts.map((conflict) => (
            <View
              key={conflict.id}
              className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800"
            >
              <Text className="font-semibold text-slate-900 dark:text-white">
                Changes to {describeConflictValue(conflict.localPayload)}
              </Text>
              <Text className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                This device: {describeConflictValue(conflict.localPayload)}
              </Text>
              <Text className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                Synced version: {describeConflictValue(conflict.remotePayload)}
              </Text>
              <View className="mt-3 flex-row gap-2">
                <Pressable
                  accessibilityRole="button"
                  disabled={syncBusy}
                  onPress={() => void chooseConflictVersion(conflict, 'local')}
                  className="flex-1 items-center rounded-xl border border-brand-600 px-3 py-3"
                >
                  <Text className="text-center text-sm font-semibold text-brand-700 dark:text-brand-200">
                    Keep this device
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={syncBusy}
                  onPress={() => void chooseConflictVersion(conflict, 'remote')}
                  className="flex-1 items-center rounded-xl border border-slate-300 px-3 py-3 dark:border-slate-700"
                >
                  <Text className="text-center text-sm font-semibold text-slate-800 dark:text-white">
                    Use synced version
                  </Text>
                </Pressable>
              </View>
            </View>
          ))}
        </Card>
      ) : null}

      {household && !isOfflineMode ? (
        <Card className="mt-4">
          <Text className="text-lg font-semibold text-slate-900 dark:text-white">
            Invite to {household.name}
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Create a private invitation code for someone to join this household.
            Codes expire after 7 days.
          </Text>
          <View className="mt-4">
            <TextInput
              accessibilityLabel="Member email"
              autoCapitalize="none"
              autoComplete="email"
              className="rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="member@example.com"
              placeholderTextColor="#849084"
              value={email}
            />
          </View>
          {error ? (
            <Text
              accessibilityRole="alert"
              className="mt-3 text-sm text-red-600"
            >
              {error}
            </Text>
          ) : null}
          {invitation ? (
            <Text
              selectable
              className="mt-3 text-sm font-medium text-brand-700 dark:text-brand-200"
            >
              Invitation code: {invitation}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={busy || !email.trim()}
            onPress={() => void inviteMember()}
            className={`mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
              busy || !email.trim() ? 'opacity-50' : ''
            }`}
          >
            <Text className="font-semibold text-white">
              {busy ? 'Creating invitation…' : 'Create and share invitation'}
            </Text>
          </Pressable>
        </Card>
      ) : null}
    </Screen>
  );
}
