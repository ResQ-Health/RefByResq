import mongoose from 'mongoose';

const authOtpSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    purpose: {
      type: String,
      enum: ['auth', 'reset', 'login', 'bank', 'contact'],
      required: true,
      default: 'auth',
    },
    codeHash: {
      type: String,
      default: null,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    resends: {
      type: Number,
      default: 0,
    },
    resendAt: {
      type: Date,
      default: null,
    },
    lockUntil: {
      type: Date,
      default: null,
    },
    lockCount: {
      type: Number,
      default: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },
  },
  { timestamps: true }
);

authOtpSchema.index({ email: 1, purpose: 1 }, { unique: true });

export const AuthOtp =
  mongoose.models.AuthOtp || mongoose.model('AuthOtp', authOtpSchema);
export default AuthOtp;
