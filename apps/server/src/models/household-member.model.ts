import { Schema, model } from 'mongoose';
import { HouseholdRole } from '@grocery/shared';

const householdMemberSchema = new Schema(
  {
    householdId: {
      type: Schema.Types.ObjectId,
      ref: 'Household',
      required: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: Object.values(HouseholdRole), required: true },
    joinedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true, versionKey: false },
);

householdMemberSchema.index({ householdId: 1, userId: 1 }, { unique: true });
householdMemberSchema.index({ userId: 1, householdId: 1 });

export const HouseholdMemberModel = model(
  'HouseholdMember',
  householdMemberSchema,
);
