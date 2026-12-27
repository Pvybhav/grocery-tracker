import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  consumeStock,
  InventoryError,
  listInventory,
  listStockTransactions,
  type InventoryItem,
  type StockTransaction,
  undoStockTransaction,
} from '../../src/database/inventory';
import {
  notifyStockDepleted,
  synchronizeExpiryNotifications,
} from '../../src/notifications/notificationEngine';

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
  const [notice, setNotice] = useState<string | null>(null);
  const [consumeAmounts, setConsumeAmounts] = useState<Record<string, string>>(
    {},
  );
  const [inventoryDisplayMode, setInventoryDisplayMode] = useState<
    'compact' | 'normal'
  >('compact');
  const [expandedCompactItems, setExpandedCompactItems] = useState<
    Record<string, boolean>
  >({});

  const reload = useCallback(async () => {
    if (!household) return;
    const [currentItems, currentActivity] = await Promise.all([
      listInventory(household.id),
      listStockTransactions(household.id),
    ]);
    setItems(currentItems);
    setActivity(currentActivity);
  }, [household]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      async function refresh() {
        if (!user || !household) {
          setLoading(false);
          return;
        }
        setError(null);
        try {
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
      void refresh();
      return () => {
        active = false;
      };
    }, [household, user]),
  );

  const runInventoryAction = async (action: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    setNotice(null);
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

  return (
    <Screen>
      <SectionHeading
        eyebrow={household?.name.toUpperCase() ?? 'YOUR KITCHEN'}
        title="Pantry"
        subtitle="Track stock by batch. Low-stock items are added to Shopping automatically."
      />

      <Card className="mt-6">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          Saved pantry items
        </Text>
        <Text className="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-300">
          Search your saved items to restock, edit details, or remove an item.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/pantry-items')}
          className="mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4"
        >
          <Text className="font-semibold text-white">
            Manage items and stock up
          </Text>
        </Pressable>
      </Card>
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

      <SectionHeading
        className="mt-8"
        eyebrow="CURRENT STOCK"
        title="Inventory"
      />
      <View className="mt-4 flex-row items-center justify-between">
        <Text className="text-sm font-medium text-slate-600 dark:text-slate-300">
          Item display
        </Text>
        <View className="flex-row rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          {(['compact', 'normal'] as const).map((mode) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: inventoryDisplayMode === mode }}
              key={mode}
              onPress={() => {
                setInventoryDisplayMode(mode);
                if (mode === 'compact') setExpandedCompactItems({});
              }}
              className={`rounded-lg px-3 py-1.5 ${
                inventoryDisplayMode === mode
                  ? 'bg-white shadow-sm dark:bg-slate-700'
                  : ''
              }`}
            >
              <Text
                className={`text-xs font-semibold capitalize ${
                  inventoryDisplayMode === mode
                    ? 'text-brand-700 dark:text-brand-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {mode}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      {loading ? (
        <ActivityIndicator className="mt-6" color="#207a64" />
      ) : items.length === 0 ? (
        <Card className="mt-4">
          <Text className="text-base font-semibold text-slate-900 dark:text-white">
            Your pantry is empty
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Save a pantry item first, then restock it here whenever needed.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/pantry-items')}
            className="mt-4 self-start rounded-xl bg-brand-600 px-4 py-2.5"
          >
            <Text className="font-semibold text-white">Add pantry items</Text>
          </Pressable>
        </Card>
      ) : (
        items.map((item) => (
          <Card
            className={
              inventoryDisplayMode === 'compact' ? 'mt-2 !p-3' : 'mt-4'
            }
            key={item.id}
          >
            {inventoryDisplayMode === 'normal' ? (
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
                <View className="rounded-xl bg-brand-50 px-3 py-2 dark:bg-brand-900/50">
                  <Text className="text-right text-base font-bold tabular-nums text-brand-700 dark:text-brand-100">
                    {formatQuantity(item.totalQuantity)} {item.baseUnit}
                  </Text>
                </View>
              </View>
            ) : (
              <View className="flex-row items-center gap-3">
                <View className="flex-1 flex-row items-center gap-2">
                  <Text
                    numberOfLines={1}
                    className="flex-1 text-sm font-semibold text-slate-900 dark:text-white"
                  >
                    {item.name}
                  </Text>
                  {item.lowStockThreshold > 0 &&
                  item.totalQuantity <= item.lowStockThreshold ? (
                    <Text className="text-xs font-medium text-amber-700 dark:text-amber-300">
                      Low
                    </Text>
                  ) : null}
                </View>
                <Text className="text-sm font-bold tabular-nums text-brand-700 dark:text-brand-100">
                  {formatQuantity(item.totalQuantity)} {item.baseUnit}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    expanded: expandedCompactItems[item.id] === true,
                  }}
                  onPress={() =>
                    setExpandedCompactItems((current) => ({
                      ...current,
                      [item.id]: !current[item.id],
                    }))
                  }
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700"
                >
                  <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {expandedCompactItems[item.id] ? 'Hide' : 'Details'}
                  </Text>
                </Pressable>
              </View>
            )}
            {inventoryDisplayMode === 'normal' ||
            expandedCompactItems[item.id] ? (
              <>
                {inventoryDisplayMode === 'compact' &&
                (item.category || item.lowStockThreshold > 0) ? (
                  <Text className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    {item.category ? `${item.category} · ` : ''}
                    {item.lowStockThreshold > 0
                      ? `Alert at ${formatQuantity(item.lowStockThreshold)} ${item.baseUnit}`
                      : ''}
                  </Text>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    router.push({
                      pathname: '/pantry-items',
                      params: { search: item.name },
                    })
                  }
                  className="mt-4 self-start rounded-xl border border-brand-600 px-4 py-2"
                >
                  <Text className="text-sm font-semibold text-brand-700 dark:text-brand-200">
                    Restock or edit
                  </Text>
                </Pressable>
                {item.batches.map((batch) => (
                  <View
                    className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800"
                    key={batch.id}
                  >
                    <View className="flex-row items-center justify-between gap-3">
                      <View className="flex-1">
                        <Text className="text-sm font-medium text-slate-800 dark:text-slate-100">
                          Batch: {formatQuantity(batch.quantity)}{' '}
                          {item.baseUnit}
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
                                  const result = await consumeStock(
                                    household.id,
                                    batch.id,
                                    Number(consumeAmounts[batch.id] ?? '1'),
                                  );
                                  const restockMessage =
                                    result.restockQuantityAdded > 0
                                      ? `Added ${formatQuantity(result.restockQuantityAdded)} ${result.baseUnit} of ${result.itemName} to your shopping list.`
                                      : null;
                                  if (result.depleted) {
                                    try {
                                      const notificationScheduled =
                                        await notifyStockDepleted(
                                          household.id,
                                          result.itemId,
                                          result.itemName,
                                          result.restockQuantityAdded,
                                          result.baseUnit,
                                        );
                                      setNotice(
                                        notificationScheduled
                                          ? `${restockMessage ?? `${result.itemName} is out of stock.`} A reminder was sent.`
                                          : `${restockMessage ?? `${result.itemName} is out of stock.`} Enable notifications in Updates to receive an alert.`,
                                      );
                                    } catch (notificationError) {
                                      console.error(
                                        'Unable to send out-of-stock reminder',
                                        notificationError,
                                      );
                                      setNotice(
                                        `${restockMessage ?? `${result.itemName} is out of stock.`} The reminder could not be sent; check notification settings in Updates.`,
                                      );
                                    }
                                  } else if (restockMessage) {
                                    setNotice(restockMessage);
                                  }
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
              </>
            ) : null}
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
              className={`flex-row items-center gap-3 py-3 ${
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
                  {transaction.changeAmount < 0 ? 'Used' : 'Restocked'} ·{' '}
                  {formatDate(transaction.createdAt)}
                </Text>
              </View>
              <View
                className={`rounded-lg px-2.5 py-1.5 ${
                  transaction.changeAmount < 0
                    ? 'bg-slate-100 dark:bg-slate-800'
                    : 'bg-brand-50 dark:bg-brand-900/50'
                }`}
              >
                <Text
                  className={`font-semibold tabular-nums ${
                    transaction.changeAmount < 0
                      ? 'text-slate-700 dark:text-slate-200'
                      : 'text-brand-700 dark:text-brand-100'
                  }`}
                >
                  {formatQuantity(transaction.changeAmount)}{' '}
                  {transaction.baseUnit}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Undo ${transaction.changeAmount < 0 ? 'use of' : 'restock of'} ${transaction.itemName}`}
                disabled={saving}
                onPress={() => {
                  if (!household) return;
                  const wasRestock = transaction.changeAmount > 0;
                  Alert.alert(
                    'Undo this stock change?',
                    wasRestock
                      ? 'This restock can only be undone if enough of that batch is still in stock.'
                      : 'This restores the stock. Any Shopping restock suggestion created from this use will remain.',
                    [
                      { text: 'Keep', style: 'cancel' },
                      {
                        text: 'Undo',
                        style: 'destructive',
                        onPress: () => {
                          void runInventoryAction(async () => {
                            const result = await undoStockTransaction(
                              household.id,
                              transaction.id,
                            );
                            try {
                              await synchronizeExpiryNotifications(
                                household.id,
                              );
                            } catch (notificationError) {
                              console.error(
                                'Unable to refresh expiry reminders after undo',
                                notificationError,
                              );
                              setNotice(
                                'Stock was undone, but expiry reminders could not be refreshed.',
                              );
                              return;
                            }
                            setNotice(
                              `Undid ${wasRestock ? 'restock of' : 'use of'} ${formatQuantity(Math.abs(result.changeAmount))} ${result.baseUnit} ${result.itemName}.`,
                            );
                          });
                        },
                      },
                    ],
                  );
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 dark:border-slate-700"
              >
                <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Undo
                </Text>
              </Pressable>
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
