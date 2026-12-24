import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  addStock,
  consumeStock,
  InventoryError,
  listInventory,
  listStockTransactions,
  provisionLocalHousehold,
  type InventoryItem,
  type StockTransaction,
} from '../../src/database/inventory';
import { synchronizeExpiryNotifications } from '../../src/notifications/notificationEngine';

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

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
}

function formatQuantity(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : String(Number(value.toFixed(3)));
}

export default function InventoryScreen() {
  const { user, households } = useAuth();
  const household = households[0];
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [activity, setActivity] = useState<StockTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [baseUnit, setBaseUnit] = useState('pcs');
  const [quantity, setQuantity] = useState('1');
  const [lowStockThreshold, setLowStockThreshold] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const [consumeAmounts, setConsumeAmounts] = useState<Record<string, string>>(
    {},
  );

  const reload = useCallback(async () => {
    if (!household) return;
    const [currentItems, currentActivity] = await Promise.all([
      listInventory(household.id),
      listStockTransactions(household.id),
    ]);
    setItems(currentItems);
    setActivity(currentActivity);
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
        await provisionLocalHousehold(user, household);
        const [currentItems, currentActivity] = await Promise.all([
          listInventory(household.id),
          listStockTransactions(household.id),
        ]);
        if (active) {
          setItems(currentItems);
          setActivity(currentActivity);
        }
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load pantry inventory.',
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

  const runInventoryAction = async (action: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch (actionError) {
      setError(
        actionError instanceof InventoryError || actionError instanceof Error
          ? actionError.message
          : 'Unable to update pantry stock.',
      );
    } finally {
      setSaving(false);
    }
  };

  const submitRestock = () => {
    if (!household) return;
    void runInventoryAction(async () => {
      const parsedQuantity = Number(quantity);
      await addStock({
        householdId: household.id,
        name,
        category,
        baseUnit,
        quantity: parsedQuantity,
        ...(lowStockThreshold.trim()
          ? { lowStockThreshold: Number(lowStockThreshold) }
          : {}),
        expiresAt,
        storageLocation,
      });
      await synchronizeExpiryNotifications(household.id);
      setName('');
      setCategory('');
      setQuantity('1');
      setLowStockThreshold('');
      setExpiresAt('');
      setStorageLocation('');
    });
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow={household?.name.toUpperCase() ?? 'YOUR KITCHEN'}
        title="Pantry"
        subtitle="Track what you have, which batch it belongs to, and when it expires."
      />

      <Card className="mt-6">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          Add stock
        </Text>
        <Text className="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-300">
          Each restock is recorded as a separate batch.
        </Text>
        <Field
          label="Item name"
          value={name}
          onChangeText={setName}
          placeholder="e.g. Rolled oats"
        />
        <View className="flex-row gap-3">
          <View className="flex-1">
            <Field
              label="Quantity"
              value={quantity}
              onChangeText={setQuantity}
              placeholder="1"
              keyboardType="decimal-pad"
            />
          </View>
          <View className="flex-1">
            <Field
              label="Unit"
              value={baseUnit}
              onChangeText={setBaseUnit}
              placeholder="pcs, kg, L"
            />
          </View>
        </View>
        <Field
          label="Category (optional)"
          value={category}
          onChangeText={setCategory}
          placeholder="e.g. Grains"
        />
        <Field
          label="Expiration date (optional)"
          value={expiresAt}
          onChangeText={setExpiresAt}
          placeholder="YYYY-MM-DD"
        />
        <Field
          label="Low-stock alert threshold (optional)"
          value={lowStockThreshold}
          onChangeText={setLowStockThreshold}
          placeholder="e.g. 2"
          keyboardType="decimal-pad"
        />
        <Field
          label="Storage location (optional)"
          value={storageLocation}
          onChangeText={setStorageLocation}
          placeholder="e.g. Pantry shelf"
        />
        {error ? (
          <Text
            accessibilityRole="alert"
            className="mt-4 text-sm leading-5 text-red-600"
          >
            {error}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={
            saving || !name.trim() || !baseUnit.trim() || !quantity.trim()
          }
          onPress={submitRestock}
          className={`mt-5 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
            saving || !name.trim() || !baseUnit.trim() || !quantity.trim()
              ? 'opacity-50'
              : ''
          }`}
        >
          <Text className="font-semibold text-white">
            {saving ? 'Saving…' : 'Add to pantry'}
          </Text>
        </Pressable>
      </Card>

      <SectionHeading
        className="mt-8"
        eyebrow="CURRENT STOCK"
        title="Inventory"
      />
      {loading ? (
        <ActivityIndicator className="mt-6" color="#5b8c46" />
      ) : items.length === 0 ? (
        <Card className="mt-4">
          <Text className="text-base font-semibold text-slate-900 dark:text-white">
            Your pantry is empty
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Add an item above to start tracking stock and batches.
          </Text>
        </Card>
      ) : (
        items.map((item) => (
          <Card className="mt-4" key={item.id}>
            <View className="flex-row items-start justify-between gap-4">
              <View className="flex-1">
                <Text className="text-lg font-semibold text-slate-900 dark:text-white">
                  {item.name}
                </Text>
                {item.category ? (
                  <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {item.category}
                  </Text>
                ) : null}
                {item.lowStockThreshold > 0 &&
                item.totalQuantity <= item.lowStockThreshold ? (
                  <Text className="mt-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Low stock · alert at{' '}
                    {formatQuantity(item.lowStockThreshold)} {item.baseUnit}
                  </Text>
                ) : null}
              </View>
              <Text className="text-right text-base font-bold text-brand-700 dark:text-brand-200">
                {formatQuantity(item.totalQuantity)} {item.baseUnit}
              </Text>
            </View>
            {item.batches.map((batch) => (
              <View
                className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800"
                key={batch.id}
              >
                <View className="flex-row items-center justify-between gap-3">
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-slate-800 dark:text-slate-100">
                      Batch: {formatQuantity(batch.quantity)} {item.baseUnit}
                    </Text>
                    <Text className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                      {batch.expiresAt
                        ? `Expires ${formatDate(batch.expiresAt)}`
                        : 'No expiration date'}
                      {batch.storageLocation
                        ? ` · ${batch.storageLocation}`
                        : ''}
                    </Text>
                  </View>
                  {batch.quantity > 0 ? (
                    <View className="flex-row items-center gap-2">
                      <TextInput
                        accessibilityLabel={`Quantity to use from ${item.name}`}
                        className="w-16 rounded-xl border border-slate-300 px-2 py-2 text-center text-slate-900 dark:border-slate-700 dark:text-white"
                        keyboardType="decimal-pad"
                        onChangeText={(value) =>
                          setConsumeAmounts((current) => ({
                            ...current,
                            [batch.id]: value,
                          }))
                        }
                        value={consumeAmounts[batch.id] ?? '1'}
                      />
                      <Pressable
                        accessibilityRole="button"
                        disabled={saving}
                        onPress={() => {
                          if (!household) return;
                          void runInventoryAction(() =>
                            (async () => {
                              await consumeStock(
                                household.id,
                                batch.id,
                                Number(consumeAmounts[batch.id] ?? '1'),
                              );
                              await synchronizeExpiryNotifications(
                                household.id,
                              );
                            })(),
                          );
                        }}
                        className={`rounded-xl border border-brand-600 px-3 py-2 ${
                          saving ? 'opacity-50' : ''
                        }`}
                      >
                        <Text className="text-sm font-semibold text-brand-700 dark:text-brand-200">
                          Use
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text className="text-xs font-medium text-slate-500">
                      Used up
                    </Text>
                  )}
                </View>
              </View>
            ))}
          </Card>
        ))
      )}

      <SectionHeading
        className="mt-8"
        eyebrow="STOCK TRANSACTIONS"
        title="Recent activity"
      />
      {activity.length === 0 ? (
        <Text className="mt-4 text-sm text-slate-500 dark:text-slate-400">
          Restocks and consumption will appear here.
        </Text>
      ) : (
        <Card className="mt-4">
          {activity.map((transaction, index) => (
            <View
              className={`flex-row items-center justify-between gap-3 py-3 ${
                index > 0
                  ? 'border-t border-slate-100 dark:border-slate-800'
                  : ''
              }`}
              key={transaction.id}
            >
              <View className="flex-1">
                <Text className="font-medium text-slate-900 dark:text-white">
                  {transaction.itemName}
                </Text>
                <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {transaction.reason === 'consumed' ? 'Used' : 'Restocked'} ·{' '}
                  {formatDate(transaction.createdAt)}
                </Text>
              </View>
              <Text
                className={`font-semibold ${
                  transaction.changeAmount < 0
                    ? 'text-slate-700 dark:text-slate-200'
                    : 'text-brand-700 dark:text-brand-200'
                }`}
              >
                {transaction.changeAmount > 0 ? '+' : ''}
                {formatQuantity(transaction.changeAmount)}{' '}
                {transaction.baseUnit}
              </Text>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
