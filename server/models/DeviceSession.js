import mongoose from 'mongoose';

const deviceSessionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    device: { type: String, default: 'Browser' },
    approxLocation: { type: String, default: '' },
    revokedAt: { type: Date, default: null },
    lastSeenAt: { type: Date, default: Date.now },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      index: { expires: 0 },
    },
  },
  { timestamps: true }
);

export const DeviceSession =
  mongoose.models.DeviceSession || mongoose.model('DeviceSession', deviceSessionSchema);
export default DeviceSession;
