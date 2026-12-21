import mongoose from 'mongoose';

const storedFileSchema = new mongoose.Schema(
  {
    fileId: { type: String, required: true, unique: true, index: true },
    ownerEmail: { type: String, default: '', lowercase: true, trim: true, index: true },
    kind: {
      type: String,
      enum: ['attachment', 'licence', 'signature', 'photo', 'report'],
      required: true,
    },
    filename: { type: String, default: 'file' },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    isPublic: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const StoredFile =
  mongoose.models.StoredFile || mongoose.model('StoredFile', storedFileSchema);
export default StoredFile;
