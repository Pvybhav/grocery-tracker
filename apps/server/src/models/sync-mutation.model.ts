import { Schema, model } from 'mongoose';
import { syncEntityTypes } from './sync-types.js';

const syncMutationSchema = new Schema(
  {
    householdId: {
      type: Schema.Types.ObjectId,
      ref: 'Household',
      required: true,
      index: true,
    },
    mutationId: { type: String, required: true },
    revision: { type: Number, required: true, min: 1 },
    entityType: { type: String, enum: syncEntityTypes, required: true },
    entityId: { type: String, required: true },
  },
  { timestamps: true, versionKey: false },
);

syncMutationSchema.index({ householdId: 1, mutationId: 1 }, { unique: true });

export const SyncMutationModel = model('SyncMutation', syncMutationSchema);
