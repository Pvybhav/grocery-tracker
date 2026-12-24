import { Schema, model } from 'mongoose';

const authSessionSchema = new Schema(
  {
    jti: { type: String, required: true, unique: true },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    expiresAt: { type: Date, required: true, expires: 0 },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

authSessionSchema.index({ userId: 1, revokedAt: 1 });

export const AuthSessionModel = model('AuthSession', authSessionSchema);
