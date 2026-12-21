import mongoose from 'mongoose';

const draftSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, trim: true },
    clinicianEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    title: { type: String, default: '', trim: true },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      index: { expires: 0 },
    },
  },
  { timestamps: true }
);

draftSchema.index({ clinicianEmail: 1, id: 1 }, { unique: true });

export const Draft = mongoose.models.Draft || mongoose.model('Draft', draftSchema);
export default Draft;
