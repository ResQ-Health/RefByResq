import mongoose from 'mongoose';

const resultReportSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    referralId: { type: String, required: true, index: true },
    doctorEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    patientName: { type: String, required: true, trim: true },
    scanLabel: { type: String, required: true, trim: true },
    facilityName: { type: String, required: true, trim: true },
    radiologist: { type: String, default: '' },
    status: { type: String, enum: ['final'], default: 'final' },
    receivedAt: { type: Date, default: Date.now },
    examDate: { type: String, default: '' },
    impression: { type: String, default: '' },
    critical: { type: Boolean, default: false },
    criticalNote: { type: String, default: '' },
    fileId: { type: String, default: '' },
    externalPdfUrl: { type: String, default: '' },
    readAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    acknowledgedAt: { type: Date, default: null },
    acknowledgeNote: { type: String, default: '' },
    sharedAt: { type: Date, default: null },
    auditOpens: [
      {
        at: { type: Date, default: Date.now },
        by: { type: String, default: '' },
      },
    ],
  },
  { timestamps: true }
);

export const ResultReport =
  mongoose.models.ResultReport || mongoose.model('ResultReport', resultReportSchema);
export default ResultReport;
