import mongoose from 'mongoose';

const pushSubscriptionSchema = new mongoose.Schema(
  {
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    device: { type: String, default: 'This device' },
  },
  { timestamps: true }
);

export const PushSubscription =
  mongoose.models.PushSubscription ||
  mongoose.model('PushSubscription', pushSubscriptionSchema);
export default PushSubscription;
