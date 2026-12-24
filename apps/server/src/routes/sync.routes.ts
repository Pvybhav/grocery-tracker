import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import mongoose, { Types } from 'mongoose';
import {
  ErrorCodes,
  resolveSyncConflictSchema,
  syncDeletePayloadSchema,
  syncPayloadSchemas,
  syncRequestSchema,
} from '@grocery/shared';
import type { SyncRequestInput } from '@grocery/shared';
import type { Response } from 'express';
import { authenticate } from '../middleware/authentication.js';
import { validateBody } from '../middleware/validate-request.js';
import { HouseholdMemberModel } from '../models/household-member.model.js';
import { SyncConflictModel } from '../models/sync-conflict.model.js';
import { SyncEventModel } from '../models/sync-event.model.js';
import { SyncMutationModel } from '../models/sync-mutation.model.js';
import { SyncRecordModel } from '../models/sync-record.model.js';
import type { SyncEntityType } from '@grocery/shared';

const router = Router();

function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
): void {
  response.status(status).json({ error: { code, message } });
}

async function hasHouseholdAccess(
  userId: string | undefined,
  householdId: string,
  session?: mongoose.ClientSession,
): Promise<boolean> {
  if (!userId) return false;
  return Boolean(
    await HouseholdMemberModel.exists({ userId, householdId }).session(
      session ?? null,
    ),
  );
}

async function syncReferencesExist(
  entityType: SyncEntityType,
  payload: Record<string, unknown>,
  householdId: string,
  session: mongoose.ClientSession,
): Promise<boolean> {
  const hasRecord = async (
    type: SyncEntityType,
    entityId: string,
  ): Promise<boolean> =>
    Boolean(
      await SyncRecordModel.exists({
        householdId,
        entityType: type,
        entityId,
        operation: 'upsert',
      }).session(session),
    );

  switch (entityType) {
    case 'inventory_batch':
    case 'stock_transaction':
      return (
        typeof payload.grocery_item_id === 'string' &&
        (await hasRecord('grocery_item', payload.grocery_item_id)) &&
        (entityType !== 'stock_transaction' ||
          payload.batch_id === null ||
          (typeof payload.batch_id === 'string' &&
            (await hasRecord('inventory_batch', payload.batch_id))))
      );
    case 'shopping_list_item':
      return (
        typeof payload.shopping_list_id === 'string' &&
        (await hasRecord('shopping_list', payload.shopping_list_id)) &&
        (payload.grocery_item_id === null ||
          (typeof payload.grocery_item_id === 'string' &&
            (await hasRecord('grocery_item', payload.grocery_item_id))))
      );
    case 'reminder_setting':
      return (
        payload.grocery_item_id === null ||
        (typeof payload.grocery_item_id === 'string' &&
          (await hasRecord('grocery_item', payload.grocery_item_id)))
      );
    case 'grocery_item':
    case 'shopping_list':
      return true;
  }
}

router.post(
  '/households/:householdId/sync',
  authenticate,
  validateBody(syncRequestSchema),
  async (request, response, next) => {
    const householdId = request.params.householdId;
    if (
      typeof householdId !== 'string' ||
      !Types.ObjectId.isValid(householdId)
    ) {
      sendError(
        response,
        400,
        ErrorCodes.Validation,
        'Household id is invalid',
      );
      return;
    }

    try {
      if (!(await hasHouseholdAccess(request.auth?.userId, householdId))) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'You are not a member of this household',
        );
        return;
      }

      const { deviceId, cursor, changes, limit }: SyncRequestInput =
        request.body;
      const accepted: {
        mutationId: string;
        revision: number;
        entityType: SyncEntityType;
        entityId: string;
      }[] = [];
      const conflicts: {
        id: string;
        mutationId: string;
        entityType: string;
        entityId: string;
        remoteRevision: number;
        localPayload: Record<string, unknown>;
        remotePayload: Record<string, unknown>;
      }[] = [];
      const session = await mongoose.startSession();
      let accessRevoked = false;
      let responseData:
        | {
            accepted: typeof accepted;
            conflicts: typeof conflicts;
            changes: Record<string, unknown>[];
            cursor: string | null;
            hasMore: boolean;
          }
        | undefined;

      try {
        await session.withTransaction(async () => {
          accepted.length = 0;
          conflicts.length = 0;
          responseData = undefined;
          if (
            !(await hasHouseholdAccess(
              request.auth?.userId,
              householdId,
              session,
            ))
          ) {
            accessRevoked = true;
            return;
          }
          for (const change of changes) {
            const parsedPayload = (
              change.operation === 'delete'
                ? syncDeletePayloadSchema
                : syncPayloadSchemas[change.entityType]
            ).safeParse(change.payload);
            if (!parsedPayload.success) {
              sendError(
                response,
                400,
                ErrorCodes.Validation,
                'Sync entity payload is invalid',
              );
              throw new Error('Invalid sync entity payload');
            }
            const payload = parsedPayload.data;
            const payloadHouseholdId = payload.household_id;
            const payloadId = payload.id;
            if (
              payloadHouseholdId !== householdId ||
              payloadId !== change.entityId
            ) {
              sendError(
                response,
                400,
                ErrorCodes.Validation,
                'Sync payload does not match the requested household and entity',
              );
              throw new Error('Invalid sync payload');
            }
            const previousMutation = await SyncMutationModel.findOne({
              householdId,
              mutationId: change.mutationId,
            })
              .session(session)
              .lean();
            if (previousMutation) {
              accepted.push({
                mutationId: change.mutationId,
                revision: previousMutation.revision,
                entityType: previousMutation.entityType,
                entityId: previousMutation.entityId,
              });
              continue;
            }

            if (
              change.operation === 'upsert' &&
              !(await syncReferencesExist(
                change.entityType,
                payload,
                householdId,
                session,
              ))
            ) {
              sendError(
                response,
                400,
                ErrorCodes.Validation,
                'Sync entity references a record outside the household or one that has not synced',
              );
              throw new Error('Invalid sync entity references');
            }

            const record = await SyncRecordModel.findOne({
              householdId,
              entityType: change.entityType,
              entityId: change.entityId,
            })
              .session(session)
              .lean();
            const currentRevision = record?.revision ?? 0;
            const existingConflict = await SyncConflictModel.findOne({
              householdId,
              mutationId: change.mutationId,
            })
              .session(session)
              .lean();
            if (existingConflict?.resolvedAt) {
              await SyncMutationModel.create(
                [
                  {
                    householdId,
                    mutationId: change.mutationId,
                    revision: currentRevision,
                    entityType: change.entityType,
                    entityId: change.entityId,
                  },
                ],
                { session },
              );
              accepted.push({
                mutationId: change.mutationId,
                revision: currentRevision,
                entityType: change.entityType,
                entityId: change.entityId,
              });
              continue;
            }
            if (currentRevision !== change.baseRevision) {
              let conflictSummary: (typeof conflicts)[number] | undefined =
                existingConflict
                  ? {
                      id: existingConflict._id.toString(),
                      mutationId: existingConflict.mutationId,
                      entityType: existingConflict.entityType,
                      entityId: existingConflict.entityId,
                      remoteRevision: existingConflict.remoteRevision,
                      localPayload: existingConflict.localPayload as Record<
                        string,
                        unknown
                      >,
                      remotePayload: existingConflict.remotePayload as Record<
                        string,
                        unknown
                      >,
                    }
                  : undefined;
              if (existingConflict && conflictSummary) {
                await SyncConflictModel.updateOne(
                  { _id: existingConflict._id },
                  {
                    $set: {
                      remoteRevision: currentRevision,
                      remotePayload: record?.payload ?? {
                        id: change.entityId,
                        household_id: householdId,
                      },
                    },
                  },
                  { session },
                );
                conflictSummary.remoteRevision = currentRevision;
                conflictSummary.remotePayload = (record?.payload as
                  Record<string, unknown> | undefined) ?? {
                  id: change.entityId,
                  household_id: householdId,
                };
              } else {
                const [createdConflict] = await SyncConflictModel.create(
                  [
                    {
                      householdId,
                      mutationId: change.mutationId,
                      deviceId,
                      entityType: change.entityType,
                      entityId: change.entityId,
                      operation: change.operation,
                      baseRevision: change.baseRevision,
                      remoteRevision: currentRevision,
                      localPayload: payload,
                      remotePayload: record?.payload ?? {
                        id: change.entityId,
                        household_id: householdId,
                      },
                    },
                  ],
                  { session },
                );
                if (!createdConflict) {
                  throw new Error('Sync conflict could not be recorded');
                }
                conflictSummary = {
                  id: createdConflict._id.toString(),
                  mutationId: createdConflict.mutationId,
                  entityType: createdConflict.entityType,
                  entityId: createdConflict.entityId,
                  remoteRevision: createdConflict.remoteRevision,
                  localPayload: createdConflict.localPayload as Record<
                    string,
                    unknown
                  >,
                  remotePayload: createdConflict.remotePayload as Record<
                    string,
                    unknown
                  >,
                };
              }
              conflicts.push(conflictSummary);
              continue;
            }

            const revision = currentRevision + 1;
            if (record) {
              const updated = await SyncRecordModel.updateOne(
                {
                  householdId,
                  entityType: change.entityType,
                  entityId: change.entityId,
                  revision: currentRevision,
                },
                {
                  $set: {
                    revision,
                    operation: change.operation,
                    payload,
                  },
                },
                { session },
              );
              if (updated.modifiedCount !== 1) {
                throw new Error('Sync record changed during mutation');
              }
            } else {
              await SyncRecordModel.create(
                [
                  {
                    householdId,
                    entityType: change.entityType,
                    entityId: change.entityId,
                    revision,
                    operation: change.operation,
                    payload,
                  },
                ],
                { session },
              );
            }

            await SyncEventModel.create(
              [
                {
                  householdId,
                  mutationId: change.mutationId,
                  deviceId,
                  entityType: change.entityType,
                  entityId: change.entityId,
                  revision,
                  operation: change.operation,
                  payload,
                },
              ],
              { session },
            );
            await SyncMutationModel.create(
              [
                {
                  householdId,
                  mutationId: change.mutationId,
                  revision,
                  entityType: change.entityType,
                  entityId: change.entityId,
                },
              ],
              { session },
            );
            accepted.push({
              mutationId: change.mutationId,
              revision,
              entityType: change.entityType,
              entityId: change.entityId,
            });
          }

          const unresolvedConflicts = await SyncConflictModel.find({
            householdId,
            resolvedAt: null,
          })
            .sort({ createdAt: -1 })
            .limit(100)
            .session(session)
            .lean();
          conflicts.length = 0;
          conflicts.push(
            ...unresolvedConflicts.map((conflict) => ({
              id: conflict._id.toString(),
              mutationId: conflict.mutationId,
              entityType: conflict.entityType,
              entityId: conflict.entityId,
              remoteRevision: conflict.remoteRevision,
              localPayload: conflict.localPayload as Record<string, unknown>,
              remotePayload: conflict.remotePayload as Record<string, unknown>,
            })),
          );

          const eventFilter: {
            householdId: string;
            _id?: { $gt: Types.ObjectId };
          } = { householdId };
          if (cursor) eventFilter._id = { $gt: new Types.ObjectId(cursor) };
          const events = await SyncEventModel.find(eventFilter)
            .sort({ _id: 1 })
            .limit(limit + 1)
            .session(session)
            .lean();
          const hasMore = events.length > limit;
          const page = hasMore ? events.slice(0, limit) : events;
          const lastCursor = page.at(-1)?._id.toString() ?? cursor ?? null;
          responseData = {
            accepted,
            conflicts,
            changes: page.map((event) => ({
              cursor: event._id.toString(),
              mutationId: event.mutationId,
              deviceId: event.deviceId,
              entityType: event.entityType,
              entityId: event.entityId,
              operation: event.operation,
              revision: event.revision,
              payload: event.payload,
              ...(event.resolvesConflictId
                ? { resolvedConflictId: event.resolvesConflictId.toString() }
                : {}),
            })),
            cursor: lastCursor,
            hasMore,
          };
        });
      } finally {
        await session.endSession();
      }

      if (accessRevoked) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'You are not a member of this household',
        );
        return;
      }
      if (!response.headersSent)
        response.status(200).json({ data: responseData });
    } catch (error) {
      if (response.headersSent) return;
      next(error);
    }
  },
);

router.get(
  '/households/:householdId/sync/conflicts',
  authenticate,
  async (request, response, next) => {
    const householdId = request.params.householdId;
    if (
      typeof householdId !== 'string' ||
      !Types.ObjectId.isValid(householdId)
    ) {
      sendError(
        response,
        400,
        ErrorCodes.Validation,
        'Household id is invalid',
      );
      return;
    }
    try {
      if (!(await hasHouseholdAccess(request.auth?.userId, householdId))) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'You are not a member of this household',
        );
        return;
      }
      const conflicts = await SyncConflictModel.find({
        householdId,
        resolvedAt: null,
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
      response.status(200).json({
        data: conflicts.map((conflict) => ({
          id: conflict._id.toString(),
          mutationId: conflict.mutationId,
          entityType: conflict.entityType,
          entityId: conflict.entityId,
          remoteRevision: conflict.remoteRevision,
          localPayload: conflict.localPayload,
          remotePayload: conflict.remotePayload,
          createdAt: conflict.createdAt.toISOString(),
        })),
      });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/households/:householdId/sync/conflicts/:conflictId',
  authenticate,
  validateBody(resolveSyncConflictSchema),
  async (request, response, next) => {
    const { householdId, conflictId } = request.params;
    if (
      typeof householdId !== 'string' ||
      !Types.ObjectId.isValid(householdId) ||
      typeof conflictId !== 'string' ||
      !Types.ObjectId.isValid(conflictId)
    ) {
      sendError(response, 400, ErrorCodes.Validation, 'Conflict id is invalid');
      return;
    }
    try {
      if (!(await hasHouseholdAccess(request.auth?.userId, householdId))) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'You are not a member of this household',
        );
        return;
      }

      const session = await mongoose.startSession();
      let accessRevoked = false;
      let responseData:
        | {
            resolution: 'local' | 'remote';
            entityType: string;
            entityId: string;
            operation: 'upsert' | 'delete';
            payload: Record<string, unknown>;
            revision: number;
          }
        | undefined;
      let conflictChanged = false;
      try {
        await session.withTransaction(async () => {
          responseData = undefined;
          conflictChanged = false;
          if (
            !(await hasHouseholdAccess(
              request.auth?.userId,
              householdId,
              session,
            ))
          ) {
            accessRevoked = true;
            return;
          }
          const conflict = await SyncConflictModel.findOne({
            _id: conflictId,
            householdId,
            resolvedAt: null,
          }).session(session);
          if (!conflict) return;
          const record = await SyncRecordModel.findOne({
            householdId,
            entityType: conflict.entityType,
            entityId: conflict.entityId,
          }).session(session);
          const currentRevision = record?.revision ?? 0;
          if (currentRevision !== conflict.remoteRevision) {
            conflictChanged = true;
            return;
          }

          const payload =
            request.body.resolution === 'local'
              ? (conflict.localPayload as Record<string, unknown>)
              : ((record?.payload as Record<string, unknown> | undefined) ?? {
                  id: conflict.entityId,
                  household_id: householdId,
                });
          const operation =
            request.body.resolution === 'local'
              ? conflict.operation
              : (record?.operation ?? 'delete');
          const revision =
            request.body.resolution === 'local'
              ? currentRevision + 1
              : currentRevision;

          if (request.body.resolution === 'local') {
            if (record) {
              record.set({ revision, operation, payload });
              await record.save({ session });
            } else {
              await SyncRecordModel.create(
                [
                  {
                    householdId,
                    entityType: conflict.entityType,
                    entityId: conflict.entityId,
                    revision,
                    operation,
                    payload,
                  },
                ],
                { session },
              );
            }
          }

          const mutationId = `resolve-${randomUUID()}`;
          await SyncEventModel.create(
            [
              {
                householdId,
                mutationId,
                deviceId: request.body.deviceId,
                entityType: conflict.entityType,
                entityId: conflict.entityId,
                revision,
                operation,
                payload,
                resolvesConflictId: conflict._id,
              },
            ],
            { session },
          );
          await SyncMutationModel.create(
            [
              {
                householdId,
                mutationId,
                revision,
                entityType: conflict.entityType,
                entityId: conflict.entityId,
              },
            ],
            { session },
          );

          conflict.set({
            resolvedAt: new Date(),
            resolvedBy: request.auth?.userId,
            resolution: request.body.resolution,
          });
          await conflict.save({ session });
          responseData = {
            resolution: request.body.resolution,
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            operation,
            payload,
            revision,
          };
        });
      } finally {
        await session.endSession();
      }
      if (accessRevoked) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'You are not a member of this household',
        );
        return;
      }
      if (conflictChanged) {
        sendError(
          response,
          409,
          ErrorCodes.Conflict,
          'The record changed again; sync and review the new conflict',
        );
        return;
      }
      if (!responseData) {
        sendError(response, 404, ErrorCodes.NotFound, 'Conflict was not found');
        return;
      }
      response.status(200).json({ data: responseData });
    } catch (error) {
      next(error);
    }
  },
);

export const syncRouter = router;
