import mongoose from 'mongoose';

const supportTicketSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    category: {
      type: String,
      enum: ['referral', 'booking', 'payment', 'result', 'account', 'app', 'other'],
      required: true,
    },
    subject: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    referralId: { type: String, default: '' },
    app: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['open', 'waiting_on_you', 'resolved'],
      default: 'open',
    },
  },
  { timestamps: true }
);

export const SupportTicket =
  mongoose.models.SupportTicket || mongoose.model('SupportTicket', supportTicketSchema);
export default SupportTicket;
