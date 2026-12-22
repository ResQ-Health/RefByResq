import mongoose from 'mongoose';

export const DEFAULT_NOTICE_PREFS = {
  critical_result: { push: true, sms: true, email: true },
  result_ready: { push: true, sms: false, email: true },
  paid: { push: true, sms: false, email: true },
  booked: { push: true, sms: false, email: true },
  booking_changed: { push: true, sms: true, email: true },
  link_opened: { push: false, sms: false, email: false },
  licence: { push: true, sms: false, email: true },
};

const notificationPrefsSchema = new mongoose.Schema(
  {
    doctorEmail: { type: String, required: true, unique: true, lowercase: true, trim: true },
    prefs: { type: mongoose.Schema.Types.Mixed, default: () => structuredClone(DEFAULT_NOTICE_PREFS) },
  },
  { timestamps: true }
);

export const NotificationPrefs =
  mongoose.models.NotificationPrefs ||
  mongoose.model('NotificationPrefs', notificationPrefsSchema);
export default NotificationPrefs;
