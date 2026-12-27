import type { HouseholdRole } from '@grocery/shared';

export interface LocalRepository<TEntity, TId extends string = string> {
  findById(id: TId): Promise<TEntity | null>;
  create(entity: TEntity): Promise<void>;
  update(entity: TEntity): Promise<void>;
  delete(id: TId): Promise<void>;
}

export interface UserRow {
  id: string;
  email: string | null;
  display_name: string;
  created_at: string;
  updated_at: string;
}

export interface HouseholdRow {
  id: string;
  name: string;
  owner_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface HouseholdMemberRow {
  household_id: string;
  user_id: string;
  role: HouseholdRole;
  joined_at: string;
}

export interface GroceryItemRow {
  id: string;
  household_id: string;
  name: string;
  category: string | null;
  base_unit: string;
  current_unit_price: number | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryBatchRow {
  id: string;
  grocery_item_id: string;
  quantity: number;
  expires_at: string | null;
  storage_location: string | null;
  created_at: string;
}

export interface StockTransactionRow {
  id: string;
  household_id: string;
  grocery_item_id: string;
  batch_id: string | null;
  change_amount: number;
  reason: string;
  created_at: string;
}

export interface ShoppingListRow {
  id: string;
  household_id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ShoppingListItemRow {
  id: string;
  shopping_list_id: string;
  grocery_item_id: string | null;
  name: string;
  quantity: number;
  checked: number;
  created_at: string;
}

export interface ReminderSettingRow {
  id: string;
  household_id: string;
  grocery_item_id: string | null;
  enabled: number;
  lead_time_days: number;
  updated_at: string;
}

export interface NotificationRow {
  id: string;
  household_id: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

export interface OutboxRow {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload: string;
  created_at: string;
  attempts: number;
}

export interface SyncCursorRow {
  id: string;
  scope: string;
  cursor: string | null;
  updated_at: string;
}

export interface SyncConflictRow {
  id: string;
  entity_type: string;
  entity_id: string;
  local_data: string;
  remote_data: string;
  created_at: string;
  resolved_at: string | null;
}

export interface DeviceSyncStateRow {
  id: string;
  device_id: string;
  last_sync_at: string | null;
  updated_at: string;
}

export interface UserRepository extends LocalRepository<UserRow> {
  findByEmail(email: string): Promise<UserRow | null>;
}
export interface HouseholdRepository extends LocalRepository<HouseholdRow> {
  listByOwner(ownerUserId: string): Promise<readonly HouseholdRow[]>;
}
export interface HouseholdMemberRepository extends LocalRepository<HouseholdMemberRow> {
  listByUser(userId: string): Promise<readonly HouseholdMemberRow[]>;
}
export interface GroceryItemRepository extends LocalRepository<GroceryItemRow> {
  listByHousehold(householdId: string): Promise<readonly GroceryItemRow[]>;
}
export interface InventoryBatchRepository extends LocalRepository<InventoryBatchRow> {
  listByGroceryItem(
    groceryItemId: string,
  ): Promise<readonly InventoryBatchRow[]>;
}
export interface StockTransactionRepository extends LocalRepository<StockTransactionRow> {
  listByHousehold(householdId: string): Promise<readonly StockTransactionRow[]>;
}
export interface ShoppingListRepository extends LocalRepository<ShoppingListRow> {
  listByHousehold(householdId: string): Promise<readonly ShoppingListRow[]>;
}
export interface ShoppingListItemRepository extends LocalRepository<ShoppingListItemRow> {
  listByShoppingList(
    shoppingListId: string,
  ): Promise<readonly ShoppingListItemRow[]>;
}
export interface ReminderSettingsRepository extends LocalRepository<ReminderSettingRow> {
  listByHousehold(householdId: string): Promise<readonly ReminderSettingRow[]>;
}
export interface NotificationRepository extends LocalRepository<NotificationRow> {
  listByHousehold(householdId: string): Promise<readonly NotificationRow[]>;
}
export interface OutboxRepository extends LocalRepository<OutboxRow> {
  listPending(limit: number): Promise<readonly OutboxRow[]>;
}
export interface SyncCursorRepository extends LocalRepository<SyncCursorRow> {
  findByScope(scope: string): Promise<SyncCursorRow | null>;
}
export interface SyncConflictRepository extends LocalRepository<SyncConflictRow> {
  listUnresolved(): Promise<readonly SyncConflictRow[]>;
}
export interface DeviceSyncStateRepository extends LocalRepository<DeviceSyncStateRow> {
  findByDeviceId(deviceId: string): Promise<DeviceSyncStateRow | null>;
}
