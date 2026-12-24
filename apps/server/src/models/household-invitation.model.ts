import { Schema, model } from 'mongoose';

const householdInvitationSchema = new Schema(
  {
    householdId: {
      type: Schema.Types.ObjectId,
      ref: 'Household',
      required: true,
      index: true,
    },
    email: { type: String, required: true, lowercase: true, trim: true },
    invitedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: true },
    acceptedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

householdInvitationSchema.index({ householdId: 1, email: 1, acceptedAt: 1 });

export const HouseholdInvitationModel = model(
  'HouseholdInvitation',
  householdInvitationSchema,
);
