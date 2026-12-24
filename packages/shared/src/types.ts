import type { HouseholdRole } from './enums.js';

export interface ApiSuccess<T> {
  readonly data: T;
}

export interface ApiError {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

export interface User {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AuthSession {
  readonly accessToken: string;
  readonly user: User;
}

export interface Household {
  readonly id: string;
  readonly name: string;
  readonly ownerId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface HouseholdMembership {
  readonly id: string;
  readonly name: string;
  readonly ownerId: string;
  readonly role: HouseholdRole;
  readonly createdAt: string;
}

export interface HouseholdInvitation {
  readonly email: string;
  readonly token: string;
  readonly expiresAt: string;
}

export interface HouseholdMember {
  readonly householdId: string;
  readonly userId: string;
  readonly role: HouseholdRole;
  readonly joinedAt: string;
}

export interface PaginationRequest {
  readonly cursor?: string;
  readonly limit?: number;
}

export interface PaginatedResponse<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export type SyncEntityType =
  | 'grocery_item'
  | 'inventory_batch'
  | 'stock_transaction'
  | 'shopping_list'
  | 'shopping_list_item'
  | 'reminder_setting';

export interface SyncMutation {
  readonly mutationId: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly operation: 'upsert' | 'delete';
  readonly baseRevision: number;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface SyncRemoteChange {
  readonly cursor: string;
  readonly mutationId: string;
  readonly deviceId: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly operation: 'upsert' | 'delete';
  readonly revision: number;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly resolvedConflictId?: string;
}

export interface SyncConflict {
  readonly id: string;
  readonly mutationId: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly remoteRevision: number;
  readonly localPayload: Readonly<Record<string, unknown>>;
  readonly remotePayload: Readonly<Record<string, unknown>>;
}

export interface SyncResponse {
  readonly accepted: readonly {
    readonly mutationId: string;
    readonly revision: number;
    readonly entityType: SyncEntityType;
    readonly entityId: string;
  }[];
  readonly conflicts: readonly SyncConflict[];
  readonly changes: readonly SyncRemoteChange[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

export interface SyncConflictResolution {
  readonly resolution: 'local' | 'remote';
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly operation: 'upsert' | 'delete';
  readonly payload: Readonly<Record<string, unknown>>;
  readonly revision: number;
}
