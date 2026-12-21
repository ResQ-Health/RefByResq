import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    kind: {
      type: String,
      enum: [
        'critical_result',
        'result_ready',
        'paid',
        'booked',
        'booking_changed',
        'link_opened',
        'licence',
        'system',
      ],
      default: 'system',
    },
    at: { type: Date, default: Date.now, index: true },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    path: { type: String, default: '' },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const Notification =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
export default Notification;
