import mongoose from 'mongoose';

const bankAccountSchema = new mongoose.Schema(
  {
    doctorEmail: { type: String, required: true, unique: true, lowercase: true, trim: true },
    bankCode: { type: String, required: true },
    bankName: { type: String, required: true },
    accountName: { type: String, required: true },
    accountNumberEncrypted: { type: String, required: true },
    last4: { type: String, required: true },
  },
  { timestamps: true }
);

export const BankAccount =
  mongoose.models.BankAccount || mongoose.model('BankAccount', bankAccountSchema);
export default BankAccount;
