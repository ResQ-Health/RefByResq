// Rules for choosing a centre and time, booking changes from centres, and payments.
// Pure functions: shared by screens, the preview server and tests.
import { awaitingCentre } from '../domain/status';
import type { BookingEvent, CentreOption, CentreService, Referral, ReferralV3, Slot, WorkingDay } from '../contract/contract';
import { lagosYmd } from '../data/referrals';

const DAYS: WorkingDay['day'][] = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 'YYYY-MM-DD' → weekday name, read at noon Lagos time so it never slips a day. */
export function weekday(ymd: string): WorkingDay['day'] {
  return DAYS[new Date(`${ymd}T12:00:00+01:00`).getUTCDay()]!;
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00+01:00`);
  d.setUTCDate(d.getUTCDate() + n);
  return lagosYmd(d);
}

/** 'HH:MM' (24 h) or 'h:mm AM' → minutes after midnight; NaN when unreadable. */
export function toMinutes(t: string): number {
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)?$/i.exec(t.trim());
  if (!m) return Number.NaN;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const mer = (m[3] ?? '').toUpperCase();
  if (h > 23 || min > 59) return Number.NaN;
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  return h * 60 + min;
}

export function fmtTime(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Minutes after midnight in Lagos for a moment. */
function lagosMinutes(d: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/**
 * Times a centre could offer, from its working hours: one every `step` minutes, the
 * last one ending by closing time. Today's times start at least `leadMin` from now.
 * The patient app builds its times the same way (core API working_hours).
 */
export function slotsFromHours(hours: WorkingDay[], duration: number, from: string, days: number, now = new Date(), leadMin = 90, step = 30): { date: string; times: string[] }[] {
  const today = lagosYmd(now);
  const nowMin = lagosMinutes(now);
  const out: { date: string; times: string[] }[] = [];
  const len = Math.max(15, duration || 30);
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    if (date < today) continue;
    const wh = hours.find((h) => h.day === weekday(date));
    const times: string[] = [];
    if (wh?.isAvailable) {
      const start = toMinutes(wh.startTime);
      const end = toMinutes(wh.endTime);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        for (let m = start; m + len <= end; m += step) {
          if (date === today && m < nowMin + leadMin) continue;
          times.push(fmtTime(m));
        }
      }
    }
    out.push({ date, times });
  }
  return out;
}

/** "Mon–Fri" / "Mon–Sat" / "Mon, Wed, Fri" from working hours. */
export function openDays(hours: WorkingDay[]): string {
  const order: WorkingDay['day'][] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const open = order.filter((d) => hours.find((h) => h.day === d)?.isAvailable);
  if (!open.length) return 'Hours not listed';
  const idx = open.map((d) => order.indexOf(d));
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  const short = (d: string) => d.slice(0, 3);
  if (open.length === 7) return 'Open every day';
  if (run && open.length > 2) return `Open ${short(open[0]!)}–${short(open[open.length - 1]!)}`;
  return `Open ${open.map(short).join(', ')}`;
}

/** The service that best matches the scan asked for: same body part and contrast first. */
export function matchService(c: CentreOption, scan: { scanType: string; bodyPart: string; contrastOption?: string }): CentreService | null {
  const same = (a?: string | null, b?: string | null) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
  const candidates = c.services.filter((s) => same(s.scanType, scan.scanType));
  const score = (s: CentreService) =>
    (same(s.bodyPart, scan.bodyPart) ? 4 : s.bodyPart ? -10 : 0) +
    (scan.contrastOption && scan.contrastOption !== 'Not Specified' ? (same(s.contrast, scan.contrastOption) ? 2 : s.contrast ? -3 : 0) : 0);
  const best = candidates.map((s) => ({ s, v: score(s) })).filter((x) => x.v >= 0).sort((a, b) => b.v - a.v || a.s.price - b.s.price)[0];
  return best?.s ?? null;
}

/** A visit: one scan type, one or more body parts, at one centre. */
export interface VisitAsk { scanType: string; bodyParts: string[]; contrastOption?: string }
export interface VisitMatch { lines: { bodyPart: string | null; service: CentreService }[]; total: number; duration: number }

/**
 * The services a centre would use for a visit, or null when it cannot do every body part. A combined service
 * ("Abdomen & Pelvis") that names all the body parts wins over separate ones. A general service (no body part) covers
 * any body part, priced once per body part.
 */
export function matchVisit(c: CentreOption, ask: VisitAsk): VisitMatch | null {
  const parts = ask.bodyParts.filter(Boolean);
  if (!parts.length) return null;
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').trim();
  if (parts.length > 1) {
    const combined = c.services.find((s) => s.scanType.toLowerCase() === ask.scanType.toLowerCase() && s.bodyPart
      && parts.every((p) => norm(s.bodyPart!).split(/\s*(?:&|and|,)\s*/).includes(norm(p)))
      && (!ask.contrastOption || ask.contrastOption === 'Not Specified' || !s.contrast || s.contrast === ask.contrastOption));
    if (combined) return { lines: [{ bodyPart: combined.bodyPart, service: combined }], total: combined.price, duration: combined.duration };
  }
  const lines: VisitMatch['lines'] = [];
  for (const p of parts) {
    const svc = matchService(c, { scanType: ask.scanType, bodyPart: p, contrastOption: ask.contrastOption });
    if (!svc) return null;
    lines.push({ bodyPart: p, service: svc });
  }
  return { lines, total: lines.reduce((n, l) => n + l.service.price, 0), duration: lines.reduce((n, l) => n + l.service.duration, 0) };
}

export function slotDisplay(date: string, time: string): string {
  const d = new Date(`${date}T12:00:00+01:00`);
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  return `${day} at ${time}`;
}

/** True when the chosen time is still ahead (with a small margin), so a stale draft cannot book the past. */
export function slotStillAhead(slot: { date: string; time: string } | null | undefined, now = new Date(), marginMin = 30): boolean {
  if (!slot?.date || !slot.time) return false;
  const today = lagosYmd(now);
  if (slot.date > today) return true;
  if (slot.date < today) return false;
  return toMinutes(slot.time) >= lagosMinutes(now) + marginMin;
}

export function mapsUrl(address: { street?: string; city?: string; state?: string } | string, name?: string): string {
  const text = typeof address === 'string' ? address : [address.street, address.city, address.state].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, text].filter(Boolean).join(', '))}`;
}

/* ---------- booking changes from centres ---------- */
export function lastEvent(r: Pick<ReferralV3, 'bookingEvents'>): BookingEvent | null {
  const list = Array.isArray(r.bookingEvents) ? r.bookingEvents : [];
  return list.length ? [...list].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]! : null;
}

/** What the last centre event means for the doctor; null when nothing changed. */
export function eventView(e: BookingEvent | null): { label: string; tone: 'progress' | 'stopped' | 'neutral' | 'done'; needsRebook: boolean } | null {
  if (!e) return null;
  switch (e.type) {
    case 'accepted': return { label: 'Accepted by centre', tone: 'done', needsRebook: false };
    case 'rescheduled': return { label: 'Moved by centre', tone: 'progress', needsRebook: false };
    case 'expired': return { label: 'No answer from centre', tone: 'stopped', needsRebook: true };
    case 'declined': return { label: 'Declined by centre', tone: 'stopped', needsRebook: true };
    case 'cancelled_by_centre': return { label: 'Cancelled by centre', tone: 'stopped', needsRebook: true };
    case 'no_show': return { label: 'Missed appointment', tone: 'stopped', needsRebook: true };
    case 'completed': return { label: 'Scan done', tone: 'done', needsRebook: false };
  }
}

/* ---------- payments ---------- */
export interface PaymentRow { r: Referral; amount: number; paid: boolean; paidAt?: string; overdueDays: number }

/** Referrals with a price: who has paid, who has not, and totals. Cancelled ones are left out. */
export function payments(refs: Referral[] | undefined, now = Date.now()) {
  const rows: PaymentRow[] = (refs ?? [])
    // Leave out cancelled referrals, bookings a centre declined, cancelled or never answered, and bookings still waiting for
    // a centre to accept: nobody can pay for those.
    .filter((r) => r.status !== 'Cancelled' && !['declined', 'expired', 'cancelled_by_centre', 'no_show'].includes(lastEvent(r as ReferralV3)?.type ?? '') && !awaitingCentre(r as ReferralV3) && r.facilityName && r.facilityName !== 'Patient Choice (Open Referral)' && Number(r.facilityPrice) > 0)
    .map((r) => {
      const paid = r.paymentStatus === 'Paid';
      const created = Date.parse(r.createdAt);
      return {
        r,
        amount: Number(r.facilityPrice) || 0,
        paid,
        paidAt: r.paymentDetails?.paidAt,
        overdueDays: paid || Number.isNaN(created) ? 0 : Math.max(0, Math.floor((now - created) / 86_400_000)),
      };
    });
  const unpaid = rows.filter((x) => !x.paid).sort((a, b) => b.overdueDays - a.overdueDays);
  const paid = rows.filter((x) => x.paid).sort((a, b) => Date.parse(b.paidAt ?? b.r.createdAt) - Date.parse(a.paidAt ?? a.r.createdAt));
  const month = lagosYmd(new Date(now)).slice(0, 7);
  const paidThisMonth = paid.filter((x) => lagosYmd(new Date(Date.parse(x.paidAt ?? x.r.createdAt))).slice(0, 7) === month);
  return {
    unpaid,
    paid,
    totals: {
      awaiting: unpaid.reduce((n, x) => n + x.amount, 0),
      awaitingCount: unpaid.length,
      paidMonth: paidThisMonth.reduce((n, x) => n + x.amount, 0),
      paidMonthCount: paidThisMonth.length,
    },
  };
}

export type { Slot };
