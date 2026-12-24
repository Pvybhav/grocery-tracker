import { Schema, model } from 'mongoose';
import { syncEntityTypes } from './sync-types.js';

const syncConflictSchema = new Schema(
  {
    householdId: {
      type: Schema.Types.ObjectId,
      ref: 'Household',
      required: true,
      index: true,
    },
    mutationId: { type: String, required: true },
    deviceId: { type: String, required: true },
    entityType: { type: String, enum: syncEntityTypes, required: true },
    entityId: { type: String, required: true },
    operation: { type: String, enum: ['upsert', 'delete'], required: true },
    baseRevision: { type: Number, required: true, min: 0 },
    remoteRevision: { type: Number, required: true, min: 0 },
    localPayload: { type: Schema.Types.Mixed, required: true },
    remotePayload: { type: Schema.Types.Mixed, required: true },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolution: { type: String, enum: ['local', 'remote'], default: null },
  },
  { timestamps: true, versionKey: false },
);

syncConflictSchema.index({ householdId: 1, resolvedAt: 1, createdAt: -1 });
syncConflictSchema.index({ householdId: 1, mutationId: 1 }, { unique: true });

export const SyncConflictModel = model('SyncConflict', syncConflictSchema);
