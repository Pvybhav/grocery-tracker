import { Schema, model } from 'mongoose';
import { syncEntityTypes } from './sync-types.js';

const syncEventSchema = new Schema(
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
    revision: { type: Number, required: true, min: 1 },
    operation: { type: String, enum: ['upsert', 'delete'], required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    resolvesConflictId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true, versionKey: false },
);

syncEventSchema.index({ householdId: 1, _id: 1 });
syncEventSchema.index({ householdId: 1, mutationId: 1 }, { unique: true });

export const SyncEventModel = model('SyncEvent', syncEventSchema);
