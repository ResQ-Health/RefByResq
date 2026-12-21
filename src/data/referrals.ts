import { useMemo } from 'react';
import type { BookingEvent, ClinicianAppointment, PatientDirectoryEntry, Referral } from '../contract/contract';
import { apiChecked, api } from '../api/client';
import { ReferralListSchema } from '../api/schemas';
import { setData, peek, useResource } from './store';
import { attention, awaitingCentre, bookingState, deliveryState, hasCentre, latestEvent, paymentState, type Tone } from '../domain/status';

const fetchReferrals = async (signal: AbortSignal): Promise<Referral[]> => {
  const res = await apiChecked('GET /referrals', ReferralListSchema, { signal });
  // Newest first, whatever order the server sends.
  return (res.referrals as unknown as Referral[]).slice().sort((a, b) => time(b.createdAt) - time(a.createdAt));
};

const fetchAppointments = async (signal: AbortSignal): Promise<ClinicianAppointment[]> => {
  const res = await api('GET /referrals/clinician-appointments', { signal });
  return Array.isArray(res.appointments) ? res.appointments.map(normaliseAppointment).filter((a): a is ClinicianAppointment => a !== null) : [];
};

/**
 * The list mixes three sources (core API, appointments collection, referrals), and items
 * from the core API are passed through unchanged. Keep only real scheduled visits, with
 * every field the screens read present and the date as YYYY-MM-DD (Lagos).
 */
export function normaliseAppointment(raw: unknown): ClinicianAppointment | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Partial<ClinicianAppointment> & Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const id = s(a.id ?? a._id ?? a.appointmentId ?? a.referralId);
  if (!id) return null;
  const slotDate = s(a.slot?.date);
  const time = s(a.slot?.time || a.start_time);
  // The server fills `date` with the referral's creation day when no slot was chosen.
  // Without a slot date or a time it is not a visit yet.
  if (!slotDate && !time) return null;
  const ymd = toYmd(slotDate || s(a.date));
  if (!ymd) return null;
  return {
    ...a,
    id,
    referralId: s(a.referralId) || undefined,
    patientName: s(a.patientName) || 'Patient',
    scanType: s(a.scanType) || 'Scan',
    bodyPart: s(a.bodyPart),
    facilityName: s(a.facilityName) || 'Centre',
    slot: { date: ymd, time, display: s(a.slot?.display) },
    date: ymd,
    start_time: time,
    status: s(a.status),
    paymentStatus: s(a.paymentStatus) || 'Pending',
    createdAt: s(a.createdAt),
  } as ClinicianAppointment;
}

function toYmd(v: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : lagosYmd(d);
}

/** Visits whose referral was cancelled or expired are not shown. */
export function liveAppointments(list: ClinicianAppointment[] | undefined, refs: Referral[] | undefined): ClinicianAppointment[] {
  if (!list) return [];
  const byId = new Map((refs ?? []).map((r) => [r.referralId, r]));
  return list.filter((a) => {
    const r = a.referralId ? byId.get(a.referralId) : undefined;
    return !r || (r.status !== 'Cancelled' && r.status !== 'Expired');
  });
}

export const useReferrals = () => useResource('referrals', fetchReferrals);

/** Put a created or changed referral into the cached list at once, newest first. */
export function upsertReferral(r: Referral): void {
  const list = peek<Referral[]>('referrals') ?? [];
  const rest = list.filter((x) => x.referralId !== r.referralId);
  setData('referrals', [r, ...rest].sort((a, b) => time(b.createdAt) - time(a.createdAt)));
}
const fetchPatients = async (signal: AbortSignal): Promise<PatientDirectoryEntry[]> => {
  const res = await api('GET /patients', { signal });
  return Array.isArray(res.patients) ? res.patients : [];
};

export const usePatientDirectory = () => useResource('patients', fetchPatients);

export function time(v: string | undefined | null): number {
  const t = v ? new Date(v).getTime() : Number.NaN;
  return Number.isNaN(t) ? 0 : t;
}

/* ---------- Attention ---------- */
export interface AttentionItem { referral: Referral; reason: string; tone: Tone; action: string }
export function attentionList(refs: Referral[] | undefined, now = Date.now()): AttentionItem[] {
  if (!refs) return [];
  const rank: Record<Tone, number> = { stopped: 0, progress: 1, done: 2, neutral: 3 };
  return refs
    .map((r) => ({ referral: r, a: attention(r, now) }))
    .filter((x): x is { referral: Referral; a: NonNullable<ReturnType<typeof attention>> } => x.a !== null)
    .map(({ referral, a }) => ({ referral, ...a }))
    .sort((x, y) => rank[x.tone] - rank[y.tone]);
}

/* ---------- Patients (referred patients merged with GET /api/patients directory) ---------- */
export interface PatientSummary {
  key: string;
  name: string;
  email: string;
  phone: string;
  gender: string;
  dob: string;
  address: string;
  referrals: Referral[];
  last: Referral | null;
  referred: boolean;
}

/** Opaque id for addresses, so a patient's email or phone never appears in a URL or browser history. */
export function opaqueKey(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 'p' + (h >>> 0).toString(36);
}

export function identityOf(r: Pick<Referral, 'patientEmail' | 'patientPhone' | 'patientName'>): string {
  const email = (r.patientEmail ?? '').trim().toLowerCase();
  if (email) return 'e:' + email;
  const phone = (r.patientPhone ?? '').replace(/\D/g, '').replace(/^234/, '0');
  if (phone.length >= 7) return 't:' + phone;
  return 'n:' + (r.patientName ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function buildPatients(refs: Referral[] | undefined, directory?: PatientDirectoryEntry[]): PatientSummary[] {
  const map = new Map<string, PatientSummary>();
  for (const r of refs ?? []) {
    const key = opaqueKey(identityOf(r));
    const p = map.get(key);
    if (!p) {
      map.set(key, { key, name: r.patientName, email: r.patientEmail, phone: r.patientPhone, gender: r.patientGender, dob: r.patientDob, address: r.patientAddress, referrals: [r], last: r, referred: true });
    } else {
      p.referrals.push(r);
      // Fill gaps from older referrals; the newest non-empty value wins.
      p.email ||= r.patientEmail;
      p.phone ||= r.patientPhone;
      p.gender ||= r.patientGender;
      p.dob ||= r.patientDob;
      p.address ||= r.patientAddress;
    }
  }
  const list = [...map.values()].sort((a, b) => time(b.last?.createdAt) - time(a.last?.createdAt));
  for (const d of directory ?? []) {
    const id = identityOf({ patientEmail: d.email, patientPhone: d.phone, patientName: d.name });
    const key = opaqueKey(id);
    if (map.has(key)) continue;
    const p: PatientSummary = {
      key,
      name: d.name || 'Patient',
      email: d.email || '',
      phone: d.phone || '',
      gender: d.gender && d.gender !== 'Not specified' ? d.gender : '',
      dob: d.dob || '',
      address: d.address || '',
      referrals: [],
      last: null,
      referred: false,
    };
    map.set(key, p);
    list.push(p);
  }
  return list;
}

export const useAppointments = () => useResource('appointments', fetchAppointments);

export function usePatients() {
  const refs = useReferrals();
  const dir = usePatientDirectory();
  const patients = useMemo(() => buildPatients(refs.data, dir.data), [refs.data, dir.data]);
  const loading = (refs.loading && dir.loading) || (!refs.data && !dir.data && (refs.loading || dir.loading));
  const reload = async () => { await Promise.all([refs.reload(), dir.reload()]); };
  return {
    data: refs.data,
    loading,
    refreshing: refs.refreshing || dir.refreshing,
    error: !dir.data ? refs.error ?? dir.error : undefined,
    reload,
    patients,
  };
}

/* ---------- Days (Lagos time) ---------- */
const TZ = 'Africa/Lagos';
export function lagosYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function dayLabel(ymd: string, now = new Date()): string {
  const today = lagosYmd(now);
  const tomorrow = lagosYmd(new Date(now.getTime() + 86_400_000));
  const yesterday = lagosYmd(new Date(now.getTime() - 86_400_000));
  if (ymd === today) return 'Today';
  if (ymd === tomorrow) return 'Tomorrow';
  if (ymd === yesterday) return 'Yesterday';
  const d = new Date(`${ymd}T12:00:00+01:00`);
  if (Number.isNaN(d.getTime())) return 'Date to confirm';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

/** "10:30 AM" → minutes since midnight, for sorting. Unknown times sort last. */
export function minutesOf(t: string | undefined): number {
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)?$/i.exec((t ?? '').trim());
  if (!m) return 24 * 60;
  let h = Number(m[1]) % 12;
  if ((m[3] ?? '').toUpperCase() === 'PM') h += 12;
  if (!m[3] && Number(m[1]) >= 12) h = Number(m[1]);
  return h * 60 + Number(m[2]);
}

export interface DayGroup<T> { ymd: string; label: string; items: T[] }
export function groupAppointments(list: ClinicianAppointment[] | undefined, now = new Date()): { upcoming: DayGroup<ClinicianAppointment>[]; past: DayGroup<ClinicianAppointment>[] } {
  const today = lagosYmd(now);
  const groups = new Map<string, ClinicianAppointment[]>();
  for (const a of list ?? []) {
    const ymd = (a.slot?.date || a.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
    groups.set(ymd, [...(groups.get(ymd) ?? []), a]);
  }
  const all = [...groups.entries()].map(([ymd, items]) => ({
    ymd,
    label: dayLabel(ymd, now),
    items: items.sort((x, y) => minutesOf(x.slot?.time || x.start_time) - minutesOf(y.slot?.time || y.start_time)),
  }));
  return {
    upcoming: all.filter((g) => g.ymd >= today).sort((a, b) => a.ymd.localeCompare(b.ymd)),
    past: all.filter((g) => g.ymd < today).sort((a, b) => b.ymd.localeCompare(a.ymd)),
  };
}

/* ---------- Journey ---------- */
/** One step of the referral's history: what happens at this stage, or what happened, and when if known. */
export interface Step { label: string; state: 'done' | 'current' | 'todo' | 'failed'; note?: string; detail: string; at?: string }

type JourneyInput = Referral & {
  bookingEvents?: BookingEvent[];
  link?: { sentAt?: string; channels?: string[]; openedAt?: string };
  paymentDetails?: { paidAt?: string };
};

/** The referral's history as five steps, each with a plain line for the doctor, from what the server knows today. */
export function journey(input: Referral): Step[] {
  const r = input as JourneyInput;
  const booking = bookingState(r);
  const payment = paymentState(r);
  const delivery = deliveryState(r);
  const booked = booking.tone === 'done';
  const paid = payment.tone === 'done';
  const ev = latestEvent(r);
  // No server status means "scanned" yet: a report, or the centre's "completed" event, implies it.
  const scanned = r.status === 'Report Ready' || ev?.type === 'completed';
  const report = r.status === 'Report Ready';
  const declined = ev?.type === 'declined' || ev?.type === 'cancelled_by_centre';
  const noAnswer = ev?.type === 'expired';
  const waiting = awaitingCentre(r as Referral & { centreRequest?: { confirmBy: string; acceptedAt?: string | null } | null });
  const failed = (booking.tone === 'stopped' && booking.label !== 'Expired') || declined;
  const first = r.patientName?.trim().split(/\s+/)[0] || 'Your patient';
  const centre = hasCentre(r) ? r.facilityName : '';
  const told = `${first} has been notified.`;

  // One short, reusable line per state (no names of centres, dates or times: the cards above show those).
  const sent: Step = { label: 'Sent', state: 'done', at: r.link?.sentAt || r.createdAt, detail: r.link?.openedAt ? `${told} ${first} opened the link.` : told };

  let bookDetail: string;
  if (noAnswer) bookDetail = `Book another centre, or ${first} can choose one.`;
  else if (declined) bookDetail = `Book another centre, or ${first} can choose one.`;
  else if (failed) bookDetail = booking.label === 'Booking failed' ? `Book again, or ${first} can choose a centre.` : `${booking.label}.`;
  else if (ev?.type === 'rescheduled') bookDetail = `New time set by the centre. ${told}`;
  else if (waiting) bookDetail = `Sent to the centre. ${told}`;
  else if (ev?.type === 'accepted') bookDetail = `The centre accepted. ${first} has been sent the payment link.`;
  else if (booked) bookDetail = centre ? `Confirmed by the centre. ${told}` : `${first} booked a centre.`;
  else if (centre) bookDetail = 'Waiting for the centre to confirm.';
  else bookDetail = `${first} chooses a centre and time.`;
  const book: Step = { label: centre ? 'Booked' : 'Patient books', state: failed ? 'failed' : booked ? 'done' : 'todo', note: noAnswer ? 'No answer from centre' : waiting ? 'Waiting for centre' : failed ? (declined ? 'Declined by centre' : booking.label === 'Booking failed' ? 'Did not reach the centre' : booking.label) : ev?.type === 'rescheduled' ? 'Moved by centre' : undefined, detail: bookDetail };

  const pay: Step = paid
    ? { label: 'Paid', state: 'done', at: r.paymentDetails?.paidAt, detail: `${first} paid. The booking is secured.` }
    : waiting
      ? { label: 'Paid', state: 'todo', detail: `${first} can pay once the centre accepts.` }
      : failed && !booked
      ? { label: 'Paid', state: 'todo', detail: 'Nothing to pay until a centre accepts.' }
      : !centre
      ? { label: 'Paid', state: 'todo', detail: `${first} pays after booking a centre.` }
      : { label: 'Paid', state: 'todo', detail: `Waiting for ${first} to pay.` };
  const scan: Step = scanned
    ? { label: 'Scanned', state: 'done', at: ev?.type === 'completed' ? ev.at : undefined, detail: `${first} had the scan.` }
    : { label: 'Scanned', state: 'todo', detail: 'The centre marks this after the visit.' };
  const rep: Step = report
    ? { label: 'Report ready', state: 'done', note: delivery?.label, detail: `Ready to read. ${told}` }
    : { label: 'Report ready', state: 'todo', detail: `It comes here, and ${first} is notified.` };

  const steps: Step[] = [sent, book, pay, scan, rep];
  if (r.status === 'Cancelled' || (r as { cancelledAt?: string }).cancelledAt) {
    const reason = (r as { cancelReason?: string }).cancelReason;
    return [...steps.filter((x) => x.state === 'done'), { label: 'Cancelled', state: 'failed', at: (r as { cancelledAt?: string }).cancelledAt, detail: `${reason ? `${reason}. ` : 'Referral cancelled. '}${first} has been notified.` }];
  }
  const firstOpen = steps.findIndex((s) => s.state === 'todo' || s.state === 'failed');
  if (firstOpen > 0 && steps[firstOpen]!.state === 'todo') steps[firstOpen]!.state = 'current';
  return steps;
}
