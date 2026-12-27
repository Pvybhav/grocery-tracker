import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Card } from '../../src/components/Card';
import { DatePickerField } from '../../src/components/DatePickerField';
import {
  DropdownField,
  UNIT_OPTIONS,
} from '../../src/components/DropdownField';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  addShoppingListItem,
  archiveShoppingList,
  createShoppingList,
  listShoppingLists,
  moveShoppingListItem,
  removeShoppingListItem,
  setShoppingListItemChecked,
  ShoppingError,
  type ShoppingList,
  type ShoppingListItem,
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
  const [baseUnit, setBaseUnit] = useState('pcs');
  const [unitPrice, setUnitPrice] = useState('');
  const [showCreateList, setShowCreateList] = useState(false);
  const [purchaseItem, setPurchaseItem] = useState<ShoppingListItem | null>(
    null,
  );
  const [purchaseUnitPrice, setPurchaseUnitPrice] = useState('');
  const [purchaseExpiry, setPurchaseExpiry] = useState('');
  const [updateCurrentPrice, setUpdateCurrentPrice] = useState(false);
  const [movingItem, setMovingItem] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [itemDisplayMode, setItemDisplayMode] = useState<'compact' | 'details'>(
    'compact',
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasValidUnitPrice =
    !unitPrice.trim() ||
    (Number.isFinite(Number(unitPrice)) && Number(unitPrice) >= 0);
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
      setShowCreateList(false);
    });
  };

  const addItem = () => {
    if (!selectedList) return;
    if (!hasValidUnitPrice) {
      setError(
        'Enter a valid unit price of zero or greater, or leave it blank.',
      );
      return;
    }
    void runAction(async () => {
      await addShoppingListItem(
        selectedList.id,
        itemName,
        Number(quantity),
        unitPrice.trim() ? Number(unitPrice) : undefined,
        baseUnit,
      );
      setItemName('');
      setQuantity('1');
      setBaseUnit('pcs');
      setUnitPrice('');
    });
  };

  const beginPurchase = (item: ShoppingListItem) => {
    setPurchaseItem(item);
    setPurchaseUnitPrice(String(item.unitPrice ?? item.currentUnitPrice ?? ''));
    setPurchaseExpiry('');
    setUpdateCurrentPrice(false);
    setError(null);
  };

  const completePurchase = () => {
    if (!household || !purchaseItem) return;
    const price = Number(purchaseUnitPrice);
    if (
      purchaseUnitPrice.trim().length === 0 ||
      !Number.isFinite(price) ||
      price < 0
    ) {
      setError(
        'Enter a unit price of zero or greater to record this purchase.',
      );
      return;
    }
    void runAction(async () => {
      await setShoppingListItemChecked(household.id, purchaseItem.id, true, {
        unitPrice: price,
        updateCurrentPrice,
        expiresAt: purchaseExpiry,
      });
      setPurchaseItem(null);
    });
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow="PLAN AHEAD"
        title="Shopping"
        subtitle="Add items with an optional unit price. Enter a price when you mark one purchased to add its quantity to Pantry stock."
      />

      {!loading && lists.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showCreateList }}
          disabled={saving}
          onPress={() => setShowCreateList((current) => !current)}
          className="mt-5 self-start rounded-xl border border-brand-600 px-4 py-2.5"
        >
          <Text className="font-semibold text-brand-700 dark:text-brand-200">
            {showCreateList ? 'Cancel' : 'Create list'}
          </Text>
        </Pressable>
      ) : null}

      {!loading && (lists.length === 0 || showCreateList) ? (
        <Card className="mt-5">
          <Text className="text-lg font-semibold text-slate-900 dark:text-white">
            {lists.length === 0
              ? 'Create your first list'
              : 'New shopping list'}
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
            <Text className="font-semibold text-white">
              {saving ? 'Creating…' : 'Create shopping list'}
            </Text>
          </Pressable>
        </Card>
      ) : null}

      {error ? (
        <Text accessibilityRole="alert" className="mt-4 text-sm text-red-600">
          {error}
        </Text>
      ) : null}

      {loading ? (
        <ActivityIndicator className="mt-8" color="#207a64" />
      ) : lists.length === 0 ? null : (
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
                    <DropdownField
                      label="Unit"
                      value={baseUnit}
                      onChange={setBaseUnit}
                      options={UNIT_OPTIONS}
                    />
                  </View>
                </View>
                <Field
                  label="Unit price (optional)"
                  value={unitPrice}
                  onChangeText={setUnitPrice}
                  placeholder="0.00"
                  keyboardType="decimal-pad"
                />
                <Text className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Leave blank to add the price when you mark the item purchased.
                  You can enter 0 for a free item.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={
                    saving ||
                    !itemName.trim() ||
                    (!!unitPrice.trim() && !hasValidUnitPrice)
                  }
                  onPress={addItem}
                  className={`mt-4 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
                    saving ||
                    !itemName.trim() ||
                    (!!unitPrice.trim() && !hasValidUnitPrice)
                      ? 'opacity-50'
                      : ''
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
                  <>
                    <View className="mb-2 flex-row items-center justify-between">
                      <Text className="text-sm font-medium text-slate-600 dark:text-slate-300">
                        Item display
                      </Text>
                      <View className="flex-row rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                        {(['compact', 'details'] as const).map((mode) => (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{
                              selected: itemDisplayMode === mode,
                            }}
                            key={mode}
                            onPress={() => setItemDisplayMode(mode)}
                            className={`rounded-lg px-3 py-1.5 ${
                              itemDisplayMode === mode
                                ? 'bg-white shadow-sm dark:bg-slate-700'
                                : ''
                            }`}
                          >
                            <Text
                              className={`text-xs font-semibold capitalize ${
                                itemDisplayMode === mode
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
                    {selectedList.items.map((item, index) => (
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
                            if (item.checked) {
                              void runAction(() =>
                                setShoppingListItemChecked(
                                  household.id,
                                  item.id,
                                  false,
                                ),
                              );
                            } else {
                              beginPurchase(item);
                            }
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
                            numberOfLines={
                              itemDisplayMode === 'compact' ? 1 : 2
                            }
                            className={`font-medium ${
                              item.checked
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {itemDisplayMode === 'compact'
                              ? `${item.name} · ${item.quantity} ${item.baseUnit}${
                                  item.unitPrice !== null
                                    ? ` · ${formatAmount(item.unitPrice)} each`
                                    : ''
                                }${item.stockAdded ? ' · In pantry' : ''}`
                              : `${item.name} · ${item.quantity} ${item.baseUnit}`}
                          </Text>
                          {itemDisplayMode === 'details' &&
                          item.unitPrice !== null ? (
                            <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                              {formatAmount(item.unitPrice)} each
                            </Text>
                          ) : null}
                          {itemDisplayMode === 'details' && item.stockAdded ? (
                            <Text className="mt-1 text-xs font-medium text-brand-700 dark:text-brand-200">
                              Added to pantry
                            </Text>
                          ) : null}
                        </View>
                        <View className="items-end gap-1">
                          {lists.length > 1 &&
                          !item.checked &&
                          !item.stockAdded ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Move ${item.name} to another list`}
                              disabled={saving}
                              onPress={() =>
                                setMovingItem({ id: item.id, name: item.name })
                              }
                              className="rounded-lg px-2 py-1"
                            >
                              <Text className="text-xs font-semibold text-brand-700 dark:text-brand-200">
                                Move
                              </Text>
                            </Pressable>
                          ) : null}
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
                            className="rounded-lg px-2 py-1"
                          >
                            <Text className="text-xs font-semibold text-red-600">
                              Remove
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ))}
                  </>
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
      <Modal
        animationType="fade"
        onRequestClose={() => setMovingItem(null)}
        transparent
        visible={movingItem !== null}
      >
        <View className="flex-1 justify-end bg-black/40">
          <Pressable
            accessibilityLabel="Close move item options"
            className="flex-1"
            onPress={() => setMovingItem(null)}
          />
          <View className="max-h-[70%] rounded-t-3xl bg-white px-5 pb-8 pt-5 dark:bg-slate-900">
            <Text className="mb-1 text-lg font-semibold text-slate-900 dark:text-white">
              Move {movingItem?.name}
            </Text>
            <Text className="mb-4 text-sm text-slate-500 dark:text-slate-400">
              Choose another active list.
            </Text>
            {error ? (
              <Text
                accessibilityRole="alert"
                className="mb-3 text-sm text-red-600"
              >
                {error}
              </Text>
            ) : null}
            <ScrollView>
              {lists
                .filter((list) => list.id !== selectedList?.id)
                .map((list) => (
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    key={list.id}
                    onPress={() => {
                      if (!household || !movingItem) return;
                      void runAction(async () => {
                        await moveShoppingListItem(
                          household.id,
                          movingItem.id,
                          list.id,
                        );
                        setSelectedListId(list.id);
                        setMovingItem(null);
                      });
                    }}
                    className="mb-2 rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800"
                  >
                    <Text className="font-medium text-slate-900 dark:text-white">
                      {list.title}
                    </Text>
                  </Pressable>
                ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={() => setPurchaseItem(null)}
        transparent
        visible={purchaseItem !== null}
      >
        <KeyboardAvoidingView
          behavior="padding"
          className="flex-1 justify-end bg-black/40"
        >
          <Pressable
            accessibilityLabel="Close purchase details"
            className="flex-1"
            onPress={() => setPurchaseItem(null)}
          />
          <View className="max-h-[85%] rounded-t-3xl bg-white px-5 pb-8 pt-5 dark:bg-slate-900">
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator
            >
              <Text className="text-lg font-semibold text-slate-900 dark:text-white">
                Mark {purchaseItem?.name} as purchased
              </Text>
              <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
                Enter the final unit price and optionally add this batch&apos;s
                expiration date.
              </Text>
              <Field
                label="Unit price (required)"
                value={purchaseUnitPrice}
                onChangeText={setPurchaseUnitPrice}
                placeholder="0.00"
                keyboardType="decimal-pad"
              />
              <DatePickerField
                label="Expiration date (optional)"
                value={purchaseExpiry}
                onChange={setPurchaseExpiry}
              />
              <View className="mt-5 flex-row items-center justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                <View className="flex-1">
                  <Text className="text-sm font-medium text-slate-900 dark:text-white">
                    Update saved pantry price?
                  </Text>
                  <Text className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                    {purchaseItem?.currentUnitPrice !== null &&
                    purchaseItem?.currentUnitPrice !== undefined
                      ? `Saved price: ${formatAmount(purchaseItem.currentUnitPrice)} per unit`
                      : 'No current price is saved for this pantry item.'}
                  </Text>
                </View>
                <View className="flex-row items-center gap-2">
                  <Text className="text-xs text-slate-500 dark:text-slate-400">
                    No
                  </Text>
                  <Switch
                    accessibilityLabel="Update saved pantry price"
                    onValueChange={setUpdateCurrentPrice}
                    value={updateCurrentPrice}
                  />
                  <Text className="text-xs text-slate-500 dark:text-slate-400">
                    Yes
                  </Text>
                </View>
              </View>
              {error ? (
                <Text
                  accessibilityRole="alert"
                  className="mt-4 text-sm text-red-600"
                >
                  {error}
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={
                  saving ||
                  !purchaseUnitPrice.trim() ||
                  !Number.isFinite(Number(purchaseUnitPrice)) ||
                  Number(purchaseUnitPrice) < 0
                }
                onPress={completePurchase}
                className={`mt-5 items-center rounded-2xl bg-brand-600 px-5 py-4 ${
                  saving ||
                  !purchaseUnitPrice.trim() ||
                  !Number.isFinite(Number(purchaseUnitPrice)) ||
                  Number(purchaseUnitPrice) < 0
                    ? 'opacity-50'
                    : ''
                }`}
              >
                <Text className="font-semibold text-white">
                  {saving ? 'Saving…' : 'Mark as purchased'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={saving}
                onPress={() => setPurchaseItem(null)}
                className="mt-3 items-center rounded-2xl border border-slate-300 px-5 py-4 dark:border-slate-700"
              >
                <Text className="font-semibold text-slate-700 dark:text-slate-200">
                  Cancel
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}
