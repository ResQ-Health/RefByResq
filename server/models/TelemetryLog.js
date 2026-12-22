import mongoose from 'mongoose';

const telemetryLogSchema = new mongoose.Schema(
  {
    errors: { type: [mongoose.Schema.Types.Mixed], default: [] },
    events: { type: [mongoose.Schema.Types.Mixed], default: [] },
    receivedAt: {
      type: Date,
      default: Date.now,
      index: { expires: 30 * 24 * 60 * 60 },
    },
  },
  { timestamps: false, suppressReservedKeysWarning: true }
);

export const TelemetryLog =
  mongoose.models.TelemetryLog || mongoose.model('TelemetryLog', telemetryLogSchema);
export default TelemetryLog;
