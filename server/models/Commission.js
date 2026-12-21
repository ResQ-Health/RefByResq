import mongoose from 'mongoose';

const commissionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    referralId: { type: String, required: true, unique: true, index: true },
    patientName: { type: String, required: true },
    scan: { type: String, required: true },
    centre: { type: String, required: true },
    scanAmount: { type: Number, required: true },
    amount: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'available', 'paid', 'reversed'],
      default: 'pending',
    },
    paidAt: { type: Date, default: null },
    payoutId: { type: String, default: '' },
  },
  { timestamps: true }
);

export const Commission =
  mongoose.models.Commission || mongoose.model('Commission', commissionSchema);
export default Commission;
