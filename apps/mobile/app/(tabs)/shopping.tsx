import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { provisionLocalHousehold } from '../../src/database/inventory';
import {
  addShoppingListItem,
  archiveShoppingList,
  createShoppingList,
  listShoppingLists,
  removeShoppingListItem,
  setShoppingListItemChecked,
  ShoppingError,
  type ShoppingList,
} from '../../src/database/shopping';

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

function formatAmount(value: number): string {
  return Number(value.toFixed(2)).toLocaleString();
}

export default function ShoppingScreen() {
  const { user, households } = useAuth();
  const household = households[0];
  const [lists, setLists] = useState<ShoppingList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [newListTitle, setNewListTitle] = useState('');
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedList = useMemo(
    () => lists.find((list) => list.id === selectedListId) ?? lists[0],
    [lists, selectedListId],
  );

  const reload = useCallback(async () => {
    if (!household) return;
    const updatedLists = await listShoppingLists(household.id);
    setLists(updatedLists);
    setSelectedListId((current) =>
      updatedLists.some((list) => list.id === current)
        ? current
        : (updatedLists[0]?.id ?? null),
    );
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
        const currentLists = await listShoppingLists(household.id);
        if (active) {
          setLists(currentLists);
          setSelectedListId(currentLists[0]?.id ?? null);
        }
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load shopping lists.',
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

  const runAction = async (action: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch (actionError) {
      setError(
        actionError instanceof ShoppingError || actionError instanceof Error
          ? actionError.message
          : 'Unable to update the shopping list.',
      );
    } finally {
      setSaving(false);
    }
  };

  const addList = () => {
    if (!household) return;
    void runAction(async () => {
      const id = await createShoppingList(
        household.id,
        newListTitle || 'Grocery list',
      );
      setSelectedListId(id);
      setNewListTitle('');
    });
  };

  const addItem = () => {
    if (!selectedList) return;
    void runAction(async () => {
      await addShoppingListItem(
        selectedList.id,
        itemName,
        Number(quantity),
        unitPrice.trim() ? Number(unitPrice) : undefined,
      );
      setItemName('');
      setQuantity('1');
      setUnitPrice('');
    });
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow="PLAN AHEAD"
        title="Shopping"
        subtitle="Build lists, check off purchases, and track estimated expenses."
      />

      <Card className="mt-6">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          Create a list
        </Text>
        <Field
          label="List name"
          value={newListTitle}
          onChangeText={setNewListTitle}
          placeholder="e.g. Weekly groceries"
        />
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={addList}
          className={`mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
            saving ? 'opacity-50' : ''
          }`}
        >
          <Text className="font-semibold text-white">Create shopping list</Text>
        </Pressable>
      </Card>

      {error ? (
        <Text accessibilityRole="alert" className="mt-4 text-sm text-red-600">
          {error}
        </Text>
      ) : null}

      {loading ? (
        <ActivityIndicator className="mt-8" color="#5b8c46" />
      ) : lists.length === 0 ? (
        <Card className="mt-5">
          <Text className="text-base font-semibold text-slate-900 dark:text-white">
            Your lists will appear here
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Create a list above, then add the groceries you need.
          </Text>
        </Card>
      ) : (
        <>
          <SectionHeading
            className="mt-8"
            eyebrow="YOUR LISTS"
            title="Active shopping lists"
          />
          <View className="mt-4 flex-row flex-wrap gap-2">
            {lists.map((list) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: list.id === selectedList?.id }}
                key={list.id}
                onPress={() => setSelectedListId(list.id)}
                className={`rounded-full border px-4 py-2 ${
                  list.id === selectedList?.id
                    ? 'border-brand-600 bg-brand-600'
                    : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
                }`}
              >
                <Text
                  className={`font-medium ${
                    list.id === selectedList?.id
                      ? 'text-white'
                      : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {list.title}
                </Text>
              </Pressable>
            ))}
          </View>

          {selectedList ? (
            <>
              <Card className="mt-4">
                <Text className="text-lg font-semibold text-slate-900 dark:text-white">
                  Add an item
                </Text>
                <Field
                  label="Item"
                  value={itemName}
                  onChangeText={setItemName}
                  placeholder="e.g. Apples"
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
                      label="Unit price (optional)"
                      value={unitPrice}
                      onChangeText={setUnitPrice}
                      placeholder="0.00"
                      keyboardType="decimal-pad"
                    />
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={saving || !itemName.trim()}
                  onPress={addItem}
                  className={`mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
                    saving || !itemName.trim() ? 'opacity-50' : ''
                  }`}
                >
                  <Text className="font-semibold text-white">Add to list</Text>
                </Pressable>
              </Card>

              <Card className="mt-4">
                {selectedList.items.length === 0 ? (
                  <Text className="text-sm text-slate-500 dark:text-slate-400">
                    This list is empty. Add your first item above.
                  </Text>
                ) : (
                  selectedList.items.map((item, index) => (
                    <View
                      key={item.id}
                      className={`flex-row items-center gap-3 py-3 ${
                        index > 0
                          ? 'border-t border-slate-100 dark:border-slate-800'
                          : ''
                      }`}
                    >
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: item.checked }}
                        accessibilityLabel={`${item.name}, quantity ${item.quantity}`}
                        disabled={saving}
                        onPress={() => {
                          if (!household) return;
                          void runAction(() =>
                            setShoppingListItemChecked(
                              household.id,
                              item.id,
                              !item.checked,
                            ),
                          );
                        }}
                        className={`h-7 w-7 items-center justify-center rounded-lg border ${
                          item.checked
                            ? 'border-brand-600 bg-brand-600'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        <Text className="font-bold text-white">
                          {item.checked ? '✓' : ''}
                        </Text>
                      </Pressable>
                      <View className="flex-1">
                        <Text
                          className={`font-medium ${
                            item.checked
                              ? 'text-slate-400 line-through'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {item.name} · {item.quantity}
                        </Text>
                        {item.unitPrice !== null ? (
                          <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            {formatAmount(item.unitPrice)} each
                          </Text>
                        ) : null}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${item.name}`}
                        disabled={saving}
                        onPress={() => {
                          if (!household) return;
                          void runAction(() =>
                            removeShoppingListItem(household.id, item.id),
                          );
                        }}
                        className="rounded-lg px-2 py-2"
                      >
                        <Text className="text-sm font-semibold text-red-600">
                          Remove
                        </Text>
                      </Pressable>
                    </View>
                  ))
                )}
              </Card>
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => {
                  if (!household || !selectedList) return;
                  void runAction(() =>
                    archiveShoppingList(household.id, selectedList.id),
                  );
                }}
                className="mt-4 self-start rounded-xl border border-slate-300 px-4 py-3 dark:border-slate-700"
              >
                <Text className="font-semibold text-slate-700 dark:text-slate-200">
                  Archive this list
                </Text>
              </Pressable>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
