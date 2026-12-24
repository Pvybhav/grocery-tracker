import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, Share, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  listUnresolvedSyncConflicts,
  type LocalSyncConflict,
} from '../../src/database/sync';
import { resolveSyncConflict, syncHousehold } from '../../src/sync/syncEngine';

export default function ProfileScreen() {
  const router = useRouter();
  const {
    user,
    token,
    households,
    error,
    clearError,
    createInvitation,
    signOut,
  } = useAuth();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [invitation, setInvitation] = useState<string | null>(null);
  const [syncConflicts, setSyncConflicts] = useState<LocalSyncConflict[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const household = households[0];

  const refreshSyncConflicts = useCallback(async () => {
    if (!household) return;
    setSyncConflicts(await listUnresolvedSyncConflicts(household.id));
  }, [household]);

  useEffect(() => {
    void refreshSyncConflicts().catch((loadError: unknown) => {
      setSyncError(
        loadError instanceof Error
          ? loadError.message
          : 'Unable to load sync conflicts.',
      );
    });
  }, [refreshSyncConflicts]);

  const syncNow = async () => {
    if (!household || !token) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      await syncHousehold(household.id, token);
      await refreshSyncConflicts();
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
      await refreshSyncConflicts();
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
        eyebrow="YOUR ACCOUNT"
        title="Profile"
        subtitle="Manage your account and household members."
      />
      <Card className="mt-6">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          {user?.displayName}
        </Text>
        <Text className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {user?.email}
        </Text>
        <Pressable
          accessibilityRole="button"
          className="mt-5 self-start rounded-xl border border-slate-300 px-4 py-3 dark:border-slate-700"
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
        >
          <Text className="font-semibold text-slate-800 dark:text-white">
            Sign out
          </Text>
        </Pressable>
      </Card>

      {household ? (
        <Card className="mt-4">
          <Text className="text-lg font-semibold text-slate-900 dark:text-white">
            Sync and device conflicts
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Pantry changes sync automatically when this device is online.
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={syncBusy || !token}
            onPress={() => void syncNow()}
            className={`mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
              syncBusy ? 'opacity-50' : ''
            }`}
          >
            <Text className="font-semibold text-white">
              {syncBusy ? 'Synchronizing…' : 'Sync now'}
            </Text>
          </Pressable>
          {syncError ? (
            <Text
              accessibilityRole="alert"
              className="mt-3 text-sm text-red-600"
            >
              {syncError}
            </Text>
          ) : null}
          {syncConflicts.map((conflict) => (
            <View
              key={conflict.id}
              className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800"
            >
              <Text className="font-semibold text-slate-900 dark:text-white">
                Review changes to {describeConflictValue(conflict.localPayload)}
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

      {household ? (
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
