import { z } from 'zod';
import { HouseholdRole } from './enums.js';

export const emailSchema = z.string().trim().email().max(254);

export const createUserSchema = z.object({
  email: emailSchema,
  displayName: z.string().trim().min(1).max(80),
});

export const createHouseholdSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const signUpSchema = z.object({
  email: emailSchema,
  displayName: z.string().trim().min(1).max(80),
  password: z.string().min(10).max(128),
});

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const providerSignInSchema = z.object({
  provider: z.enum(['google', 'apple']),
  idToken: z.string().min(1),
  displayName: z.string().trim().min(1).max(80).optional(),
});

export const createInvitationSchema = z.object({
  email: emailSchema,
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(20).max(256),
});

export const householdMemberSchema = z.object({
  householdId: z.string().uuid(),
  userId: z.string().uuid(),
  role: z.nativeEnum(HouseholdRole),
});

export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const syncEntityTypeSchema = z.enum([
  'grocery_item',
  'inventory_batch',
  'stock_transaction',
  'shopping_list',
  'shopping_list_item',
  'reminder_setting',
]);

const syncEntityIdSchema = z.string().min(1).max(128);
const syncHouseholdIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);
const syncTimestampSchema = z.string().datetime({ offset: true });

export const syncDeletePayloadSchema = z.object({
  id: syncEntityIdSchema,
  household_id: syncHouseholdIdSchema,
});

export const syncPayloadSchemas = {
  grocery_item: z.object({
    id: syncEntityIdSchema,
    household_id: syncHouseholdIdSchema,
    name: z.string().trim().min(1).max(120),
    category: z.string().max(60).nullable(),
    base_unit: z.string().trim().min(1).max(32),
    low_stock_threshold: z.number().finite().min(0),
    current_unit_price: z.number().finite().min(0).nullable().optional(),
    created_at: syncTimestampSchema,
    updated_at: syncTimestampSchema,
  }),
  inventory_batch: z.object({
    id: syncEntityIdSchema,
    household_id: syncHouseholdIdSchema,
    grocery_item_id: syncEntityIdSchema,
    quantity: z.number().finite().min(0),
    expires_at: syncTimestampSchema.nullable(),
    storage_location: z.string().max(80).nullable(),
    created_at: syncTimestampSchema,
  }),
  stock_transaction: z.object({
    id: syncEntityIdSchema,
    household_id: syncHouseholdIdSchema,
    grocery_item_id: syncEntityIdSchema,
    batch_id: syncEntityIdSchema.nullable(),
    change_amount: z.number().finite(),
    reason: z.enum(['restock', 'consumed']),
    created_at: syncTimestampSchema,
    purchase_unit_price: z.number().finite().min(0).nullable().optional(),
  }),
  shopping_list: z.object({
    id: syncEntityIdSchema,
    household_id: syncHouseholdIdSchema,
    title: z.string().trim().min(1).max(100),
    status: z.enum(['active', 'archived']),
    created_at: syncTimestampSchema,
    updated_at: syncTimestampSchema,
  }),
  shopping_list_item: z.object({
    id: syncEntityIdSchema,
    household_id: syncHouseholdIdSchema,
    shopping_list_id: syncEntityIdSchema,
    grocery_item_id: syncEntityIdSchema.nullable(),
    name: z.string().trim().min(1).max(120),
    quantity: z.number().finite().positive(),
    base_unit: z.string().trim().min(1).max(32).optional(),
    checked: z.union([z.literal(0), z.literal(1)]),
    stock_added: z.union([z.literal(0), z.literal(1)]).optional(),
    unit_price: z.number().finite().min(0).nullable(),
    checked_at: syncTimestampSchema.nullable(),
    created_at: syncTimestampSchema,
  }),
  reminder_setting: z.object({
    id: syncEntityIdSchema,
    household_id: syncHouseholdIdSchema,
    grocery_item_id: syncEntityIdSchema.nullable(),
    enabled: z.union([z.literal(0), z.literal(1)]),
    lead_time_days: z.number().int().min(0).max(365),
    recurring_interval_days: z.number().int().min(0).max(365),
    updated_at: syncTimestampSchema,
  }),
} as const;

export const syncRequestSchema = z
  .object({
    deviceId: z.string().uuid(),
    cursor: z
      .string()
      .regex(/^[a-f0-9]{24}$/i)
      .nullable()
      .optional(),
    changes: z
      .array(
        z.object({
          mutationId: z.string().min(16).max(64),
          entityType: syncEntityTypeSchema,
          entityId: z.string().min(1).max(128),
          operation: z.enum(['upsert', 'delete']),
          baseRevision: z.number().int().min(0),
          payload: z.record(z.string(), z.unknown()),
        }),
      )
      .max(100),
    limit: z.number().int().min(1).max(100).default(100),
  })
  .superRefine((request, context) => {
    request.changes.forEach((change, index) => {
      const schema =
        change.operation === 'delete'
          ? syncDeletePayloadSchema
          : syncPayloadSchemas[change.entityType];
      const result = schema.safeParse(change.payload);
      if (!result.success) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['changes', index, 'payload'],
          message: 'Sync entity payload is invalid',
        });
      }
    });
  });

export const resolveSyncConflictSchema = z.object({
  deviceId: z.string().uuid(),
  resolution: z.enum(['local', 'remote']),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type CreateHouseholdInput = z.infer<typeof createHouseholdSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
export type ProviderSignInInput = z.infer<typeof providerSignInSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type HouseholdMemberInput = z.infer<typeof householdMemberSchema>;
export type PaginationInput = z.infer<typeof paginationSchema>;
export type SyncRequestInput = z.infer<typeof syncRequestSchema>;
export type ResolveSyncConflictInput = z.infer<
  typeof resolveSyncConflictSchema
>;
