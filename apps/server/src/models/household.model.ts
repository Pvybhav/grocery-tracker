import { Schema, model } from 'mongoose';

const householdSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
  },
  { timestamps: true, versionKey: false },
);

export const HouseholdModel = model('Household', householdSchema);
