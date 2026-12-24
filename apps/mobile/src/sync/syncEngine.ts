import * as SecureStore from 'expo-secure-store';
import axios from 'axios';
import { createId } from '../database/ids';
import {
  applySyncResponse,
  getSyncCursor,
  listPendingOutbox,
  recordOutboxError,
} from '../database/sync';
import { axiosClient } from '../api/axios-client';
import type { SyncConflictResolution, SyncResponse } from '@grocery/shared';
import {
  applySyncConflictResolution,
  type LocalSyncConflict,
} from '../database/sync';

const deviceIdKey = 'grocery-tracker-device-id';
const syncQueues = new Map<string, Promise<void>>();

export async function getSyncDeviceId(): Promise<string> {
  const savedId = await SecureStore.getItemAsync(deviceIdKey);
  if (savedId) return savedId;
  const deviceId = createId();
  await SecureStore.setItemAsync(deviceIdKey, deviceId);
  return deviceId;
}

function errorMessage(error: unknown): string {
  if (axios.isAxiosError<{ error?: { message?: string } }>(error)) {
    return (
      error.response?.data.error?.message ??
      error.message ??
      'Sync request failed'
    );
  }
  return error instanceof Error ? error.message : 'Sync request failed';
}

async function synchronizeHousehold(
  householdId: string,
  accessToken: string,
): Promise<void> {
  const deviceId = await getSyncDeviceId();
  while (true) {
    const pending = await listPendingOutbox(householdId, 100);
    const cursor = await getSyncCursor(householdId);
    try {
      const response = await axiosClient.post<{ data: SyncResponse }>(
        `/households/${encodeURIComponent(householdId)}/sync`,
        {
          deviceId,
          cursor,
          limit: 100,
          changes: pending,
        },
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      await applySyncResponse(householdId, deviceId, response.data.data);
      if (!response.data.data.hasMore) return;
    } catch (error) {
      if (pending.length > 0) {
        await recordOutboxError(
          pending.map(({ mutationId }) => mutationId),
          errorMessage(error),
        );
      }
      throw error;
    }
  }
}

export async function resolveSyncConflict(
  householdId: string,
  accessToken: string,
  conflict: LocalSyncConflict,
  resolution: 'local' | 'remote',
): Promise<void> {
  const deviceId = await getSyncDeviceId();
  const response = await axiosClient.post<{
    data: SyncConflictResolution;
  }>(
    `/households/${encodeURIComponent(householdId)}/sync/conflicts/${encodeURIComponent(conflict.serverConflictId)}`,
    { deviceId, resolution },
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  await applySyncConflictResolution(
    householdId,
    conflict.id,
    response.data.data,
  );
}

export function syncHousehold(
  householdId: string,
  accessToken: string,
): Promise<void> {
  const current = syncQueues.get(householdId);
  if (current) return current;
  const operation = synchronizeHousehold(householdId, accessToken).finally(
    () => {
      syncQueues.delete(householdId);
    },
  );
  syncQueues.set(householdId, operation);
  return operation;
}
