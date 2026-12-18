// What the connected backend can do. The live referral server has none of the Phase 3
// routes yet; set VITE_PHASE3_API=1 once it ships them. Preview data always has them.
import { env } from './env';

// In mock mode everything is on, unless a live-simulation test build asks for the real switches.
const on = (flag: string | undefined) => (env.dataMode === 'mock' && import.meta.env.VITE_SIM_LIVE !== '1') || flag === '1';

export const features = {
  /** Multi-scan, server drafts, send/resend link, edit, cancel, licence and signature uploads. */
  phase3Api: on(import.meta.env.VITE_PHASE3_API),
  /** GET /centres, GET /centres/:id/slots and POST /referrals/:id/book (Phase 4 proxy). Set VITE_BOOKING_API=1. */
  /** Results, acknowledgements, notifications and push (Phase 5). Set VITE_RESULTS_API=1. */
  resultsApi: on(import.meta.env.VITE_RESULTS_API),
  /** Sessions, contact and password changes, data export, deletion, support tickets (Phase 6). Set VITE_ACCOUNT_API=1. */
  accountApi: on(import.meta.env.VITE_ACCOUNT_API),
  /** Error reports and usage events to POST /telemetry. Set VITE_TELEMETRY=1. */
  telemetry: on(import.meta.env.VITE_TELEMETRY),
  /** Profile photo, commission earnings and bank details (Phase 7). Set VITE_PHASE7_API=1. */
  phase7Api: on(import.meta.env.VITE_PHASE7_API),
  bookingApi: on(import.meta.env.VITE_BOOKING_API),
} as const;

/** Today's server rejects a referral without a patient email (required in the model). */
export const requireEmail = !features.phase3Api;

/** Scans per referral the server can keep. */
