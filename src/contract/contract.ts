/**
 * ResQ Doctor App: frontend ↔ backend contract
 * ============================================================================
 * Read from: ResQ-Health/referral-system @ 42ae74e (15 Dec 2026)
 *            ResQ-Health/Resq-client     @ 4c357db (core API shapes only)
 *
 * The rule for the redesign: every screen reads and writes through the types
 * and endpoints in this file. Anything not listed here does not reach the
 * backend. If a new screen needs something that is not here, it is added
 * here first, marked `status: 'proposed'`, and agreed with the backend.
 *
 * Status of each endpoint:
 *   live      exists in referral-system and the current UI calls it
 *   unused    exists in referral-system, the current UI does not call it
 *   core      exists on the ResQ core API (server-16pz), not called by this app
 *   proposed  does not exist yet; needed for the redesign
 *
 * Backend stack (for reference): Express 5 (plain JS), MongoDB/Mongoose,
 * Redis (OTP cache), JWT (7 days), Firebase Admin (Google), Twilio Verify
 * (SMS), Nodemailer (email). Deployed on Vercel: /api/* → api/index.js.
 * Frontend stack: React 19, TypeScript ~6.0, Vite 8, React Router 7
 * (installed, not used: routing is hand-rolled on window.history today).
 */

/* ───────────────────────────── 0. Transport ───────────────────────────── */

/** `VITE_API_BASE_URL`, default `/api` (same origin on Vercel). */
export const API_BASE_DEFAULT = '/api';

/**
 * Auth: `Authorization: Bearer <token>`.
 * The token is the referral server's own JWT (HS256, 7 days), payload below.
 * `protect` middleware also accepts a raw Firebase ID token as a fallback.
 * There is no refresh token and no server-side logout: sign-out is local only.
 */
export interface ClinicianJwtPayload {
  userId: string;
  id: string; // Mongo _id
  email: string;
  role: 'clinician';
  user_type: 'Clinician';
  iat: number;
  exp: number; // iat + 7d
}

/** Every response carries `success`. Errors also carry `message`. */
export interface ApiOk {
  success: true;
  message?: string;
}

/**
 * Machine-readable error codes the server returns in `error`.
 * The UI must branch on these, never on `message` text.
 */
export type AuthErrorCode =
  | 'wrong' //       400  wrong code; see `left`
  | 'expired' //     400  code expired or never sent
  | 'locked' //      429  too many wrong codes; see `until`, `repeat`
  | 'cooldown' //    429  resend too soon; see `until`
  | 'resends' //     429  resend limit (3) used up
  | 'pwlocked' //    429  5 wrong passwords, 15 min pause; see `until`
  | 'regexpired' //  401  setupToken missing/expired (20 min)
  | 'emailTaken' //  409
  | 'phoneTaken'; // 409

export interface ApiError {
  success: false;
  message: string;
  error?: AuthErrorCode;
  /** Epoch ms when a lock or cooldown ends. */
  until?: number;
  /** Tries left before a lock. */
  left?: number;
  /** True when this is a repeat lock (15 min instead of 5). */
  repeat?: boolean;
}

/**
 * HTTP statuses the UI must handle on every call:
 * 400 validation, 401 no/expired token (→ sign out), 403 not a clinician,
 * 404 not found, 409 conflict, 429 rate limited, 500 server, 503 SMS down.
 * Network failure / offline is handled by the client (see §9).
 */
export type HttpStatusHandled = 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503;

/** Limits enforced by the server, so the UI can show them up front. */
export const AUTH_LIMITS = {
  otpLength: 6,
  otpTtlMinutes: 10,
  resendCooldownSeconds: 30,
  maxResends: 3,
  maxWrongCodes: 5,
  firstLockMinutes: 5,
  repeatLockMinutes: 15,
  maxWrongPasswords: 5,
  passwordLockMinutes: 15,
  passwordMin: 8,
  passwordMax: 128,
  setupTokenMinutes: 20,
  resetTokenMinutes: 10,
  handoffCodeSeconds: 60,
  sessionDays: 7,
} as const;

/* ───────────────────────────── 1. Domain types ─────────────────────────── */

export type UserType = 'Clinician' | 'DiagnosticProvider' | 'Patient';

/**
 * The clinician as every auth endpoint returns it (`formatUserResponse`).
 * The server sends each field twice (camelCase and snake_case). The new
 * client reads camelCase only; the snake_case copies are listed so nothing
 * is mistaken for a different field.
 */
export interface Clinician {
  id: string;
  email: string;
  user_type: 'Clinician';
  fullname: string;
  specialty: string; // server default 'Consultant Specialist' if empty
  licenseNumber: string;
  phoneNumber: string; // E.164 when set through phone auth
  practiceName: string; // server default 'ResQ Medical Center' if empty
  practiceAddress: string;
  practiceStatus: string; // free text today; UI shows 'Online' by default
  isVerified: boolean;
  email_verified: boolean;
  authProvider: 'local' | 'google';
  /** Duplicates, same values: */
  full_name: string;
  license_number: string;
  phone_number: string;
  practice_name: string;
  practice_address: string;
  practice_status: string;
}
/** Not returned by the server; comes from Firebase on Google sign-in only. */
export interface ClinicianClientExtras {
  photoURL?: string;
}

export type Priority = 'Routine' | 'Urgent' | 'Emergency';

/** Server enum (Referral model). 'Paid' exists but the server never sets it. */
export type ReferralStatus =
  | 'Submitted' //           open referral, patient chooses the centre
  | 'Booking in Progress' // centre and slot chosen, awaiting payment
  | 'Confirmed' //           paid
  | 'Completed' //           set by the clinician-book proxy when the CENTRE BOOKING succeeds (not when the scan is done)
  | 'Report Ready' //        no code path sets this today
  | 'Expired' //             no code path sets this today
  | 'Paid'
  | 'Cancelled'; //          proposed (Phase 3): POST /referrals/:id/cancel
/** Client-only statuses the current UI invents; the server never returns them. */
export type ClientOnlyStatus = 'Draft' | 'Pending' | 'Accepted';

export type PaymentStatus = 'Pending' | 'Paid';
export type SyncStatus = 'Pending' | 'Synced' | 'Failed';
export type ContrastOption = 'With Contrast' | 'Without Contrast' | 'Not Specified';

/** A booking slot as stored on a referral. All strings, no time zone. */
export interface Slot {
  date: string; // 'YYYY-MM-DD' (also accepted: anything Date can parse)
  time: string; // 'hh:mm AM'
  display: string; // free text, e.g. 'Tue 16 Dec at 10:00 AM'
}

/** A referral exactly as GET/POST /referrals return it (Mongo document, lean). */
export interface Referral {
  _id: string;
  referralId: string; // 'REF-YYYYMMDD-NNNNN'
  doctorEmail: string;
  doctorName: string;
  doctorSpecialty: string;
  doctorPractice: string;
  patientName: string;
  patientEmail: string; // required by the model: '' is rejected (Mongoose treats an empty string as missing), so create needs an email today
  patientPhone: string;
  patientGender: string;
  patientDob: string; // free text, format not enforced
  patientAddress: string;
  scanType: string; // catalog name, e.g. 'MRI Scan (Magnetic Resonance Imaging)'
  bodyPart: string; // catalog name
  contrastOption: ContrastOption | string;
  clinicalNote: string;
  priority: Priority;
  facilityId: string;
  providerId: string; // core API provider id; server falls back to a fixed test id
  serviceId: string; //  core API service id;  server falls back to a fixed test id
  facilityName: string; // 'Patient Choice (Open Referral)' when none chosen
  facilityAddress: string;
  facilityPrice: number; // naira
  slot: Slot;
  status: ReferralStatus;
  paymentStatus: PaymentStatus;
  paymentDetails?: { method: string; reference: string; paidAt?: string };
  referralLink: string; // `${PATIENT_PORTAL_URL}/?referralId=…`, set by the server
  patientAppointmentId: string;
  patientSyncStatus: SyncStatus;
  patientSyncError: string;
  clinicianAppointmentId: string;
  clinicianSyncStatus: SyncStatus;
  clinicianSyncError: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

export interface ClinicalCatalog {
  scanTypes: string[]; // 8 today
  bodyParts: string[]; // 67 today
  contrastOptions: ContrastOption[];
  /** Proposed: how many body parts one referral may ask for, by scan type name (e.g. CT 4). Set by ResQ, so a limit
   *  changes without an app release. Missing: the app uses its built-in limits (refer/model.ts BODY_PART_LIMITS). */
  bodyPartLimits?: Record<string, number>;
  /** Proposed (decision O30): ResQ-owned screening questions as data, so a new question needs no app release.
   *  The app shows each question whose `appliesTo` matches a chosen scan; answers stay optional. Until the server
   *  sends this, the app uses its built-in set (refer/model.ts). */
  screeningQuestions?: ScreeningQuestion[];
}

/** Proposed. Signed off by ResQ's clinical lead; a provider may add its own per service (Service.screening_questions). */
export interface ScreeningQuestion {
  id: string; // stable key the answer is stored under, e.g. 'pacemaker'
  text: string; // 'Pacemaker or other implanted device?'
  caution?: string; // shown when answered yes: 'Tell the centre before booking.'
  appliesTo: {
    modality?: string[]; // 'MRI', 'CT', 'X-Ray', … (matches Service.modality)
    contrast?: boolean; // only when the scan uses contrast
    sex?: 'Female' | 'Male';
    ageMin?: number;
    ageMax?: number;
  };
}

/** One patient from the lookup. `dob` is reformatted to MM/DD/YYYY when stored as ISO. */
export interface PatientMatch {
  id: string;
  fullName: string;
  gender: string; // 'Male' | 'Female' | '' (capitalised by the server)
  dob: string;
  email: string;
  phone: string;
  address: string;
  source: 'user_account' | 'previous_referral';
}

/** One row of GET /patients. */
export interface PatientDirectoryEntry {
  id: string;
  name: string;
  email: string;
  gender: string; // 'Not specified' when empty
  dob: string;
  phone: string;
  address: string;
  createdRelative: string; // always 'Registered'
  createdDate: string; // en-GB date string or 'On file'
  initials: string;
}

/**
 * An appointment from GET /referrals/clinician-appointments. It merges three
 * sources (core API, shared `appointments` collection, local referrals), so
 * most fields are optional. `source` says where it came from.
 */
export interface ClinicianAppointment {
  _id?: string;
  id: string;
  appointmentId?: string;
  referralId?: string;
  patientName: string;
  patientEmail?: string;
  patientPhone?: string;
  scanType: string;
  bodyPart?: string;
  facilityName: string;
  facilityAddress?: string;
  facilityPrice?: number;
  slot: Slot;
  date: string;
  start_time: string;
  end_time?: string;
  status: string;
  paymentStatus: PaymentStatus | string;
  createdAt: string;
  source?: 'appointments_db' | 'referral_db'; // absent when from the core API, whose items are passed through unchecked
  // Note: referral_db items with no slot get `date` = creation day and empty times; they are not visits.
}

/* ───────────────────────────── 2. Auth endpoints ───────────────────────── */

export type AuthSession = ApiOk & { token: string; user: Clinician };
export type NeedsSetup = ApiOk & {
  needsSetup: true;
  setupToken: string; // 20 min, single purpose
  email?: string;
  phoneNumber?: string;
};
export type SignedIn = AuthSession & { needsSetup: false };
export type ResendInfo = { resendAt: number; resendsLeft: number };

export interface AuthEndpoints {
  /** live. Legacy email sign-up: creates/updates an unverified clinician, emails a code. */
  'POST /auth/register': {
    status: 'live';
    auth: false;
    body: {
      email: string;
      fullname?: string;
      licenseNumber?: string;
      phoneNumber?: string;
      specialty?: string;
      practiceName?: string;
      practiceAddress?: string;
      password?: string;
    };
    res: ApiOk & { email: string };
    errors: 400 | 403 | 500;
  };
  /** live. Confirms the email code from /register or a login that needs verification. */
  'POST /auth/verify-code': {
    status: 'live';
    auth: false;
    body: { email: string; code: string };
    res: AuthSession;
    errors: 400 /* wrong|expired */ | 403 | 429 /* locked */ | 500;
  };
  /** live. Purpose 'reset' only sends if the account exists. */
  'POST /auth/resend-code': {
    status: 'live';
    auth: false;
    body: { email: string; purpose?: 'auth' | 'reset' };
    res: ApiOk & { email: string } & ResendInfo;
    errors: 400 | 403 | 429 /* locked|cooldown|resends */ | 500;
  };
  /** live (current UI sends `email`). `identifier` may be an email or a phone number. */
  'POST /auth/login': {
    status: 'live';
    auth: false;
    body: { identifier?: string; email?: string; password: string };
    res: SignedInOrVerify;
    errors: 400 | 401 /* see `left` */ | 403 | 429 /* pwlocked */ | 500;
  };
  /** live. Firebase popup → ID token. Creates the clinician if new. */
  'POST /auth/google': {
    status: 'live';
    auth: false;
    body: { idToken: string; email?: string; fullname?: string };
    res: AuthSession;
    errors: 400 | 401 | 403 | 500;
  };
  /** unused. Passwordless email: send a code. */
  'POST /auth/email-otp/send': {
    status: 'unused';
    auth: false;
    body: { email: string; purpose?: 'auth' | 'reset' };
    res: ApiOk & { email: string } & ResendInfo;
    errors: 400 | 403 | 429 /* locked */ | 500;
  };
  /** unused. Existing named account → session; new → setupToken; reset → resetToken. */
  'POST /auth/email-otp/verify': {
    status: 'unused';
    auth: false;
    body: { email: string; code: string; purpose?: 'auth' | 'reset' };
    res: SignedIn | NeedsSetup | (ApiOk & { resetToken: string; email: string });
    errors: 400 /* wrong|expired */ | 403 | 429 /* locked */ | 500;
  };
  /** unused. Twilio Verify, SMS only (no WhatsApp). Nigerian 0… and 234… numbers are normalised. */
  'POST /auth/phone-otp/send': {
    status: 'unused';
    auth: false;
    body: { phoneNumber: string; purpose?: 'auth' | 'reset'; isResend?: boolean };
    res: ApiOk & { phoneNumber: string } & ResendInfo;
    errors: 400 | 403 | 429 /* locked|cooldown|resends */ | 500 | 503 /* SMS unavailable */;
  };
  /** unused. Same outcomes as email-otp/verify. */
  'POST /auth/phone-otp/verify': {
    status: 'unused';
    auth: false;
    body: { phoneNumber: string; code: string; purpose?: 'auth' | 'reset' };
    res: SignedIn | NeedsSetup | (ApiOk & { resetToken: string; phoneNumber: string });
    errors: 400 /* wrong|expired */ | 403 | 429 /* locked */ | 500 | 503;
  };
  /**
   * unused. Creates the clinician after a verified code.
   * Phone route: email is required here (server rule). Email route: phone optional.
   * Names need 2+ characters each. Licence and issuing body optional.
   * Does NOT take specialty, practice name or address: those default and are
   * edited later through PUT /auth/profile.
   */
  'POST /auth/complete-setup': {
    status: 'unused';
    auth: false;
    body: {
      setupToken: string;
      firstName: string;
      lastName: string;
      email?: string;
      phoneNumber?: string;
      licenseNumber?: string;
      issuingBody?: string; // stored in metadata.licenseIssuingBody, never returned
      password?: string;
    };
    res: AuthSession;
    errors: 400 | 401 /* regexpired */ | 403 | 409 /* emailTaken|phoneTaken */ | 500;
  };
  /** unused. After a reset code; signs the user in. */
  'POST /auth/reset-password': {
    status: 'unused';
    auth: false;
    body: { resetToken: string; newPassword: string };
    res: AuthSession;
    errors: 400 | 401 | 404 | 500;
  };
  /** unused here (the website calls it). 60 s single-use code for another origin. */
  'POST /auth/handoff-code': {
    status: 'unused';
    auth: true;
    body: Record<string, never>;
    res: ApiOk & { code: string; expiresIn: 60 };
    errors: 401 | 403 | 500;
  };
  /** live. App opens at /auth/handoff?code=… from the website. */
  'POST /auth/exchange-handoff': {
    status: 'live';
    auth: false;
    body: { code: string };
    res: AuthSession;
    errors: 400 | 401 | 403 | 404 | 500;
  };
  /** unused. The new app calls this on start to confirm the stored token. */
  'GET /auth/me': {
    status: 'unused';
    auth: true;
    body: never;
    res: ApiOk & { user: Clinician };
    errors: 401 | 403 | 500;
  };
  /** live. Email cannot change. Every field optional; camelCase or snake_case accepted. */
  'PUT /auth/profile': {
    status: 'live';
    auth: true;
    body: Partial<
      Pick<
        Clinician,
        'fullname' | 'specialty' | 'licenseNumber' | 'phoneNumber' | 'practiceName' | 'practiceAddress' | 'practiceStatus'
      >
    >;
    res: ApiOk & { user: Clinician };
    errors: 401 | 404 | 500;
  };
}
type SignedInOrVerify =
  | (ApiOk & { requiresVerification: false; token: string; user: Clinician })
  | (ApiOk & { requiresVerification: true; email: string }); // email not yet verified → code sent

/* ─────────────────────────── 3. Clinical catalog ───────────────────────── */

export interface CatalogEndpoints {
  /** live. Public. Never errors: falls back to built-in lists (adds `source: 'fallback'`). */
  'GET /clinical/catalog': {
    status: 'live';
    auth: false;
    body: never;
    res: ApiOk & ClinicalCatalog & { count?: { scanTypes: number; bodyParts: number }; source?: 'fallback' };
    errors: never;
  };
  'GET /clinical/scan-types': { status: 'unused'; auth: false; body: never; res: ApiOk & { scanTypes: string[] }; errors: never };
  'GET /clinical/body-parts': { status: 'unused'; auth: false; body: never; res: ApiOk & { bodyParts: string[] }; errors: never };
  'GET /clinical/contrast-options': { status: 'unused'; auth: false; body: never; res: ApiOk & { contrastOptions: ContrastOption[] }; errors: never };
  /** Admin action exposed to every signed-in clinician. Not for the app. */
  'POST /clinical/seed': { status: 'unused'; auth: true; body: Record<string, never>; res: ApiOk; errors: 401 | 500 };
}

/* ───────────────────────────── 4. Referrals ────────────────────────────── */

/**
 * Body of POST /referrals. Only patientName, scanType, bodyPart are required.
 * The server fills doctor fields from the token when absent, sets
 * referralLink itself, and decides status:
 *   facilityName set and ≠ 'Patient Choice (Open Referral)' → 'Booking in Progress'
 *   otherwise → 'Submitted'
 * With facility + slot.date it books on the core API (clinician endpoint,
 * then patient endpoint as fallback). Without, it syncs as an open referral.
 * If patientEmail is set, the patient is emailed the referral link.
 */
export interface CreateReferralBody {
  referralId?: string; // client may supply; server generates if absent
  patientName: string;
  patientEmail?: string;
  patientPhone?: string;
  patientGender?: string;
  patientDob?: string;
  patientAddress?: string;
  patientId?: string; // core API patient id, forwarded on direct booking
  scanType: string;
  bodyPart: string;
  contrastOption?: ContrastOption;
  clinicalNote?: string;
  notes?: string; // alias of clinicalNote
  priority?: Priority; // current UI never sends it → always 'Routine'
  facilityId?: string;
  providerId?: string;
  serviceId?: string;
  /** Proposed: one core service per body part (or one combined service), all at the same centre and visit.
   *  `serviceId` stays the first, which is all today's server reads. */
  serviceIds?: string[];
  facilityName?: string;
  facilityAddress?: string;
  facilityPrice?: number; // the visit's total: the sum of the services
  slot?: Slot;
  formData?: Record<string, unknown>; // merged into the core API booking
  /** Accepted but should not be sent: the server derives these. */
  doctorEmail?: string;
  doctorName?: string;
  doctorSpecialty?: string;
  doctorPractice?: string;
  status?: ReferralStatus;
}

export interface ReferralEndpoints {
  /** live. 201. Sync with the core API happens inside this call (can be slow). */
  'POST /referrals': {
    status: 'live';
    auth: true;
    body: CreateReferralBody;
    res: ApiOk & { referral: Referral };
    errors: 400 | 401 | 403 | 500;
  };
  /**
   * live. Always scoped to the token's clinician (doctorEmail query is ignored
   * when a token is present). Also flips referrals to Confirmed/Paid when the
   * linked core appointment is paid. No pagination: returns everything.
   */
  'GET /referrals': {
    status: 'live';
    auth: true;
    query: { patientEmail?: string; search?: string };
    body: never;
    res: ApiOk & { count: number; uniquePatientCount: number; referrals: Referral[] };
    errors: 401 | 403 | 500;
  };
  /**
   * live. PUBLIC: anyone with the id gets the full referral, patient details
   * included. Used by the patient checkout page. Accepts referralId or _id.
   */
  'GET /referrals/:id': {
    status: 'live';
    auth: false;
    body: never;
    res: ApiOk & { referral: Referral };
    errors: 404 | 500;
  };
  /**
   * live. PUBLIC and unverified: marks the referral Confirmed + Paid with
   * whatever reference is sent. No payment provider is called. Must not ship
   * as is (finding F2).
   */
  'POST /referrals/:id/pay': {
    status: 'live';
    auth: false;
    body: { paymentMethod?: string; reference?: string };
    res: ApiOk & { referral: Referral };
    errors: 404 | 500;
  };
  /** live (count only, on Overview). Always 200, even on failure. */
  'GET /referrals/clinician-appointments': {
    status: 'live';
    auth: true;
    body: never;
    res: ApiOk & {
      appointments: ClinicianAppointment[];
      count: number;
      fallbackUsed?: boolean;
      syncNotice?: string;
      raw?: unknown; // core API raw payload; do not render
    };
    errors: 401 | 403;
  };
}

/* ───────────────────────────── 5. Patients ─────────────────────────────── */

export interface PatientEndpoints {
  /**
   * live. Users first, then earlier referrals. 200 with found:false when none.
   * Also accepted as POST /patients/lookup with body { email } (same handler).
   */
  'GET /patients/lookup': {
    status: 'live';
    auth: true;
    query: { email: string };
    body: never;
    res: ApiOk & ({ found: true; patient: PatientMatch } | { found: false; message: string });
    errors: 400 | 401 | 403 | 500;
  };
  /**
   * live. Returns up to 500 patient accounts on the WHOLE platform plus every
   * patient from every clinician's referrals. Not scoped to the clinician.
   */
  'GET /patients': {
    status: 'live';
    auth: true;
    body: never;
    res: ApiOk & { patients: PatientDirectoryEntry[]; count: number };
    errors: 401 | 403 | 500;
  };
}

/* ─────────────────────── 6. Appointments proxy (server) ───────────────────── */

export interface AppointmentEndpoints {
  /** Same handler as /referrals/clinician-appointments. Also at /api/appointments/clinician. */
  'GET /v1/appointments/clinician': {
    status: 'unused';
    auth: true;
    body: never;
    res: ReferralEndpoints['GET /referrals/clinician-appointments']['res'];
    errors: 401 | 403;
  };
  /**
   * Not protected (no `protect`), forwards whatever Authorization it gets to
   * the core API, and marks the matching referral 'Completed'. The app should
   * not call it; booking goes through POST /referrals.
   * Alias: POST /v1/appointments/clinician-book. Both also under /api/appointments/.
   */
  'POST /v1/appointments/clinician/book': {
    status: 'unused';
    auth: false;
    body: {
      providerId?: string;
      serviceId?: string;
      date?: string;
      start_time?: string;
      end_time?: string;
      patientEmail?: string;
      patientId?: string;
      patientName?: string;
      patientPhone?: string;
      notes?: string;
      formData?: Record<string, unknown>;
      referralId?: string;
    };
    res: unknown; // core API response passed through
    errors: 400 | 500;
  };
  /** Patient side; not for this app. */
  'GET /v1/appointments/patient': { status: 'unused'; auth: false; body: never; res: unknown; errors: 500 };
  /** Health check. */
  'GET /health': {
    status: 'unused';
    auth: false;
    body: never;
    res: { status: 'online'; service: string; environment: string; database: string; hasMongoUri: boolean; timestamp: string };
    errors: never;
  };
}

/* ─────────────────── 7. Core ResQ API (server-16pz) the app needs ─────────────────── */
/**
 * Base: `{CORE_API}` = https://server-16pz.onrender.com (per Resq-client).
 * The doctor app does not call these today. The facility marketplace is
 * hard-coded instead (SAMPLE_FACILITIES, fixed slot list, fixed prices).
 * Shapes below are from Resq-client's types, not from the core server code.
 * Decision needed: call these directly from the app, or proxy them through
 * the referral server (keeps one origin and one token).
 */
export interface CoreProvider {
  id: string;
  _id?: string;
  provider_name: string;
  work_phone?: string;
  address?: { street?: string; city?: string; state?: string; country?: string; postal_code?: string };
  ratings?: { average: number; count: number };
  logo?: string | null;
  banner_image_url?: string | null;
}
export interface CoreService {
  id: string;
  _id?: string;
  provider_id: string;
  category: 'scans' | 'tests' | 'consultation';
  service_type: string;
  modality: string | null;
  name: string;
  description: string;
  body_part?: string | null;
  procedure_details?: { contrast?: string; laterality?: string; fasting_required?: boolean; views?: number };
  price: number;
  currency: string;
  duration: number; // minutes
  preparation?: string;
  requirements?: string[];
  report_turnaround?: { min: number; max: number; unit: string };
  is_available?: boolean;
}
export interface CoreAvailabilityDay {
  date: string; // 'YYYY-MM-DD'
  times: string[]; // 'hh:mm AM'
  service?: string;
}
export interface CoreEndpoints {
  'GET {CORE}/v1/providers/all': {
    status: 'core';
    auth: false;
    query: { page?: number; limit?: number; search?: string };
    body: never;
    res: ApiOk & { count: number; total: number; pagination: { page: number; limit: number; pages: number }; data: CoreProvider[] };
    errors: 500;
  };
  'GET {CORE}/v1/services/provider/:providerId': {
    status: 'core';
    auth: false;
    body: never;
    res: ApiOk & { data: CoreService[] }; // envelope to confirm against the server
    errors: 404 | 500;
  };
  'GET {CORE}/v1/providers/:providerId/availability': {
    status: 'core';
    auth: false;
    query: { service?: string; month?: number; year?: number };
    body: never;
    res: ApiOk & { data: CoreAvailabilityDay[] };
    errors: 404 | 500;
  };
  /** Paystack. Patient checkout should use this instead of POST /referrals/:id/pay. */
  'POST {CORE}/v1/payments/initialize': {
    status: 'core';
    auth: true; // patient token on the core API
    body: { appointmentId: string; callback_url?: string; amount?: number };
    res: ApiOk & { data: { authorization_url: string; reference: string } }; // to confirm
    errors: 400 | 401 | 500;
  };
}

/* ─────────────────────── 8. Proposed (needed by the redesign) ─────────────────────── */

export interface ProposedEndpoints {
  /* resend-link, cancel and drafts moved to Phase3Endpoints (send-link, cancel, /drafts). */
  /* attachments moved to Phase3Endpoints (POST /attachments). */
  /* reports moved to Phase5Endpoints (§9d). */
  /* notifications and push moved to Phase5Endpoints (§9d). */
  /* server sign-out and support tickets moved to Phase6Endpoints (§9e). */
}

export interface ReferralEvent {
  at: string; // ISO
  type: 'created' | 'link_sent' | 'link_opened' | 'booked' | 'paid' | 'attended' | 'report_ready' | 'cancelled' | 'expired';
  note?: string;
}
export interface DiagnosticReport {
  id: string;
  referralId: string;
  status: 'Finalized';
  modality: string;
  bodyPart: string;
  facilityName: string;
  radiologist?: string;
  examDate: string;
  finalizedAt?: string;
  fileUrl?: string; // signed PDF from the provider
  impression?: string[];
  findings?: string[];
}
export interface AppNotification {
  id: string;
  at: string;
  kind: 'paid' | 'booked' | 'report_ready' | 'expiring' | 'system';
  title: string;
  body: string;
  referralId?: string;
  read: boolean;
}

/* ─────────────────────────── 9. Client-side state ─────────────────────────── */

/**
 * Keys the current app writes. The new app keeps the token key so the
 * website handoff and existing sessions keep working, and drops the rest.
 */
export const STORAGE_KEYS = {
  token: 'resq_token', // localStorage. Keep.
  user: 'resq_user', // localStorage, JSON Clinician. Keep as cache; refresh from /auth/me.
  drafts: (email: string) => `resq_referral_drafts_${email.toLowerCase().trim()}`, // localStorage. Migrate to server drafts.
} as const;

/** Draft shape the current app stores. Kept so existing drafts can be migrated. */
export interface ReferralDraft {
  id: string;
  savedAt: string;
  savedAtDisplay: string;
  step: 'patient-info' | 'scan-details';
  workflowType: 'existing' | 'new';
  selectedPatientId?: string | null;
  formData: {
    fullName: string;
    gender: string;
    dob: string;
    email: string;
    phone: string;
    address: string;
    scanType: string;
    bodyPart: string;
    contrastOption?: string;
    clinicalNote: string;
  };
  uploadedFileName?: string;
  existingUserLookupEmail?: string;
}

/** URLs the app must keep answering (links already sent by email or the website). */
export const INBOUND_ROUTES = {
  handoff: '/auth/handoff?code=:code', // from the website
  patientCheckout: ['/patient/referral/:id', '/referral/:id', '/?referralId=:id', '/?ref=:id'], // in emails
  googleHint: '/?auth=google', // from the website
  dashboardDeepLinks: '/clinician/dashboard/{overview|referral|calendar|appointments|patients|payments|reports}/',
} as const;

/** Third parties the browser talks to directly. */
export const BROWSER_THIRD_PARTIES = {
  firebaseAuth: 'Google sign-in popup (VITE_FIREBASE_*); config has hard-coded fallbacks in src/firebase.ts',
  images: 'images.unsplash.com placeholder avatar (remove)',
} as const;

/** Environment variables. */
export const ENV = {
  client: [
    'VITE_API_BASE_URL',
    'VITE_PATIENT_PORTAL_URL',
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_APP_ID',
    'VITE_FIREBASE_MEASUREMENT_ID',
  ],
  server: [
    'MONGODB_URI', 'JWT_SECRET', 'PATIENT_API_BASE_URL', 'PATIENT_PORTAL_URL', 'FRONTEND_URL',
    'LANDING_PAGE_URL', 'CORS_ORIGINS', 'SUPPORT_URL', 'EMAIL_ASSET_BASE_URL',
    'EMAIL_FROM', 'EMAIL_USER', 'EMAIL_PASSWORD', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS',
    'REDIS_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD',
    'FIREBASE_CREDENTIAL', 'FIREBASE_PROJECT_ID', 'FIREBASE_STORAGE_BUCKET',
    'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID',
    'NODE_ENV', 'PORT', 'VERCEL',
  ],
} as const;

/* ─────────────────── 9b. Phase 3: refer properly (proposed) ─────────────────── */

/**
 * Phase 3 adds fields to a referral. They are all optional on the wire so the
 * live server keeps working: Mongoose drops fields it does not know.
 *
 * One referral is one scan type with one or more body parts, at one centre, one visit and one payment (Mo, Dec 17).
 * Another scan type is another referral. `bodyPart` carries the body parts joined with ", " so today's server stores
 * something readable; `bodyParts` is the list. Sides are separate catalog entries ("Knee - left"), so there is no
 * laterality field.
 */
export type SafetyAnswer = 'yes' | 'no' | 'unsure';
export type LinkChannel = 'sms' | 'whatsapp' | 'email';
export type LicenceStatus = 'none' | 'in_review' | 'verified' | 'rejected';


/** Answers keyed by SafetyQuestionId. Only the questions shown for the scans are sent. */
export type SafetyQuestionId =
  | 'pregnant'
  | 'breastfeeding'
  | 'pacemaker'
  | 'metalImplant'
  | 'claustrophobia'
  | 'kidney'
  | 'contrastAllergy'
  | 'diabetesMetformin';
// 'weightOver150' removed Dec 16: centres weigh every patient.

export interface Caregiver {
  name: string;
  phone: string;
  relationship: string;
}


/** Where the patient link stands. Set by the server. */
export interface LinkState {
  sentAt?: string;
  channels: LinkChannel[];
  lastChannel?: LinkChannel;
  resendCount: number;
  /** Earliest time another resend is allowed (server cooldown). */
  nextResendAt?: string;
  openedAt?: string;
  expiresAt?: string;
}

export interface Phase3ReferralFields {
  bodyParts?: string[]; // 1 to the scan type's limit; same scan type and contrast for all
  /** The services booked, one per body part or a combined one, with their prices (sum = facilityPrice). */
  services?: { serviceId: string; name: string; bodyPart: string | null; price: number }[];
  clinicalQuestion?: string; // what the doctor wants the scan to answer
  relevantHistory?: string;
  safety?: Partial<Record<SafetyQuestionId, SafetyAnswer>>;
  safetyNote?: string;
  caregiver?: Caregiver | null;
  linkChannels?: LinkChannel[]; // how to send the link on create
  link?: LinkState;
  attachments?: { id: string; name: string; size: number; mime: string }[];
  cancelledAt?: string;
  cancelReason?: string;
  editedAt?: string;
}

export type ReferralV3 = Referral & Phase3ReferralFields & { bookingEvents?: BookingEvent[]; centreRequest?: Phase4ReferralFields['centreRequest'] };
export type CreateReferralBodyV3 = CreateReferralBody & Phase3ReferralFields & { draftId?: string };

/** Clinician fields Phase 3 adds to /auth/me. */
export interface ClinicianPhase3 {
  licenceStatus?: LicenceStatus;
  licenceNote?: string; // reason when rejected
  licenceIssuingBody?: string;
  signatureUrl?: string; // PNG on the API's own storage, short-lived signed URL
  termsAcceptedVersion?: string;
}

/** Server-side draft (replaces drafts kept in one browser). Content is the app's draft as is. */
export interface ServerDraft {
  id: string;
  updatedAt: string;
  /** Short label for lists, built by the app. No clinical details. */
  title: string;
  data: Record<string, unknown>;
}

export interface Phase3Endpoints {
  /** POST /referrals accepts CreateReferralBodyV3 and an `Idempotency-Key` header (retries never create two), and makes patientEmail optional. Today's server ignores the header, so only the app's busy-button guard stops a double send. */
  'POST /referrals/v3': {
    status: 'proposed';
    auth: true;
    body: CreateReferralBodyV3;
    res: ApiOk & { referral: ReferralV3 };
    errors: 400 | 401 | 403 | 409 | 422;
  };
  /** Edit before the patient books or pays. 409 once booked, paid or cancelled. */
  'PATCH /referrals/:id': {
    status: 'proposed';
    auth: true;
    body: Partial<CreateReferralBodyV3>;
    res: ApiOk & { referral: ReferralV3 };
    errors: 400 | 401 | 403 | 404 | 409;
  };
  'POST /referrals/:id/cancel': {
    status: 'proposed';
    auth: true;
    body: { reason: string };
    res: ApiOk & { referral: ReferralV3 };
    errors: 401 | 403 | 404 | 409;
  };
  'GET /drafts': { status: 'proposed'; auth: true; body: never; res: ApiOk & { drafts: ServerDraft[] }; errors: 401 };
  'PUT /drafts/:id': { status: 'proposed'; auth: true; body: { title: string; data: Record<string, unknown> }; res: ApiOk & { draft: ServerDraft }; errors: 400 | 401 | 413 };
  'DELETE /drafts/:id': { status: 'proposed'; auth: true; body: never; res: ApiOk; errors: 401 | 404 };
  /** Multipart: file (pdf/jpg/png ≤ 5 MB), licenceNumber, issuingBody. Sets licenceStatus to in_review. */
  'POST /clinician/licence': {
    status: 'proposed';
    auth: true;
    body: FormData;
    res: ApiOk & { user: Clinician & ClinicianPhase3 };
    errors: 400 | 401 | 413 | 415;
  };
  /** Multipart: signature (PNG ≤ 300 KB), or remove=signature. Optional: without one, requisitions are signed with the doctor's name. */
  'PUT /clinician/signature': {
    status: 'proposed';
    auth: true;
    body: FormData;
    res: ApiOk & { user: Clinician & ClinicianPhase3 };
    errors: 400 | 401 | 413 | 415;
  };
  'POST /clinician/terms': {
    status: 'proposed';
    auth: true;
    body: { version: string };
    res: ApiOk & { user: Clinician & ClinicianPhase3 };
    errors: 400 | 401;
  };
  /** Multipart: file (pdf/jpg/png ≤ 10 MB). Earlier letters or results to attach to a referral. */
  'POST /attachments': {
    status: 'proposed';
    auth: true;
    body: FormData;
    res: ApiOk & { attachment: { id: string; name: string; size: number; mime: string } };
    errors: 400 | 401 | 413 | 415;
  };
}

export const TERMS_VERSION = '2026-12';

/* ─────────────────── 9c. Phase 4: book and pay (proposed) ─────────────────── */

/**
 * Centres, services and times come from the core API, through the referral server
 * (same origin, the doctor's own token, CSP 'self'). The proxy flattens providers and
 * their services into what the doctor needs to choose. Booking itself already works
 * today: POST /referrals with providerId, serviceId, facility* and slot books on the
 * core API (see createReferral). Times are 'hh:mm AM', dates 'YYYY-MM-DD' (Lagos).
 */
export interface WorkingDay {
  day: 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';
  isAvailable: boolean;
  startTime: string; // 'HH:MM' 24 h, as the core API stores working_hours
  endTime: string;
}

export interface CentreService {
  serviceId: string; // core service id
  name: string; // e.g. 'CT Chest'
  scanType: string; // catalog name it matches
  bodyPart: string | null; // catalog name, null when the service covers any
  contrast?: 'With Contrast' | 'Without Contrast' | null;
  price: number; // naira
  duration: number; // minutes
  /** Hours from scan to report, if the centre states it. */
  turnaroundHours?: number | null;
  preparation?: string;
}

export interface CentreOption {
  providerId: string;
  name: string;
  address: { street?: string; city?: string; state?: string };
  area: string; // city or LGA, for filters
  phone?: string;
  rating?: { average: number; count: number } | null;
  workingHours: WorkingDay[];
  /** Services that match the scan asked for (only those). */
  services: CentreService[];
  /** Phase 7 (proposed): cover photo, and the first free time for the matched service, for the card. */
  image?: string | null;
  nextSlot?: { date: string; time: string } | null;
  /** Confirms bookings straight away (core `auto_confirm_appointments`, honoured). False: each booking is a request. */
  instantBooking?: boolean;
  /** For request centres: how long the centre takes to answer, in hours (e.g. 24). */
  confirmWithinHours?: number | null;
  /** Youngest age the centre scans, if it sets one. */
  minAge?: number | null;
}

/** Phase 7 (proposed): the centre page, with what the patient app's provider page shows (core provider profile). */
export interface CentreProfile extends Omit<CentreOption, 'services'> {
  about?: string;
  email?: string;
  /** Practice gallery; the first is the cover. */
  images?: string[];
  /** Everything the centre offers, with prices; description and uses as the provider wrote them. */
  services: (CentreService & { category?: string; description?: string; uses?: string })[];
  socialMedia?: { website?: string; facebook?: string; instagram?: string; twitter?: string };
  accreditations?: { name: string; issuer?: string; year?: string }[];
  bookingPolicy?: { text?: string; documentUrl?: string };
  /** Count of reviews per star, '1' to '5'. */
  ratingBreakdown?: Partial<Record<'1' | '2' | '3' | '4' | '5', number>>;
  reviews?: { id?: string; author: string; rating: number; text: string; at: string; likes?: number }[];
}

export interface SlotDay {
  date: string; // YYYY-MM-DD
  times: string[]; // free times only, 'hh:mm AM'
}

/** What a centre did after booking. Set by the server from core API events. */
/** `accepted`: a request centre took the booking (payment opens). `expired`: it did not answer by `centreRequest.confirmBy`,
 *  so the server released the time. */
export type BookingEventType = 'accepted' | 'rescheduled' | 'declined' | 'expired' | 'no_show' | 'cancelled_by_centre' | 'completed';
export interface BookingEvent {
  type: BookingEventType;
  at: string; // ISO
  note?: string; // from the centre, plain text
  newSlot?: Slot; // for 'rescheduled'
}

export interface Phase4ReferralFields {
  bookingEvents?: BookingEvent[];
  /**
   * Set when the booking is at a centre that confirms by hand (`instantBooking` false). The patient cannot pay until
   * the centre accepts: payment endpoints answer 409 `not_accepted` (referral link and patient portal alike). On create
   * the patient is told the referral is waiting for the centre; on accept they get the payment link. With no answer by
   * `confirmBy` (24 hours) the server adds an `expired` event, releases the time, and tells the patient and the doctor.
   */
  centreRequest?: { confirmBy: string; acceptedAt?: string | null } | null;
}

export interface Phase4Endpoints {
  /**
   * Centres that offer this scan type for every body part asked for (a combined service, such as "Abdomen & Pelvis",
   * counts). Each centre's `services` are the matched services, one per body part or one combined; the visit's price is
   * their sum. Searches all centres on the server (name or area), filters, sorts, then pages 10 at a time.
   * `sort`: recommended (instant booking first, then soonest, then price), price, price-desc, soonest, rating.
   */
  'GET /centres': {
    status: 'proposed';
    auth: true;
    query: {
      scanType: string; bodyParts?: string; /** comma-separated */ bodyPart?: string; /** first, for older servers */
      contrast?: string; q?: string; instant?: '1'; sort?: 'recommended' | 'price' | 'price-desc' | 'soonest' | 'rating';
      page?: number; limit?: number;
    };
    body: never;
    res: ApiOk & { centres: CentreOption[]; total: number; page: number; hasMore: boolean };
    errors: 400 | 401 | 502;
  };
  /** Free times for the visit, for `days` days from `from` (max 21). Booked times are removed. With several services the
   *  visit lasts their total duration, so only times with room for all of them are offered. */
  'GET /centres/:providerId/slots': {
    status: 'proposed';
    auth: true;
    query: { serviceId: string; serviceIds?: string; /** comma-separated */ from: string; days?: number };
    body: never;
    res: ApiOk & { days: SlotDay[] };
    errors: 400 | 401 | 404 | 502;
  };
  /**
   * Book (or re-book after a failure, decline or reschedule) an existing referral.
   * 409 `slot_taken` with `days` (fresh times) when the time went meanwhile;
   * 409 `not_bookable` when paid or cancelled.
   */
  'POST /referrals/:id/book': {
    status: 'proposed';
    auth: true;
    /** `serviceIds`: one per body part, or one combined service; `serviceId` is the first. */
    body: { providerId: string; serviceId: string; serviceIds?: string[]; slot: Slot };
    res: ApiOk & { referral: ReferralV3 & Phase4ReferralFields };
    errors: 400 | 401 | 403 | 404 | 409 | 502;
  };
  /** The centre page (as the patient app's /search/provider/:id). Public facts only. */
  'GET /centres/:providerId': { status: 'proposed'; auth: true; params: { providerId: string }; body: never; res: ApiOk & { centre: CentreProfile }; errors: 401 | 404 | 502 };
}


/* ─────────────── 9d. Phase 5: results and notifications (proposed) ─────────────── */

/**
 * Reports come from centres through the core API and are linked to the referral.
 * The PDF is the centre's own file, served by a short-lived signed URL (≤10 min).
 * A critical finding is flagged by the centre; the doctor must acknowledge it.
 */
export interface ResultReport {
  id: string;
  referralId: string;
  patientName: string;
  scanLabel: string; // e.g. 'CT abdomen, with contrast'
  facilityName: string;
  radiologist?: string;
  /** Only final, signed-off reports reach doctors (Mo, Dec 16): no preliminary or amended versions. */
  status: 'final';
  receivedAt: string; // ISO, when it reached ResQ
  examDate?: string; // YYYY-MM-DD
  impression: string; // the radiologist's conclusion, plain text
  critical: boolean;
  criticalNote?: string; // what the centre flagged, plain text
  readAt?: string; // first opened by the doctor
  reviewedAt?: string; // doctor marked as reviewed
  acknowledgedAt?: string; // critical only
  acknowledgeNote?: string;
  sharedAt?: string; // patient told it is ready
}

export type NoticeKind =
  | 'critical_result'
  | 'result_ready'
  | 'paid'
  | 'booked'
  | 'booking_changed'
  | 'link_opened'
  | 'licence'
  | 'system';

export interface Notice {
  id: string;
  kind: NoticeKind;
  at: string;
  title: string; // short, may name the patient (shown only inside the app)
  body?: string;
  /** In-app path to open, e.g. /results/rep_1 or /referrals/REF-…; checked by the app. */
  path?: string;
  read: boolean;
}

export type NoticeChannel = 'push' | 'sms' | 'email';
/** Per kind, which channels are on. critical_result push and sms cannot be turned off. */
export type NoticePrefs = Record<Exclude<NoticeKind, 'system'>, Record<NoticeChannel, boolean>> & {
};

export interface Phase5Endpoints {
  'GET /results': {
    status: 'proposed';
    auth: true;
    query: { filter?: 'unread' | 'critical' | 'all' };
    body: never;
    res: ApiOk & { results: ResultReport[]; unread: number; unacknowledgedCritical: number };
    errors: 401;
  };
  /** Also marks it read. `pdfUrl` expires in 10 minutes; ask again to refresh. */
  'GET /results/:id': {
    status: 'proposed';
    auth: true;
    body: never;
    res: ApiOk & { result: ResultReport; pdfUrl?: string };
    errors: 401 | 403 | 404;
  };
  'POST /results/:id/review': { status: 'proposed'; auth: true; body: Record<string, never>; res: ApiOk & { result: ResultReport }; errors: 401 | 403 | 404 };
  /** Critical only. Records who, when, and what action was taken (≤500 chars). */
  'POST /results/:id/acknowledge': { status: 'proposed'; auth: true; body: { note: string }; res: ApiOk & { result: ResultReport }; errors: 400 | 401 | 403 | 404 | 409 };

  'GET /notifications': { status: 'proposed'; auth: true; query: { before?: string }; body: never; res: ApiOk & { items: Notice[]; unread: number; hasMore: boolean }; errors: 401 };
  'POST /notifications/read': { status: 'proposed'; auth: true; body: { ids: string[] | 'all' }; res: ApiOk & { unread: number }; errors: 401 };
  'GET /notifications/preferences': { status: 'proposed'; auth: true; body: never; res: ApiOk & { prefs: NoticePrefs }; errors: 401 };
  'PUT /notifications/preferences': { status: 'proposed'; auth: true; body: NoticePrefs; res: ApiOk & { prefs: NoticePrefs }; errors: 400 | 401 };
  /** VAPID public key for web push. */
  'GET /push/key': { status: 'proposed'; auth: true; body: never; res: ApiOk & { publicKey: string }; errors: 401 };
  'POST /push/subscribe': { status: 'proposed'; auth: true; body: { endpoint: string; keys: { p256dh: string; auth: string }; device: string }; res: ApiOk; errors: 400 | 401 };
  'POST /push/unsubscribe': { status: 'proposed'; auth: true; body: { endpoint: string }; res: ApiOk; errors: 401 };
}

/* ─────────────── 9e. Phase 6: account, privacy, support, telemetry (proposed) ─────────────── */

export interface DeviceSession {
  id: string;
  device: string; // 'Chrome on Android', from the user agent at sign-in
  createdAt: string;
  lastSeenAt: string;
  current: boolean; // the session this token belongs to
  approxLocation?: string; // city from IP, if the server keeps it
}

export interface DeletionState {
  scheduledFor: string; // ISO; account and data removed then, unless cancelled
  requestedAt: string;
}

export type TicketCategory = 'referral' | 'booking' | 'payment' | 'result' | 'account' | 'app' | 'other';
export interface SupportTicket {
  id: string; // e.g. 'SUP-10234'
  category: TicketCategory;
  subject: string;
  status: 'open' | 'waiting_on_you' | 'resolved';
  createdAt: string;
  updatedAt: string;
  referralId?: string;
}

/** What the app reports. Never patient data: names, phones, emails, ids in URLs and free text are stripped first. */
export interface TelemetryError { at: string; message: string; stack?: string; route: string; release: string; device: string }
export interface TelemetryEvent { at: string; name: string; route: string; props?: Record<string, string | number | boolean> }

export interface Phase6Endpoints {
  'GET /auth/sessions': { status: 'proposed'; auth: true; body: never; res: ApiOk & { sessions: DeviceSession[] }; errors: 401 };
  'DELETE /auth/sessions/:id': { status: 'proposed'; auth: true; body: never; res: ApiOk; errors: 401 | 404 };
  /** Revoke this token on the server (sign-out is local only today). */
  'POST /auth/logout': { status: 'proposed'; auth: true; body: Record<string, never>; res: ApiOk; errors: 401 };
  /** Revoke every session but this one. */
  'POST /auth/logout-others': { status: 'proposed'; auth: true; body: Record<string, never>; res: ApiOk & { revoked: number }; errors: 401 };

  /** Change phone or email: a code goes to the NEW address; same limits as sign-in codes. */
  'POST /auth/contact/send': { status: 'proposed'; auth: true; body: { channel: 'phone' | 'email'; value: string; isResend?: boolean }; res: ApiOk & { cooldownMs?: number }; errors: 400 | 401 | 409 | 429 | 503 };
  'POST /auth/contact/verify': { status: 'proposed'; auth: true; body: { channel: 'phone' | 'email'; value: string; code: string }; res: ApiOk & { user: Clinician }; errors: 400 | 401 | 409 | 429 };
  /** Set or change the password. `current` is required when one is already set. */
  /** Phase 7 (proposed): Whether the doctor has a password, so Settings asks for the current one only when there is one. */
  'GET /auth/password': { status: 'proposed'; auth: true; res: ApiOk & { hasPassword: boolean } };
  /** `current` is required only when a password exists; accounts made with a code have none. */
  'POST /auth/password': { status: 'proposed'; auth: true; body: { current?: string; next: string }; res: ApiOk; errors: 400 | 401 | 403 | 429 };


  'GET /support/tickets': { status: 'proposed'; auth: true; body: never; res: ApiOk & { tickets: SupportTicket[] }; errors: 401 };
  'POST /support/tickets': {
    status: 'proposed';
    auth: true;
    body: { category: TicketCategory; subject: string; message: string; referralId?: string; app: { version: string; device: string; route: string } };
    res: ApiOk & { ticket: SupportTicket };
    errors: 400 | 401 | 429;
  };

  /** First-party monitoring (CSP stays 'self'). No auth needed so errors on the sign-in pages are seen too; rate-limited. */
  'POST /telemetry': { status: 'proposed'; auth: false; body: { errors?: TelemetryError[]; events?: TelemetryEvent[] }; res: ApiOk; errors: 400 | 413 | 429 };
}

/* ─────────────── 9f. Phase 7: profile photo, commission and bank details (proposed) ─────────────── */
// Server: the User model already has profile_picture.url; it should return it as `photoUrl` on every user payload.
// Commission works as provider payments do (Mo, Dec 15): a share of each paid scan from a doctor's referral,
// held until the scan is done, then paid to the doctor's bank account. Rate and schedule are the server's.

export interface PhotoUser { photoUrl?: string }

export type CommissionStatus = 'pending' | 'available' | 'paid' | 'reversed';
export interface CommissionItem {
  id: string;
  referralId: string;
  patientName: string; // as on the referral; the doctor already sees it
  scan: string; // 'MRI brain'
  centre: string;
  scanAmount: number; // NGN the patient paid
  amount: number; // NGN commission
  status: CommissionStatus; // pending: paid, scan not done yet · available: ready for the next payout · paid · reversed: refund or cancellation
  createdAt: string;
  paidAt?: string;
  payoutId?: string;
}
export interface Payout {
  id: string; // 'PO-2026-12-001'
  amount: number;
  status: 'scheduled' | 'processing' | 'paid' | 'failed';
  scheduledFor: string;
  paidAt?: string;
  bankName: string;
  last4: string;
  reference?: string; // bank transfer reference
  items: number;
  failureReason?: string; // plain words, e.g. 'The bank rejected the account.'
}
export interface EarningsSummary {
  ratePercent: number | null; // shown only when the server sends it
  pending: number;
  available: number;
  paidThisMonth: number;
  paidTotal: number;
  nextPayoutOn: string | null; // date of the next scheduled payout
  minimumPayout: number; // below this, the balance rolls over
}
export interface BankAccount {
  bankCode: string;
  bankName: string;
  accountName: string;
  last4: string; // the full number is never sent back
  updatedAt: string;
}
export interface Bank { code: string; name: string }

export interface Phase7Endpoints {
  /** Multipart: field `photo` (JPEG, PNG or WebP, up to 5 MB). The server re-encodes it and strips metadata. */
  'PUT /auth/profile/photo': { status: 'proposed'; auth: true; body: FormData; res: ApiOk & { user: Clinician & PhotoUser }; errors: 400 | 401 | 413 | 415 };
  'DELETE /auth/profile/photo': { status: 'proposed'; auth: true; body: never; res: ApiOk & { user: Clinician & PhotoUser }; errors: 401 };

  'GET /earnings': { status: 'proposed'; auth: true; body: never; res: ApiOk & { summary: EarningsSummary; items: CommissionItem[]; payouts: Payout[] }; errors: 401 };

  /** Paystack bank list, cached by the server (as GET /providers/banks). */
  'GET /payouts/banks': { status: 'proposed'; auth: true; body: never; res: ApiOk & { banks: Bank[] }; errors: 401 | 502 };
  /** Paystack account-name lookup (as POST /providers/bank-account/verify). Rate-limited. */
  'POST /payouts/bank-account/resolve': { status: 'proposed'; auth: true; body: { bankCode: string; accountNumber: string }; res: ApiOk & { accountName: string }; errors: 400 | 401 | 422 | 429 | 502 };
  /** Sends a 6-digit code to the doctor's own verified phone or email, purpose 'bank'. Same limits as sign-in codes. */
  /** One code, sent to both the phone number and the email on the account (Mo, Dec 16: no channel choice once signed in). */
  'POST /payouts/bank-account/code': { status: 'proposed'; auth: true; body: { isResend?: boolean }; res: ApiOk & { sentTo: string; resendAt: number; resendsLeft: number }; errors: 400 | 401 | 429 | 503 };
  'GET /payouts/bank-account': { status: 'proposed'; auth: true; body: never; res: ApiOk & { account: BankAccount | null }; errors: 401 };
  /** Saves or replaces the account. Needs the code; the server resolves the name again and refuses a mismatch. Emails the doctor. */
  'PUT /payouts/bank-account': { status: 'proposed'; auth: true; body: { bankCode: string; accountNumber: string; code: string }; res: ApiOk & { account: BankAccount }; errors: 400 | 401 | 409 | 422 | 429 };
}

/* ─────────────────────────── 10. Typed client ─────────────────────────── */

type AllEndpoints = AuthEndpoints & CatalogEndpoints & ReferralEndpoints & PatientEndpoints & AppointmentEndpoints & Phase3Endpoints & Phase4Endpoints & Phase5Endpoints & Phase6Endpoints & Phase7Endpoints;
export type EndpointKey = keyof AllEndpoints;
type Spec<K extends EndpointKey> = AllEndpoints[K];
type BodyOf<K extends EndpointKey> = Spec<K> extends { body: infer B } ? B : never;
type QueryOf<K extends EndpointKey> = Spec<K> extends { query: infer Q } ? Q : undefined;
type ResOf<K extends EndpointKey> = Spec<K> extends { res: infer R } ? R : never;

export class ApiFailure extends Error {
  readonly status: number;
  readonly body: ApiError | null;
  /** True when the request never reached the server (offline, DNS, CORS). */
  readonly network: boolean;
  constructor(status: number, body: ApiError | null, network = false) {
    super(body?.message ?? (network ? 'You appear to be offline.' : `Request failed (${status})`));
    this.status = status;
    this.body = body;
    this.network = network;
  }
  get code(): AuthErrorCode | undefined {
    return this.body?.error;
  }
}

export interface ClientOptions {
  baseUrl?: string;
  getToken: () => string | null;
  /** Called on any 401 from an authed call, so the app can sign out once. */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

/**
 * One function for every endpoint, typed by key:
 *   const api = createApi({ getToken: () => localStorage.getItem('resq_token') });
 *   const { referrals } = await api('GET /referrals', { query: { search: 'mri' } });
 *   await api('POST /referrals', { body: { patientName, scanType, bodyPart } });
 */
export function createApi(opts: ClientOptions) {
  const base = (opts.baseUrl ?? API_BASE_DEFAULT).replace(/\/+$/, '');
  const doFetch = opts.fetchImpl ?? fetch;

  return async function api<K extends EndpointKey>(
    key: K,
    args: { params?: Record<string, string>; query?: QueryOf<K>; body?: BodyOf<K>; signal?: AbortSignal; headers?: Record<string, string> } = {},
  ): Promise<ResOf<K>> {
    const [method, keyPath] = (key as string).split(' ') as [string, string];
    // 'POST /referrals/v3' is the same route as POST /referrals with the Phase 3 body.
    const rawPath = keyPath === '/referrals/v3' ? '/referrals' : keyPath;
    let path = rawPath.replace(/:([A-Za-z]+)/g, (_, name: string) => {
      const value = args.params?.[name];
      if (value === undefined) throw new Error(`Missing path param :${name} for ${key}`);
      return encodeURIComponent(value);
    });
    if (args.query) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(args.query as Record<string, unknown>)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      }
      const s = qs.toString();
      if (s) path += `?${s}`;
    }

    const headers: Record<string, string> = { ...(args.headers ?? {}), Accept: 'application/json' };
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const hasBody = method !== 'GET' && args.body !== undefined;
    const isForm = typeof FormData !== 'undefined' && args.body instanceof FormData;
    if (hasBody && !isForm) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: hasBody ? (isForm ? (args.body as unknown as FormData) : JSON.stringify(args.body)) : undefined,
        signal: args.signal,
      });
    } catch (err) {
      // A cancel by the caller or a timeout is not "offline": pass those through unchanged.
      if (args.signal?.aborted) throw err;
      if (err instanceof Error && err.name === 'TimeoutError') throw err;
      throw new ApiFailure(0, null, true);
    }

    const json = (await res.json().catch(() => null)) as (ResOf<K> & { success?: boolean }) | ApiError | null;
    if (!res.ok || !json || json.success === false) {
      if (res.status === 401 && token) opts.onUnauthorized?.();
      throw new ApiFailure(res.status, (json as ApiError) ?? null);
    }
    return json as ResOf<K>;
  };
}

/* ─────────────────────────── 11. Findings ─────────────────────────── */
/**
 * Things found while reading the code that the redesign must handle.
 * Severity: S1 = must fix before real patients use it, S2 = fix in the
 * redesign, S3 = tidy-up. "Backend" items need a server change.
 */
export const FINDINGS = [
  { id: 'F1', sev: 'S1', area: 'Reports', backend: true,
    what: 'Reports tab shows radiology findings and impressions copied from sample data (INITIAL_DIAGNOSTIC_REPORTS), matched to real referrals by patient name or scan type. A doctor can see invented findings against a real patient.',
    fix: 'Remove sample reports now. Show only real reports from providers (proposed GET /reports); until then, an honest empty state per referral: "Report not ready".' },
  { id: 'F2', sev: 'S1', area: 'Payments', backend: true,
    what: 'POST /referrals/:id/pay is public and marks any referral Paid with any reference; no payment provider is called. The patient checkout page posts a pre-filled card form to it.',
    fix: 'Patient pays through Paystack on the core API (POST {CORE}/v1/payments/initialize); referral status comes from the verified appointment payment (GET /referrals already syncs it). Lock /pay down or delete it.' },
  { id: 'F3', sev: 'S1', area: 'Patients', backend: true,
    what: 'GET /patients returns up to 500 patient accounts from the whole platform plus every patient from every doctor\'s referrals, to any signed-in clinician.',
    fix: 'Scope GET /patients to the clinician\'s own referred patients. Keep lookup-by-email for adding an existing ResQ patient.' },
  { id: 'F4', sev: 'S1', area: 'Referrals', backend: true,
    what: 'GET /referrals/:id is public and returns full patient details; ids follow REF-YYYYMMDD-NNNNN (90,000 per day), so they can be guessed.',
    fix: 'Clinician view goes through an authed endpoint. Patient link uses a long random token, and the public view returns only what checkout needs.' },
  { id: 'F5', sev: 'S1', area: 'Security', backend: true,
    what: 'JWT secret falls back to hard-coded strings when JWT_SECRET is unset (two different fallbacks, one in referralController). POST /v1/appointments/clinician/book has no auth.',
    fix: 'Fail to start without JWT_SECRET; remove the fallbacks; add protect to the booking proxy or remove the route.' },
  { id: 'F6', sev: 'S1', area: 'Create referral', backend: false,
    what: 'Referral is added to the list and "Referral Created!" is shown before the server answers; a failed save only logs to the console. The doctor believes a patient was referred when nothing was saved.',
    fix: 'Wait for POST /referrals (show progress), then show success from the server\'s referral. On failure keep the form and offer retry or save as draft.' },
  { id: 'F7', sev: 'S1', area: 'Facility marketplace', backend: true,
    what: 'Centres, prices, ratings and slots are hard-coded (SAMPLE_FACILITIES, fixed slot list). Bookings go to whatever providerId the sample holds, or a fixed test id.',
    fix: 'List centres and services from the core API filtered by scan type and body part; slots from provider availability.' },
  { id: 'F8', sev: 'S2', area: 'Demo fallbacks', backend: false,
    what: 'Made-up values fill gaps: user "Enaikele Omoh Kelvin", licence "MDCN-REG-847291", patient "Anthony Odafe / MRI / Brain" when fields are empty, password "password123" when none given, a stock photo avatar, a name swap for "Eunice Chisom". Sample drafts are defined in code.',
    fix: 'Remove all. Empty values show as empty or prompt the doctor to complete their profile.' },
  { id: 'F9', sev: 'S2', area: 'Attachments', backend: true,
    what: 'The referral form accepts a file, but it is never uploaded; only its name is kept in drafts.',
    fix: 'Upload through proposed POST /referrals/attachments, or hide the field until it exists.' },
  { id: 'F10', sev: 'S2', area: 'Navigation', backend: false,
    what: 'Support and Settings tabs render nothing. React Router is installed but unused; screens switch on state, so Back, refresh and deep links are unreliable. Many flows are modals.',
    fix: 'Real routes for every screen (list in the screen map), full pages instead of modals on mobile.' },
  { id: 'F11', sev: 'S2', area: 'Priority', backend: false,
    what: 'Server supports Routine / Urgent / Emergency; the UI never sends it, so every referral is Routine.',
    fix: 'Add priority to the referral form.' },
  { id: 'F12', sev: 'S2', area: 'Statuses', backend: true,
    what: '"Report Ready" and "Expired" exist but nothing sets them; "Paid" exists but Confirmed is used instead. The UI also invents Draft, Pending and Accepted.',
    fix: 'Agree one status list and its transitions with the backend (proposed timeline).' },
  { id: 'F13', sev: 'S2', area: 'Auth', backend: false,
    what: 'Phone-code sign-in, passwordless email, account setup and password reset exist on the server but the app uses email + password + email code only. No /auth/me check on start; expired tokens are only found when a call fails.',
    fix: 'Move the website\'s phone-first flow into the app on the existing endpoints; call /auth/me on start.' },
  { id: 'F14', sev: 'S3', area: 'Data shape', backend: true,
    what: 'Clinician fields are duplicated in camelCase and snake_case; specialty, practice name and address are not collected at setup (defaults like "ResQ Network" are stored instead). Licence issuing body is saved but never returned.',
    fix: 'Read camelCase only; ask for specialty and practice on first run; return issuingBody.' },
  { id: 'F15', sev: 'S3', area: 'SMS', backend: true,
    what: 'Phone codes go by SMS only (Twilio Verify). The website design promises SMS and WhatsApp together.',
    fix: 'Either add WhatsApp to Twilio Verify, or change the copy to SMS only.' },
  { id: 'F16', sev: 'S2', area: 'Trust badges', backend: true,
    what: 'Review and booking screens show "MDCN Registration Validated", "Digitally Signed on ResQ" and "Digitally Sealed". Nothing validates the licence or signs the document; Google sign-ups get licence "Verified Google Auth".',
    fix: 'Remove the badges. Show the real licence status once the server stores one (Not added / Pending review / Confirmed).' },
] as const;
