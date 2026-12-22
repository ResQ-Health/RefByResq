import mongoose from 'mongoose';

const referralSchema = new mongoose.Schema(
  {
    referralId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    referralToken: {
      type: String,
      index: true,
      sparse: true,
    },
    idempotencyKey: {
      type: String,
      index: true,
      sparse: true,
    },
    doctorEmail: {
      type: String,
      required: true,
      index: true,
      lowercase: true,
      trim: true,
    },
    doctorName: {
      type: String,
      default: '',
      trim: true,
    },
    doctorSpecialty: {
      type: String,
      default: 'Consultant Specialist',
    },
    doctorPractice: {
      type: String,
      default: 'ResQ Medical Center',
    },
    patientName: {
      type: String,
      required: true,
      trim: true,
    },
    patientEmail: {
      type: String,
      default: '',
      index: true,
      lowercase: true,
      trim: true,
    },
    patientPhone: {
      type: String,
      default: '',
      trim: true,
    },
    patientGender: {
      type: String,
      default: '',
    },
    patientDob: {
      type: String,
      default: '',
    },
    patientAddress: {
      type: String,
      default: '',
    },
    scanType: {
      type: String,
      required: true,
      trim: true,
    },
    bodyPart: {
      type: String,
      required: true,
      trim: true,
    },
    bodyParts: {
      type: [String],
      default: undefined,
    },
    contrastOption: {
      type: String,
      default: 'Not Specified',
    },
    clinicalNote: {
      type: String,
      default: '',
    },
    clinicalQuestion: {
      type: String,
      default: '',
    },
    relevantHistory: {
      type: String,
      default: '',
    },
    safety: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
    safetyNote: {
      type: String,
      default: '',
    },
    caregiver: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    attachments: {
      type: [
        {
          id: String,
          name: String,
          size: Number,
          mime: String,
        },
      ],
      default: undefined,
    },
    priority: {
      type: String,
      enum: ['Routine', 'Urgent', 'Emergency'],
      default: 'Routine',
    },
    facilityId: {
      type: String,
      default: '',
    },
    providerId: {
      type: String,
      default: 'CWZDBt9Xmv',
    },
    serviceId: {
      type: String,
      default: 'P7S_Vf3fBt',
    },
    services: {
      type: [
        {
          serviceId: String,
          name: String,
          bodyPart: String,
          price: Number,
        },
      ],
      default: undefined,
    },
    facilityName: {
      type: String,
      default: 'Patient Choice (Open Referral)',
    },
    facilityAddress: {
      type: String,
      default: '',
    },
    facilityPrice: {
      type: Number,
      default: 0,
    },
    slot: {
      date: { type: String, default: '' },
      time: { type: String, default: '' },
      display: { type: String, default: '' },
    },
    status: {
      type: String,
      enum: [
        'Submitted',
        'Booking in Progress',
        'Confirmed',
        'Completed',
        'Report Ready',
        'Expired',
        'Paid',
        'Cancelled',
      ],
      default: 'Submitted',
    },
    paymentStatus: {
      type: String,
      enum: ['Pending', 'Paid'],
      default: 'Pending',
    },
    paymentDetails: {
      method: { type: String, default: '' },
      reference: { type: String, default: '' },
      paidAt: { type: Date },
    },
    referralLink: {
      type: String,
      default: '',
    },
    link: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
    bookingEvents: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined,
    },
    centreRequest: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelReason: {
      type: String,
      default: '',
    },
    editedAt: {
      type: Date,
      default: null,
    },
    patientAppointmentId: {
      type: String,
      default: '',
    },
    patientSyncStatus: {
      type: String,
      enum: ['Pending', 'Synced', 'Failed'],
      default: 'Pending',
    },
    patientSyncError: {
      type: String,
      default: '',
    },
    clinicianAppointmentId: {
      type: String,
      default: '',
    },
    clinicianSyncStatus: {
      type: String,
      enum: ['Pending', 'Synced', 'Failed'],
      default: 'Pending',
    },
    clinicianSyncError: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
    strict: false,
  }
);

export const Referral =
  mongoose.models.Referral || mongoose.model('Referral', referralSchema);
export default Referral;
