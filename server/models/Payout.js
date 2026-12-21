import mongoose from 'mongoose';

const payoutSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    amount: { type: Number, required: true },
    status: {
      type: String,
      enum: ['scheduled', 'processing', 'paid', 'failed'],
      default: 'scheduled',
    },
    scheduledFor: { type: Date, required: true },
    paidAt: { type: Date, default: null },
    bankName: { type: String, required: true },
    last4: { type: String, required: true },
    reference: { type: String, default: '' },
    items: { type: Number, default: 0 },
    failureReason: { type: String, default: '' },
  },
  { timestamps: true }
);

export const Payout = mongoose.models.Payout || mongoose.model('Payout', payoutSchema);
export default Payout;
