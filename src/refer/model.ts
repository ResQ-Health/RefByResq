// The new referral as the doctor fills it in, and the rules for each step.
// Pure functions only: the pages, drafts and tests all share them.
import type {
  ContrastOption, CreateReferralBodyV3, LinkChannel, Priority, ReferralV3,
  SafetyAnswer, SafetyQuestionId,
} from '../contract/contract';
import { validateEmail, validatePhone, validateName, type Dial } from '../auth/validation';
import { features } from '../lib/features';

export const STEPS = ['patient', 'scans', 'clinical', 'safety', 'centre', 'send', 'review'] as const;
export type StepId = (typeof STEPS)[number];
export const STEP_TITLES: Record<StepId, string> = {
  patient: 'Patient',
  scans: 'Scan',
  clinical: 'Reason',
  safety: 'Safety',
  centre: 'Centre and time',
  send: 'Consent',
  review: 'Review',
};
export const OPEN_REFERRAL = 'Patient Choice (Open Referral)';

/** One referral is one scan type with one or more body parts, at one centre (Mo, Dec 17). */
export interface DraftScan {
  scanType: string;
  bodyParts: string[];
  contrastOption: ContrastOption;
}

/** How many body parts one referral may ask for, by scan type, until the catalog sends its own limits. */
export const BODY_PART_LIMITS: Record<string, number> = { CT: 4, MRI: 3, Ultrasound: 3, 'X-ray': 6, Mammogram: 2 };
let catalogLimits: Record<string, number> = {};
/** Limits from GET /clinical/catalog (by scan type name), when the server sends them. */
export function setBodyPartLimits(l: Record<string, number> | undefined) { catalogLimits = l ?? {}; }
let multiBodyParts = features.phase3Api;
/** Several body parts need the Phase 3 server (it stores the list); today's server keeps one. */
export function setMultiBodyParts(v: boolean) { multiBodyParts = v; }
export function bodyPartLimit(scanType: string): number {
  if (!scanType) return 1;
  if (!multiBodyParts) return 1;
  const fromCatalog = catalogLimits[scanType];
  if (typeof fromCatalog === 'number' && fromCatalog >= 1) return Math.floor(fromCatalog);
  return BODY_PART_LIMITS[shortScan(scanType)] ?? 1;
}

/** A centre and time chosen by the doctor (Phase 4): one visit, one or more services, one total. */
export interface CentreChoice {
  providerId: string;
  /** The first service; all of them are in `services`. */
  serviceId: string;
  services?: { serviceId: string; name: string; bodyPart: string | null; price: number }[];
  name: string;
  address: string;
  area: string;
  price: number; // total for the visit
  duration: number; // minutes, all services together
  instantBooking?: boolean;
  /** The scan and body parts this choice was made for; a change of either clears it. */
  visitKey?: string;
  turnaroundHours?: number | null;
  preparation?: string;
  slot: { date: string; time: string } | null;
}

/** Whether the server can book centres (set once at start from features.bookingApi). */
let bookingEnabled = features.bookingApi;
export function setBookingEnabled(v: boolean) { bookingEnabled = v; }

export interface ReferDraft {
  v: 4;
  id: string;
  /** 'rebook': choose a new centre for a sent referral (opens on Where and when). */
  mode: 'new' | 'edit' | 'again' | 'rebook';
  editOf?: string;
  updatedAt: number;
  step: StepId;
  patient: {
    fromKey?: string; // opaque key of a patient picked from earlier referrals
    name: string; // first and last joined; what the server gets
    firstName?: string;
    lastName?: string;
    sex: '' | 'Female' | 'Male';
    dob: string; // YYYY-MM-DD
    dial: Dial;
    phone: string; // as typed
    email: string;
    address: string;
  };
  scan: DraftScan;
  clinical: {
    indication: string;
    question: string;
    history: string;
    priority: Priority;
    emergencyAck: boolean;
  };
  safety: Partial<Record<SafetyQuestionId, SafetyAnswer>>;
  safetyNote: string;
  attachments: { id: string; name: string; size: number; mime: string }[];
  booking?: { mode: 'patient' | 'now'; choice: CentreChoice | null };
  send: {
    consent: boolean;
    consentMethod: 'verbal' | 'written';
    caregiverOn: boolean;
    caregiver: { name: string; phone: string; relationship: string };
    channels: LinkChannel[];
  };
}

export type Errors = Partial<Record<string, string>>;

export function newKey(): string {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function emptyScan(): DraftScan {
  return { scanType: '', bodyParts: [], contrastOption: 'Not Specified' };
}

export function emptyDraft(mode: ReferDraft['mode'] = 'new'): ReferDraft {
  return {
    v: 4,
    id: newKey(),
    mode,
    updatedAt: Date.now(),
    step: 'patient',
    patient: { name: '', sex: '', dob: '', dial: '+234', phone: '', email: '', address: '' },
    scan: emptyScan(),
    clinical: { indication: '', question: '', history: '', priority: 'Routine', emergencyAck: false },
    safety: {},
    safetyNote: '',
    attachments: [],
    booking: { mode: 'patient', choice: null },
    send: {
      consent: false,
      consentMethod: 'verbal',
      caregiverOn: false,
      caregiver: { name: '', phone: '', relationship: '' },
      channels: ['sms'],
    },
  };
}

/* ---------- scans ---------- */
export function shortScan(scanType: string): string {
  const s = scanType.toLowerCase();
  if (s.startsWith('pet')) return 'PET/CT';
  if (s.startsWith('ct')) return 'CT';
  if (s.startsWith('mri')) return 'MRI';
  if (s.startsWith('ultrasound')) return 'Ultrasound';
  if (s.startsWith('x-ray') || s.startsWith('xray')) return 'X-ray';
  if (s.startsWith('mammo')) return 'Mammogram';
  if (s.startsWith('fluoro')) return 'Fluoroscopy';
  if (s.startsWith('nuclear')) return 'Nuclear medicine';
  return scanType;
}
const kind = (t: string) => shortScan(t);
export const takesContrast = (scanType: string) => ['CT', 'MRI', 'Fluoroscopy', 'PET/CT'].includes(kind(scanType));
const IONISING = ['CT', 'X-ray', 'Fluoroscopy', 'Nuclear medicine', 'PET/CT', 'Mammogram'];
/** "MRI lumbar spine", "CT abdomen and pelvis, with contrast". Accepts a draft scan or a stored referral. */
export const scanLabel = (s: { scanType: string; bodyParts?: string[]; bodyPart?: string; contrastOption?: string }) => {
  const parts = (s.bodyParts?.length ? s.bodyParts : (s.bodyPart ?? '').split(/,\s*/)).filter(Boolean).map((p) => p.toLowerCase());
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
  const label = [shortScan(s.scanType), list].filter(Boolean).join(' ');
  if (s.contrastOption === 'With Contrast') return `${label}, with contrast`;
  if (s.contrastOption === 'Without Contrast') return `${label}, without contrast`;
  return label;
};

/* ---------- age ---------- */
export function ageOn(dob: string, now = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const birth = new Date(Date.UTC(y, mo - 1, d));
  if (birth.getUTCFullYear() !== y || birth.getUTCMonth() !== mo - 1 || birth.getUTCDate() !== d) return null;
  let age = now.getUTCFullYear() - y;
  const before = now.getUTCMonth() < mo - 1 || (now.getUTCMonth() === mo - 1 && now.getUTCDate() < d);
  if (before) age -= 1;
  return age;
}

/* ---------- safety questions ---------- */
export interface SafetyQuestion {
  id: SafetyQuestionId;
  text: string;
  /** Shown when the answer is yes or not sure. */
  caution: string;
}

export const SAFETY: Record<SafetyQuestionId, SafetyQuestion> = {
  pregnant: { id: 'pregnant', text: 'Could she be pregnant?', caution: 'The centre will check before scanning. They may suggest ultrasound or MRI without contrast instead.' },
  breastfeeding: { id: 'breastfeeding', text: 'Is she breastfeeding?', caution: 'The centre will advise on feeding after the scan.' },
  pacemaker: { id: 'pacemaker', text: 'Pacemaker, defibrillator or other implanted device?', caution: 'Many centres cannot scan with these unless the device is MRI-safe. The centre will call before booking.' },
  metalImplant: { id: 'metalImplant', text: 'Metal in the body (clips, implants, shrapnel)?', caution: 'Ask the patient to bring any implant card. The centre may need an X-ray first.' },
  claustrophobia: { id: 'claustrophobia', text: 'Afraid of small spaces?', caution: 'The centre can plan for this. Some offer an open scanner or mild sedation on your advice.' },
  kidney: { id: 'kidney', text: 'Known kidney disease?', caution: 'A recent creatinine (eGFR) result is usually needed before contrast. Attach it if you have one.' },
  contrastAllergy: { id: 'contrastAllergy', text: 'Earlier reaction to contrast dye?', caution: 'The centre may need premedication or a scan without contrast. Note the reaction below.' },
  diabetesMetformin: { id: 'diabetesMetformin', text: 'Diabetic and taking metformin?', caution: 'The centre will advise whether to pause metformin around the scan.' },
};

/** The questions that matter for these scans and this patient, in a stable order. */
export function safetyQuestions(d: Pick<ReferDraft, 'scan' | 'patient'>): SafetyQuestion[] {
  const kinds = d.scan.scanType ? [kind(d.scan.scanType)] : [];
  const any = (k: string[]) => kinds.some((x) => k.includes(x));
  const contrast = d.scan.contrastOption === 'With Contrast' && takesContrast(d.scan.scanType);
  const age = ageOn(d.patient.dob);
  const childbearing = d.patient.sex === 'Female' && (age === null || (age >= 10 && age <= 55));
  const ids: SafetyQuestionId[] = [];
  if (childbearing && (any(IONISING) || contrast)) ids.push('pregnant');
  if (d.patient.sex === 'Female' && (any(['Nuclear medicine', 'PET/CT']) || contrast) && (age === null || age >= 12)) ids.push('breastfeeding');
  if (any(['MRI'])) ids.push('pacemaker', 'metalImplant', 'claustrophobia');
  if (contrast) ids.push('kidney', 'contrastAllergy', 'diabetesMetformin');
  return ids.map((id) => SAFETY[id]);
}

/** The steps this draft actually goes through (safety is skipped when nothing applies). */
export function stepsFor(d: ReferDraft): StepId[] {
  if (d.mode === 'rebook') return ['centre'];
  return STEPS.filter((s) => (s !== 'safety' || safetyQuestions(d).length > 0) && (s !== 'centre' || bookingEnabled));
}

/** The doctor can book once the scan type and at least one body part are chosen. */
export function canBookNow(d: Pick<ReferDraft, 'scan'>): boolean {
  return Boolean(d.scan.scanType && d.scan.bodyParts.length);
}

export function validateCentre(d: ReferDraft, now = new Date()): Errors {
  const b = d.booking ?? { mode: 'patient', choice: null };
  if (b.mode !== 'now') return {};
  if (!canBookNow(d)) return { mode: 'Choose the scan first.' };
  const c = b.choice;
  if (!c) return { centre: 'Choose a centre.' };
  if (!c.slot) return { slot: 'Choose a time.' };
  if (!slotAhead(c.slot, now)) return { slot: 'That time has passed. Choose another.' };
  return {};
}

/** Same rule as book/model slotStillAhead, kept here so the model stays free of imports. */
function slotAhead(slot: { date: string; time: string }, now: Date): boolean {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  if (slot.date !== ymd) return slot.date > ymd;
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(slot.time.trim());
  if (!m) return false;
  let h = Number(m[1]) % 12;
  if (m[3]!.toUpperCase() === 'PM') h += 12;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const nowMin = Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
  return h * 60 + Number(m[2]) >= nowMin + 30;
}

/* ---------- validation ---------- */
const patientPhone = (dial: Dial, raw: string) => {
  const r = validatePhone(dial, raw);
  if (r.err) r.err = r.err.replace('Enter your phone number.', "Enter the patient's phone number.").replace('in a phone number', 'in a phone number');
  return r;
};

/** First and last name: the fields when typed, otherwise the stored name split at the first space. */
export function nameParts(p: Pick<ReferDraft['patient'], 'name' | 'firstName' | 'lastName'>): { first: string; last: string } {
  if (p.firstName !== undefined || p.lastName !== undefined) return { first: p.firstName ?? '', last: p.lastName ?? '' };
  const n = p.name.trim().replace(/\s+/g, ' ');
  const i = n.indexOf(' ');
  return i < 0 ? { first: n, last: '' } : { first: n.slice(0, i), last: n.slice(i + 1) };
}

export function joinName(first: string, last: string): string {
  return `${first.trim()} ${last.trim()}`.trim().replace(/\s+/g, ' ');
}

export function validatePatient(p: ReferDraft['patient'], now = new Date(), opts: { requireEmail?: boolean } = {}): Errors {
  const e: Errors = {};
  const { first, last } = nameParts(p);
  if (!first.trim()) e.firstName = 'Enter first name.';
  else { const v = validateName(first.trim(), 'First name', 2, 40); if (v.err) e.firstName = v.err; }
  if (!last.trim()) e.lastName = 'Enter last name.';
  else { const v = validateName(last.trim(), 'Last name', 2, 40); if (v.err) e.lastName = v.err; }
  if (!p.sex) e.sex = 'Choose the sex on their ID.';
  if (!p.dob) e.dob = 'Enter date of birth.';
  else {
    const age = ageOn(p.dob, now);
    if (age === null) e.dob = 'Check the date.';
    else if (new Date(`${p.dob}T00:00:00Z`).getTime() > now.getTime()) e.dob = 'Date of birth cannot be in the future.';
    else if (age > 120) e.dob = 'Check the year.';
  }
  const ph = patientPhone(p.dial, p.phone);
  if (ph.err) e.phone = ph.err;
  if (p.email.trim()) {
    const em = validateEmail(p.email);
    if (em.err) e.email = em.err;
  } else if (opts.requireEmail) {
    e.email = "Enter the patient's email. The booking link is sent there.";
  }
  if (p.address.length > 200) e.address = 'Keep the address under 200 characters.';
  return e;
}

export function validateScan(scan: DraftScan): Errors {
  const e: Errors = {};
  if (!scan.scanType) e.scanType = 'Choose a scan type.';
  if (!scan.bodyParts.length) e.bodyParts = scan.scanType ? 'Choose at least one body part.' : 'Choose the scan type first.';
  const limit = bodyPartLimit(scan.scanType);
  if (scan.bodyParts.length > limit) e.bodyParts = limit === 1 ? 'Choose one body part.' : `Choose up to ${limit} body parts for ${shortScan(scan.scanType)}.`;
  if (new Set(scan.bodyParts.map((p) => p.toLowerCase())).size !== scan.bodyParts.length) e.bodyParts = 'Each body part once.';
  return e;
}

export function validateClinical(c: ReferDraft['clinical']): Errors {
  const e: Errors = {};
  const t = c.indication.trim();
  if (!t) e.indication = 'Say why the patient needs the scan.';
  else if (t.length < 10) e.indication = 'Add a little more detail for the radiologist.';
  else if (t.length > 1000) e.indication = 'Keep it under 1,000 characters.';
  if (c.question.length > 300) e.question = 'Keep it under 300 characters.';
  if (c.history.length > 1000) e.history = 'Keep it under 1,000 characters.';
  if (c.priority === 'Emergency' && !c.emergencyAck) e.emergencyAck = 'Confirm you have read the emergency advice.';
  return e;
}

export function validateSafety(d: ReferDraft): Errors {
  const e: Errors = {};
  // Optional: the doctor answers what they know; the centre screens every patient again before the scan.
  if (d.safetyNote.length > 500) e.safetyNote = 'Keep it under 500 characters.';
  return e;
}

export function isMinor(d: ReferDraft, now = new Date()): boolean {
  const age = ageOn(d.patient.dob, now);
  return age !== null && age < 18;
}

export function validateSend(d: ReferDraft, now = new Date()): Errors {
  const e: Errors = {};
  const s = d.send;
  const minor = isMinor(d, now);
  // No consent question (Mo, Dec 16): the clinician terms cover sharing details for a referral.
  // A carer is optional for everyone; when added, their details must be complete.
  if (s.caregiverOn) {
    const n = s.caregiver.name.trim();
    if (n.length < 3) e['caregiver.name'] = minor ? 'Enter the parent or guardian, or turn this off.' : 'Enter their name, or turn this off.';
    const ph = validatePhone('+234', s.caregiver.phone);
    if (ph.err) e['caregiver.phone'] = ph.err.replace('Enter your phone number.', 'Enter their phone number.');
    if (!s.caregiver.relationship) e['caregiver.relationship'] = 'Choose how they are related.';
  }
  return e;
}

export function validateStep(step: StepId, d: ReferDraft, opts: { requireEmail?: boolean } = {}): Errors {
  switch (step) {
    case 'patient': return validatePatient(d.patient, new Date(), opts);
    case 'scans': return validateScan(d.scan);
    case 'clinical': return validateClinical(d.clinical);
    case 'safety': return validateSafety(d);
    case 'centre': return validateCentre(d);
    case 'send': return validateSend(d);
    case 'review': {
      for (const s of stepsFor(d).filter((x) => x !== 'review')) {
        const e = validateStep(s, d, opts);
        if (Object.keys(e).length) return { step: s };
      }
      return {};
    }
  }
}

/** First step with a problem, so a resumed or edited draft opens where work is left. */
export function firstIncomplete(d: ReferDraft, opts: { requireEmail?: boolean } = {}): StepId {
  for (const s of stepsFor(d)) {
    if (s === 'review') return 'review';
    if (Object.keys(validateStep(s, d, opts)).length) return s;
  }
  return 'review';
}

/* ---------- to and from the server ---------- */
const clean = (s: string) => s.trim().replace(/[ \t]+/g, ' ');

/** Centre and time fields for POST /referrals when the doctor booked; open referral otherwise. */
function facilityFields(d: ReferDraft): Partial<CreateReferralBodyV3> {
  const c = d.booking?.mode === 'now' && canBookNow(d) ? d.booking.choice : null;
  if (!c || !c.slot) return { facilityName: OPEN_REFERRAL };
  const date = new Date(`${c.slot.date}T12:00:00+01:00`);
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' }).format(date);
  return {
    providerId: c.providerId,
    facilityId: c.providerId,
    serviceId: c.serviceId,
    ...(c.services?.length ? { serviceIds: c.services.map((x) => x.serviceId), services: c.services } : {}),
    facilityName: c.name,
    facilityAddress: c.address,
    facilityPrice: c.price,
    slot: { date: c.slot.date, time: c.slot.time, display: `${day} at ${c.slot.time}` },
  };
}

/** One text the live server keeps today; the Phase 3 fields carry the same parts separately. */
export function clinicalText(c: ReferDraft['clinical']): string {
  return [
    clean(c.indication),
    c.question.trim() ? `Question: ${clean(c.question)}` : '',
    c.history.trim() ? `History: ${clean(c.history)}` : '',
  ].filter(Boolean).join('\n');
}

export function toBody(d: ReferDraft): CreateReferralBodyV3 {
  const phone = validatePhone(d.patient.dial, d.patient.phone).dest ?? '';
  const email = d.patient.email.trim() ? (validateEmail(d.patient.email).value ?? d.patient.email.trim().toLowerCase()) : '';
  const contrast: ContrastOption = takesContrast(d.scan.scanType) ? d.scan.contrastOption : 'Not Specified';
  const shown = new Set(safetyQuestions(d).map((q) => q.id));
  const safety = Object.fromEntries(Object.entries(d.safety).filter(([k]) => shown.has(k as SafetyQuestionId)));
  const minor = isMinor(d);
  const cg = d.send.caregiverOn || minor
    ? { name: clean(d.send.caregiver.name), phone: validatePhone('+234', d.send.caregiver.phone).dest ?? '', relationship: d.send.caregiver.relationship }
    : null;
  // Patients always get the link by text and email, whichever they have (Mo, Dec 16): no choice for the doctor.
  const channels: LinkChannel[] = [...(phone ? ['sms' as const] : []), ...(email ? ['email' as const] : [])];
  return {
    patientName: clean(d.patient.name),
    patientEmail: email,
    patientPhone: phone,
    patientGender: d.patient.sex,
    patientDob: d.patient.dob,
    patientAddress: clean(d.patient.address),
    scanType: d.scan.scanType,
    bodyPart: d.scan.bodyParts.join(', '),
    contrastOption: contrast,
    clinicalNote: clinicalText(d.clinical),
    priority: d.clinical.priority,
    ...facilityFields(d),
    bodyParts: [...d.scan.bodyParts],
    clinicalQuestion: clean(d.clinical.question),
    relevantHistory: d.clinical.history.trim(),
    safety,
    safetyNote: d.safetyNote.trim(),
    caregiver: cg,
    linkChannels: channels,
    attachments: d.attachments ?? [],
    draftId: d.id,
  };
}

const SIDE = /\s*\((Left|Right|Both)\)\s*$/;

/** The scan of a stored referral: `bodyParts` when the server keeps them, else the joined `bodyPart`. */
/** The referral's scan: its type, every body part, and contrast. Older referrals hold one body part. */
export function scanOf(r: ReferralV3): DraftScan {
  const parts = (r.bodyParts?.length ? r.bodyParts : (r.bodyPart ?? '').split(/,\s*/)).map((p) => p.replace(SIDE, '').trim()).filter(Boolean);
  return {
    scanType: r.scanType,
    bodyParts: [...new Set(parts)],
    contrastOption: (['With Contrast', 'Without Contrast'].includes(String(r.contrastOption)) ? r.contrastOption : 'Not Specified') as ContrastOption,
  };
}

/** Splits a stored phone into dial code and the rest, for the form. */
function splitPhone(p: string): { dial: Dial; phone: string } {
  const d = (p ?? '').replace(/[^\d+]/g, '');
  for (const dial of ['+234', '+233', '+27', '+44'] as Dial[]) if (d.startsWith(dial)) return { dial, phone: '0' + d.slice(dial.length) };
  return { dial: '+234', phone: d };
}

/** dob may be stored free text; keep it only when it is a real date. */
function isoDob(v: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v); // MM/DD/YYYY from the lookup
  if (m) return `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  return '';
}

export function patientFrom(r: Pick<ReferralV3, 'patientName' | 'patientGender' | 'patientDob' | 'patientPhone' | 'patientEmail' | 'patientAddress'>): ReferDraft['patient'] {
  const sex = /^f/i.test(r.patientGender) ? 'Female' : /^m/i.test(r.patientGender) ? 'Male' : '';
  return { name: r.patientName, sex, dob: isoDob(r.patientDob ?? ''), ...splitPhone(r.patientPhone ?? ''), email: r.patientEmail ?? '', address: r.patientAddress ?? '' };
}

/** Prefill for "edit" (same referral) or "again" (new referral, same patient and scans). */
export function draftFrom(r: ReferralV3, mode: 'edit' | 'again' | 'rebook'): ReferDraft {
  const d = emptyDraft(mode);
  d.patient = patientFrom(r);
  d.scan = scanOf(r);
  if (mode === 'rebook') {
    d.editOf = r.referralId;
    d.booking = { mode: 'now', choice: null };
    d.step = 'centre';
    return d;
  }
  if (mode === 'edit') {
    d.editOf = r.referralId;
    const lines = (r.clinicalNote ?? '').split('\n');
    d.clinical = {
      indication: r.clinicalQuestion !== undefined || r.relevantHistory !== undefined ? lines.filter((l) => !/^(Question|History): /.test(l)).join('\n') : r.clinicalNote ?? '',
      question: r.clinicalQuestion ?? lines.find((l) => l.startsWith('Question: '))?.slice(10) ?? '',
      history: r.relevantHistory ?? lines.find((l) => l.startsWith('History: '))?.slice(9) ?? '',
      priority: (['Routine', 'Urgent', 'Emergency'].includes(r.priority) ? r.priority : 'Routine') as Priority,
      emergencyAck: r.priority === 'Emergency',
    };
    d.safety = { ...(r.safety ?? {}) };
    d.safetyNote = r.safetyNote ?? '';
    d.attachments = r.attachments ?? [];
    d.send = {
      consent: false,
      consentMethod: 'verbal',
      caregiverOn: Boolean(r.caregiver),
      caregiver: r.caregiver ? { ...r.caregiver, phone: splitPhone(r.caregiver.phone).phone } : { name: '', phone: '', relationship: '' },
      channels: r.link?.channels?.length ? r.link.channels : ['sms'],
    };
  }
  d.step = mode === 'edit' ? 'review' : 'clinical';
  return d;
}

/** Short title for draft lists. Name and scan only, never clinical details. */
export function draftTitle(d: ReferDraft): { title: string; sub: string } {
  return {
    title: clean(d.patient.name) || 'Unnamed patient',
    sub: d.scan.scanType ? scanLabel(d.scan) : 'No scan chosen yet',
  };
}

/** Legacy draft from the old app (localStorage) into the new shape. */
export function fromLegacy(old: { id: string; savedAt?: string; formData?: Record<string, string | undefined> }): ReferDraft {
  const f = old.formData ?? {};
  const d = emptyDraft('new');
  d.patient = patientFrom({ patientName: f.fullName ?? '', patientGender: f.gender ?? '', patientDob: f.dob ?? '', patientPhone: f.phone ?? '', patientEmail: f.email ?? '', patientAddress: f.address ?? '' });
  if (f.scanType || f.bodyPart) d.scan = { scanType: f.scanType ?? '', bodyParts: f.bodyPart ? [f.bodyPart] : [], contrastOption: (f.contrastOption as ContrastOption) || 'Not Specified' };
  d.clinical.indication = f.clinicalNote ?? '';
  d.updatedAt = old.savedAt ? Date.parse(old.savedAt) || Date.now() : Date.now();
  d.step = firstIncomplete(d);
  return d;
}

/** Can this referral still be changed? Not once the patient has booked or paid, or after cancelling. */
export function editable(r: ReferralV3): boolean {
  if (r.cancelledAt || r.status === 'Cancelled') return false;
  if (r.status === 'Expired') return false;
  if (r.paymentStatus === 'Paid') return false;
  if (r.facilityName && r.facilityName !== OPEN_REFERRAL && r.slot?.date) return false;
  return r.status === 'Submitted' || r.status === 'Booking in Progress';
}

/** The doctor can cancel until the patient pays, even after a booking (the booking is cancelled with it). */
export function cancellable(r: ReferralV3): boolean {
  if (r.cancelledAt || r.status === 'Cancelled' || r.status === 'Expired') return false;
  if (r.paymentStatus === 'Paid' || r.status === 'Paid') return false;
  return r.status !== 'Report Ready';
}

/* ---------- body parts that fit a scan ---------- */
/**
 * Until the catalog links body parts to scans (backend), keep the obvious pairs right:
 * a mammogram is of the breast; obstetric scans are ultrasound. Everything else stays open.
 */
export function partsFor(scanType: string, parts: string[]): { shown: string[]; filtered: boolean } {
  const k = shortScan(scanType);
  if (k === 'Mammogram') {
    const breast = parts.filter((p) => /breast/i.test(p));
    return breast.length ? { shown: breast, filtered: true } : { shown: parts, filtered: false };
  }
  if (k !== 'Ultrasound') {
    const shown = parts.filter((p) => !/obstetric|pregnan/i.test(p));
    return { shown, filtered: shown.length !== parts.length };
  }
  return { shown: parts, filtered: false };
}

/* ---------- repeat referrals ---------- */
export interface RepeatHit { referralId: string; createdAt: string; label: string }

/**
 * Same patient (by phone, else by name) with the same scan and body part in the last
 * 30 days, not cancelled. Avoids a second dose of radiation and a second bill.
 */
export function findRepeats(d: ReferDraft, refs: ReferralV3[] | undefined, now = Date.now(), days = 30): RepeatHit[] {
  if (!refs?.length) return [];
  const phone = (validatePhone(d.patient.dial, d.patient.phone).dest ?? '').replace(/\D/g, '');
  const name = clean(d.patient.name).toLowerCase();
  const wanted = d.scan.scanType ? d.scan.bodyParts.map((p) => `${shortScan(d.scan.scanType)}|${p.toLowerCase()}`) : [];
  if (!wanted.length || (!phone && !name)) return [];
  const out: RepeatHit[] = [];
  for (const r of refs) {
    if (r.status === 'Cancelled' || r.referralId === d.editOf) continue;
    const age = now - Date.parse(r.createdAt);
    if (!(age >= 0 && age <= days * 86_400_000)) continue;
    const rPhone = (r.patientPhone ?? '').replace(/\D/g, '');
    const same = phone && rPhone ? rPhone === phone : (r.patientName ?? '').trim().toLowerCase() === name;
    if (!same) continue;
    const theirs = scanOf(r).bodyParts.map((p) => `${shortScan(r.scanType)}|${p.toLowerCase()}`);
    const hit = theirs.find((t) => wanted.includes(t));
    if (hit) out.push({ referralId: r.referralId, createdAt: r.createdAt, label: hit.replace('|', ' ') });
  }
  return out;
}

/** Identifies a visit: scan type, body parts (any order) and contrast. */
export const visitKey = (v: { scanType: string; bodyParts: string[]; contrastOption?: string }) =>
  [v.scanType, [...v.bodyParts].sort().join('+'), v.contrastOption ?? ''].join('|');
