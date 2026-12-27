import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../src/auth/AuthProvider';
import { Card } from '../src/components/Card';
import { DatePickerField } from '../src/components/DatePickerField';
import { DropdownField, UNIT_OPTIONS } from '../src/components/DropdownField';
import { Screen } from '../src/components/Screen';
import { SectionHeading } from '../src/components/SectionHeading';
import {
  addStock,
  createInventoryItem,
  deleteInventoryItem,
  InventoryError,
  listInventory,
  type InventoryItem,
  updateInventoryItem,
} from '../src/database/inventory';
import { synchronizeExpiryNotifications } from '../src/notifications/notificationEngine';

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
}: {
  label: string;
  value: string;
  onChangeText(value: string): void;
  placeholder: string;
  keyboardType?: 'default' | 'decimal-pad';
}) {
  return (
    <View className="mt-4">
      <Text className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        className="rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        keyboardType={keyboardType}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#849084"
        value={value}
      />
    </View>
  );
}

function formatQuantity(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : String(Number(value.toFixed(3)));
}

function formatAmount(value: number): string {
  return Number(value.toFixed(2)).toLocaleString();
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export default function PantryItemsScreen() {
  const { user, households } = useAuth();
  const household = households[0];
  const params = useLocalSearchParams<{ search?: string }>();
  const routeSearch = Array.isArray(params.search)
    ? (params.search[0] ?? '')
    : (params.search ?? '');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState(routeSearch);
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [baseUnit, setBaseUnit] = useState('pcs');
  const [threshold, setThreshold] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editUnit, setEditUnit] = useState('pcs');
  const [editThreshold, setEditThreshold] = useState('0');
  const [restockingItemId, setRestockingItemId] = useState<string | null>(null);
  const [restockQuantity, setRestockQuantity] = useState('1');
  const [restockUnitPrice, setRestockUnitPrice] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const hasValidRestockPrice =
    !restockUnitPrice.trim() ||
    (Number.isFinite(Number(restockUnitPrice)) &&
      Number(restockUnitPrice) >= 0);

  const reload = useCallback(async () => {
    if (!household) return;
    setItems(await listInventory(household.id));
  }, [household]);

  useEffect(() => {
    let active = true;
    async function prepare() {
      if (!user || !household) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const currentItems = await listInventory(household.id);
        if (active) setItems(currentItems);
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load saved pantry items.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void prepare();
    return () => {
      active = false;
    };
  }, [household, user]);

  useEffect(() => {
    if (routeSearch) setSearch(routeSearch);
  }, [routeSearch]);

  const itemGroups = useMemo(() => {
    const query = normalizeSearchText(search.trim());
    const matchingItems = query
      ? items.filter(
          (item) =>
            normalizeSearchText(item.name).includes(query) ||
            normalizeSearchText(item.category ?? '').includes(query),
        )
      : items;
    return [
      {
        title: 'In stock',
        items: matchingItems.filter(
          (item) =>
            item.totalQuantity > 0 &&
            (item.lowStockThreshold <= 0 ||
              item.totalQuantity > item.lowStockThreshold),
        ),
      },
      {
        title: 'Low stock',
        items: matchingItems.filter(
          (item) =>
            item.totalQuantity > 0 &&
            item.lowStockThreshold > 0 &&
            item.totalQuantity <= item.lowStockThreshold,
        ),
      },
      {
        title: 'Out of stock',
        items: matchingItems.filter((item) => item.totalQuantity <= 0),
      },
    ].filter((group) => group.items.length > 0);
  }, [items, search]);

  const runAction = async (
    action: () => Promise<void | string>,
    successMessage?: string,
  ) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const actionNotice = await action();
      await reload();
      if (typeof actionNotice === 'string') setNotice(actionNotice);
      else if (successMessage) setNotice(successMessage);
    } catch (actionError) {
      setError(
        actionError instanceof InventoryError || actionError instanceof Error
          ? actionError.message
          : 'Unable to update pantry items.',
      );
    } finally {
      setSaving(false);
    }
  };

  const saveNewItem = () => {
    if (!household) return;
    void runAction(async () => {
      await createInventoryItem({
        householdId: household.id,
        name,
        category,
        baseUnit,
        ...(threshold.trim() ? { lowStockThreshold: Number(threshold) } : {}),
      });
      setName('');
      setCategory('');
      setBaseUnit('pcs');
      setThreshold('');
      setShowAddForm(false);
    }, 'Saved item. You can now restock it any time.');
  };

  const toggleAddForm = () => {
    if (showAddForm) {
      setShowAddForm(false);
      return;
    }

    const searchTerm = search.trim();
    if (searchTerm && !loading && itemGroups.length === 0) {
      setName(searchTerm);
    }
    setShowAddForm(true);
  };

  const beginEditing = (item: InventoryItem) => {
    setEditingItemId(item.id);
    setEditName(item.name);
    setEditCategory(item.category ?? '');
    setEditUnit(item.baseUnit);
    setEditThreshold(String(item.lowStockThreshold));
    setRestockingItemId(null);
    setError(null);
    setNotice(null);
  };

  const saveEdit = (item: InventoryItem) => {
    if (!household) return;
    void runAction(async () => {
      await updateInventoryItem(household.id, item.id, {
        name: editName,
        category: editCategory,
        baseUnit: editUnit,
        lowStockThreshold: Number(editThreshold),
      });
      setEditingItemId(null);
    }, 'Pantry item updated.');
  };

  const beginRestocking = (item: InventoryItem) => {
    setRestockingItemId(item.id);
    setRestockQuantity('1');
    setRestockUnitPrice(
      item.currentUnitPrice === null ? '' : String(item.currentUnitPrice),
    );
    setExpiresAt('');
    setStorageLocation('');
    setEditingItemId(null);
    setError(null);
    setNotice(null);
  };

  const saveRestock = (item: InventoryItem) => {
    if (!household) return;
    void runAction(async () => {
      await addStock({
        householdId: household.id,
        name: item.name,
        category: item.category ?? '',
        baseUnit: item.baseUnit,
        lowStockThreshold: item.lowStockThreshold,
        quantity: Number(restockQuantity),
        ...(restockUnitPrice.trim()
          ? { unitPrice: Number(restockUnitPrice) }
          : {}),
        expiresAt,
        storageLocation,
      });
      let reminderWarning: string | undefined;
      try {
        await synchronizeExpiryNotifications(household.id);
      } catch (reminderError) {
        console.error(
          'Unable to refresh expiry reminders after restocking',
          reminderError,
        );
        reminderWarning =
          'Stock was added, but expiry reminders could not be refreshed.';
      }
      setRestockingItemId(null);
      return reminderWarning;
    }, `${item.name} restocked.`);
  };

  const confirmDelete = (item: InventoryItem) => {
    if (!household) return;
    Alert.alert(
      `Delete ${item.name}?`,
      'This removes its pantry stock and activity. Shopping list entries keep their name but are unlinked.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void runAction(async () => {
              await deleteInventoryItem(household.id, item.id);
              let reminderWarning: string | undefined;
              try {
                await synchronizeExpiryNotifications(household.id);
              } catch (reminderError) {
                console.error(
                  'Unable to refresh expiry reminders after deletion',
                  reminderError,
                );
                reminderWarning =
                  'The item was deleted, but expiry reminders could not be refreshed.';
              }
              if (editingItemId === item.id) setEditingItemId(null);
              if (restockingItemId === item.id) setRestockingItemId(null);
              return reminderWarning;
            }, `${item.name} deleted.`);
          },
        },
      ],
    );
  };

  if (!user || !household) return <Redirect href="/(auth)" />;

  return (
    <Screen>
      <Pressable
        accessibilityRole="button"
        className="mb-5 self-start rounded-xl border border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900"
        onPress={() => router.back()}
      >
        <Text className="font-semibold text-brand-700 dark:text-brand-200">
          Back to pantry
        </Text>
      </Pressable>
      <SectionHeading
        eyebrow={household.name.toUpperCase()}
        title="Saved pantry items"
        subtitle="Save item details once, then search and restock without entering them again."
      />

      <View className="mt-5 flex-row items-center gap-2">
        <TextInput
          accessibilityLabel="Search pantry items"
          className="min-w-0 flex-1 rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          onChangeText={setSearch}
          placeholder="Search items or categories"
          placeholderTextColor="#849084"
          returnKeyType="search"
          value={search}
        />
        {search ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear pantry search"
            onPress={() => setSearch('')}
            className="rounded-xl border border-slate-300 px-3 py-3 dark:border-slate-700"
          >
            <Text className="font-medium text-slate-700 dark:text-slate-200">
              Clear
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showAddForm }}
          onPress={toggleAddForm}
          className="rounded-xl bg-brand-600 px-4 py-3"
        >
          <Text className="font-semibold text-white">
            {showAddForm
              ? 'Cancel'
              : !loading && search.trim() && itemGroups.length === 0
                ? 'New item'
                : 'Add item'}
          </Text>
        </Pressable>
      </View>

      {showAddForm ? (
        <Card className="mt-4">
          <Text className="text-lg font-semibold text-slate-900 dark:text-white">
            Add a saved item
          </Text>
          <Text className="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Save item details once, then search for it when you need to stock
            up.
          </Text>
          <Field
            label="Item name"
            value={name}
            onChangeText={setName}
            placeholder="e.g. Rolled oats"
          />
          <Field
            label="Category (optional)"
            value={category}
            onChangeText={setCategory}
            placeholder="e.g. Grains"
          />
          <DropdownField
            label="Unit"
            value={baseUnit}
            onChange={setBaseUnit}
            options={UNIT_OPTIONS}
          />
          <Field
            label="Low-stock alert threshold (optional)"
            value={threshold}
            onChangeText={setThreshold}
            placeholder="e.g. 2"
            keyboardType="decimal-pad"
          />
          <Pressable
            accessibilityRole="button"
            disabled={saving || !name.trim()}
            onPress={saveNewItem}
            className={`mt-5 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
              saving || !name.trim() ? 'opacity-50' : ''
            }`}
          >
            <Text className="font-semibold text-white">
              {saving ? 'Saving…' : 'Save pantry item'}
            </Text>
          </Pressable>
        </Card>
      ) : null}
      {error ? (
        <Text
          accessibilityRole="alert"
          className="mt-4 text-sm leading-5 text-red-600"
        >
          {error}
        </Text>
      ) : null}
      {notice ? (
        <Text
          accessibilityLiveRegion="polite"
          className="mt-4 text-sm leading-5 text-brand-700 dark:text-brand-200"
        >
          {notice}
        </Text>
      ) : null}

      {loading ? (
        <ActivityIndicator className="mt-6" color="#207a64" />
      ) : itemGroups.length === 0 ? (
        <Card className="mt-4">
          <Text className="text-base font-semibold text-slate-900 dark:text-white">
            {search ? 'No matching items' : 'No saved items yet'}
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            {search
              ? 'Try another search, clear the filter, or add a new item.'
              : 'Use Add item to save your first pantry item.'}
          </Text>
        </Card>
      ) : (
        itemGroups.map((group) => (
          <View key={group.title}>
            <View className="mt-6 flex-row items-center justify-between">
              <Text className="text-base font-semibold text-slate-900 dark:text-white">
                {group.title}
              </Text>
              <Text className="text-sm text-slate-500 dark:text-slate-400">
                {group.items.length}
              </Text>
            </View>
            {group.items.map((item) => (
              <Card className="mt-3" key={item.id}>
                <View className="flex-row items-start justify-between gap-3">
                  <View className="flex-1">
                    <Text className="text-lg font-semibold text-slate-900 dark:text-white">
                      {item.name}
                    </Text>
                    {item.category ? (
                      <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                        {item.category}
                      </Text>
                    ) : null}
                    {item.currentUnitPrice !== null ? (
                      <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                        Current price: {formatAmount(item.currentUnitPrice)} per{' '}
                        {item.baseUnit}
                      </Text>
                    ) : null}
                  </View>
                  <View className="rounded-xl bg-brand-50 px-3 py-2 dark:bg-brand-900/50">
                    <Text className="text-right font-bold tabular-nums text-brand-700 dark:text-brand-100">
                      {formatQuantity(item.totalQuantity)} {item.baseUnit}
                    </Text>
                    <Text className="text-right text-xs text-slate-500 dark:text-slate-400">
                      in stock
                    </Text>
                  </View>
                </View>
                <View className="mt-4 flex-row flex-wrap gap-2">
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() =>
                      restockingItemId === item.id
                        ? setRestockingItemId(null)
                        : beginRestocking(item)
                    }
                    className="rounded-xl bg-brand-600 px-4 py-2.5"
                  >
                    <Text className="font-semibold text-white">
                      {restockingItemId === item.id
                        ? 'Cancel restock'
                        : 'Stock up'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() =>
                      editingItemId === item.id
                        ? setEditingItemId(null)
                        : beginEditing(item)
                    }
                    className="rounded-xl border border-slate-300 px-4 py-2.5 dark:border-slate-700"
                  >
                    <Text className="font-semibold text-slate-700 dark:text-slate-200">
                      {editingItemId === item.id ? 'Cancel edit' : 'Edit'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => confirmDelete(item)}
                    className="rounded-xl border border-red-200 px-4 py-2.5 dark:border-red-900"
                  >
                    <Text className="font-semibold text-red-700 dark:text-red-300">
                      Delete
                    </Text>
                  </Pressable>
                </View>

                {editingItemId === item.id ? (
                  <View className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
                    <Text className="font-semibold text-slate-900 dark:text-white">
                      Edit item details
                    </Text>
                    <Field
                      label="Item name"
                      value={editName}
                      onChangeText={setEditName}
                      placeholder="Item name"
                    />
                    <Field
                      label="Category (optional)"
                      value={editCategory}
                      onChangeText={setEditCategory}
                      placeholder="Category"
                    />
                    <DropdownField
                      label="Unit"
                      value={editUnit}
                      onChange={setEditUnit}
                      options={UNIT_OPTIONS}
                    />
                    <Text className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
                      Units can only change before stock or shopping activity is
                      recorded.
                    </Text>
                    <Field
                      label="Low-stock alert threshold"
                      value={editThreshold}
                      onChangeText={setEditThreshold}
                      placeholder="0"
                      keyboardType="decimal-pad"
                    />
                    <Pressable
                      accessibilityRole="button"
                      disabled={saving || !editName.trim()}
                      onPress={() => saveEdit(item)}
                      className={`mt-5 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
                        saving || !editName.trim() ? 'opacity-50' : ''
                      }`}
                    >
                      <Text className="font-semibold text-white">
                        {saving ? 'Saving…' : 'Save changes'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {restockingItemId === item.id ? (
                  <View className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
                    <Text className="font-semibold text-slate-900 dark:text-white">
                      Restock {item.name}
                    </Text>
                    <Field
                      label={`Quantity (${item.baseUnit})`}
                      value={restockQuantity}
                      onChangeText={setRestockQuantity}
                      placeholder="1"
                      keyboardType="decimal-pad"
                    />
                    <Field
                      label="Unit price (optional)"
                      value={restockUnitPrice}
                      onChangeText={setRestockUnitPrice}
                      placeholder="0.00"
                      keyboardType="decimal-pad"
                    />
                    <Text className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      Enter the new price per unit to update the saved pantry
                      price, or leave it blank to keep the current price.
                    </Text>
                    <DatePickerField
                      label="Expiration date (optional)"
                      value={expiresAt}
                      onChange={setExpiresAt}
                    />
                    <Field
                      label="Storage location (optional)"
                      value={storageLocation}
                      onChangeText={setStorageLocation}
                      placeholder="e.g. Pantry shelf"
                    />
                    <Pressable
                      accessibilityRole="button"
                      disabled={
                        saving ||
                        !restockQuantity.trim() ||
                        (!!restockUnitPrice.trim() && !hasValidRestockPrice)
                      }
                      onPress={() => saveRestock(item)}
                      className={`mt-5 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
                        saving ||
                        !restockQuantity.trim() ||
                        (!!restockUnitPrice.trim() && !hasValidRestockPrice)
                          ? 'opacity-50'
                          : ''
                      }`}
                    >
                      <Text className="font-semibold text-white">
                        {saving ? 'Saving…' : 'Add stock'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </Card>
            ))}
          </View>
        ))
      )}
    </Screen>
  );
}
