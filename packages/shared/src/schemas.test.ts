import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createHouseholdSchema,
  createInvitationSchema,
  createUserSchema,
  paginationSchema,
  providerSignInSchema,
  signInSchema,
  signUpSchema,
  syncRequestSchema,
} from './schemas.js';

test('create user schema trims valid values and rejects malformed email', () => {
  assert.deepEqual(
    createUserSchema.parse({
      email: '  person@example.com ',
      displayName: '  Pantry owner ',
    }),
    { email: 'person@example.com', displayName: 'Pantry owner' },
  );
  assert.equal(
    createUserSchema.safeParse({
      email: 'not-an-email',
      displayName: 'Pantry owner',
    }).success,
    false,
  );
});

test('household names must not be blank and pagination is bounded', () => {
  assert.equal(createHouseholdSchema.safeParse({ name: '  ' }).success, false);
  assert.equal(paginationSchema.parse({ limit: '25' }).limit, 25);
  assert.equal(paginationSchema.safeParse({ limit: 101 }).success, false);
});

test('authentication and invitation schemas enforce required credentials', () => {
  assert.equal(
    signUpSchema.safeParse({
      email: 'person@example.com',
      displayName: 'Pantry owner',
      password: 'short',
    }).success,
    false,
  );
  assert.equal(
    signInSchema.safeParse({ email: 'person@example.com', password: 'secret' })
      .success,
    true,
  );
  assert.equal(
    providerSignInSchema.safeParse({ provider: 'facebook', idToken: 'token' })
      .success,
    false,
  );
  assert.equal(
    createInvitationSchema.safeParse({ email: 'not-an-email' }).success,
    false,
  );
});

test('sync payloads are bounded and validate entity-specific data', () => {
  const validChange = {
    mutationId: '0123456789abcdef0123456789abcdef',
    entityType: 'grocery_item',
    entityId: 'item-1',
    operation: 'upsert',
    baseRevision: 0,
    payload: {
      id: 'item-1',
      household_id: '0123456789abcdef01234567',
      name: 'Rice',
      category: null,
      base_unit: 'kg',
      low_stock_threshold: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  };
  const result = syncRequestSchema.safeParse({
    deviceId: '00000000-0000-4000-8000-000000000001',
    changes: [validChange],
  });
  assert.equal(result.success, true);
  assert.equal(result.success && result.data.limit, 100);
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: 'not-a-device-id',
      changes: [validChange],
    }).success,
    false,
  );
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      changes: [
        {
          ...validChange,
          payload: { ...validChange.payload, low_stock_threshold: -1 },
        },
      ],
    }).success,
    false,
  );
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      changes: Array.from({ length: 101 }, (_, index) => ({
        ...validChange,
        mutationId: `mutation-${index}-1234567890`,
      })),
    }).success,
    false,
  );
  const shoppingItemPayload = {
    id: 'shopping-item-1',
    household_id: '0123456789abcdef01234567',
    shopping_list_id: 'shopping-list-1',
    grocery_item_id: null,
    name: 'Rice',
    quantity: 2,
    base_unit: 'kg',
    checked: 1,
    stock_added: 1,
    unit_price: null,
    checked_at: '2026-01-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const shoppingChange = {
    ...validChange,
    entityType: 'shopping_list_item',
    entityId: shoppingItemPayload.id,
    payload: shoppingItemPayload,
  };
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      changes: [shoppingChange],
    }).success,
    true,
  );
  const legacyPayload: Record<string, unknown> = { ...shoppingItemPayload };
  delete legacyPayload.base_unit;
  delete legacyPayload.stock_added;
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      changes: [{ ...shoppingChange, payload: legacyPayload }],
    }).success,
    true,
  );
  const purchaseTransactionPayload = {
    id: 'stock-transaction-1',
    household_id: '0123456789abcdef01234567',
    grocery_item_id: 'grocery-item-1',
    batch_id: 'inventory-batch-1',
    change_amount: 2,
    reason: 'restock',
    created_at: '2026-01-01T00:00:00.000Z',
    purchase_unit_price: 3.25,
  };
  const stockTransactionChange = {
    ...validChange,
    entityType: 'stock_transaction',
    entityId: purchaseTransactionPayload.id,
    payload: purchaseTransactionPayload,
  };
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      changes: [stockTransactionChange],
    }).success,
    true,
  );
  const legacyStockTransactionPayload: Record<string, unknown> = {
    ...purchaseTransactionPayload,
  };
  delete legacyStockTransactionPayload.purchase_unit_price;
  assert.equal(
    syncRequestSchema.safeParse({
      deviceId: '00000000-0000-4000-8000-000000000001',
      changes: [
        { ...stockTransactionChange, payload: legacyStockTransactionPayload },
      ],
    }).success,
    true,
  );
});
