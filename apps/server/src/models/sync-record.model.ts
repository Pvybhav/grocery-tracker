import { Schema, model } from 'mongoose';
import { syncEntityTypes } from './sync-types.js';

const syncRecordSchema = new Schema(
  {
    householdId: {
      type: Schema.Types.ObjectId,
      ref: 'Household',
      required: true,
    },
    entityType: { type: String, enum: syncEntityTypes, required: true },
    entityId: { type: String, required: true },
    revision: { type: Number, required: true, min: 1 },
    operation: { type: String, enum: ['upsert', 'delete'], required: true },
    payload: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true, versionKey: false },
);

syncRecordSchema.index(
  { householdId: 1, entityType: 1, entityId: 1 },
  { unique: true },
);

export const SyncRecordModel = model('SyncRecord', syncRecordSchema);
