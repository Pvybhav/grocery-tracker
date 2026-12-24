import { Schema, model } from 'mongoose';

const authIdentitySchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    provider: { type: String, required: true, trim: true },
    providerSubject: { type: String, required: true, trim: true },
    passwordHash: { type: String, select: false },
  },
  { timestamps: true, versionKey: false },
);

authIdentitySchema.index({ provider: 1, providerSubject: 1 }, { unique: true });
authIdentitySchema.index({ userId: 1, provider: 1 }, { unique: true });

export const AuthIdentityModel = model('AuthIdentity', authIdentitySchema);
