// The design system's rule: booking, payment and delivery are separate states, each shown
// with its own word. The server keeps one `status` plus `paymentStatus` and sync flags, so
// this file derives the three from what the server sends. Screens never read raw status.
import type { BookingEvent, Referral } from '../contract/contract';

/** Latest centre event (Phase 4), if the server sends any. */
export function latestEvent(r: { bookingEvents?: BookingEvent[] }): BookingEvent | null {
  const l = Array.isArray(r.bookingEvents) ? r.bookingEvents : [];
  return l.length ? l.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a)) : null;
}

export type Tone = 'neutral' | 'progress' | 'done' | 'stopped';
export interface StateView {
  label: string;
  tone: Tone;
}

const OPEN = 'Patient Choice (Open Referral)';

export function hasCentre(r: Pick<Referral, 'facilityName'>): boolean {
  return Boolean(r.facilityName) && r.facilityName !== OPEN;
}

type WithRequest = { centreRequest?: { confirmBy: string; acceptedAt?: string | null } | null; bookingEvents?: BookingEvent[] };

/** A request centre has the booking and has not answered yet: the patient cannot pay. */
export function awaitingCentre(r: Pick<Referral, 'status' | 'facilityName'> & WithRequest): boolean {
  const req = (r as WithRequest).centreRequest;
  if (!req || req.acceptedAt || !hasCentre(r) || ['Cancelled', 'Expired', 'Report Ready'].includes(r.status)) return false;
  const ev = latestEvent(r as WithRequest);
  return !ev || ev.type === 'rescheduled';
}

export function bookingState(r: Pick<Referral, 'status' | 'facilityName' | 'clinicianSyncStatus' | 'patientSyncStatus'>): StateView {
  if (r.status === 'Expired') return { label: 'Expired', tone: 'stopped' };
  if (r.status === 'Cancelled') return { label: 'Cancelled', tone: 'neutral' };
  const ev = latestEvent(r as { bookingEvents?: BookingEvent[] });
  if (ev?.type === 'declined') return { label: 'Declined by centre', tone: 'stopped' };
  if (ev?.type === 'expired') return { label: 'No answer from centre', tone: 'stopped' };
  if (ev?.type === 'accepted') return { label: 'Confirmed', tone: 'done' };
  if (ev?.type === 'cancelled_by_centre') return { label: 'Cancelled by centre', tone: 'stopped' };
  if (ev?.type === 'no_show') return { label: 'Missed appointment', tone: 'stopped' };
  if (hasCentre(r) && r.clinicianSyncStatus === 'Failed' && r.patientSyncStatus === 'Failed') {
    return { label: 'Booking failed', tone: 'stopped' };
  }
  if (!hasCentre(r)) return { label: 'Not booked', tone: 'neutral' };
  if (awaitingCentre(r as Referral & WithRequest)) return { label: 'Waiting for centre', tone: 'progress' };
  if (['Confirmed', 'Completed', 'Report Ready', 'Paid'].includes(r.status)) return { label: 'Confirmed', tone: 'done' };
  return { label: 'Booking pending', tone: 'progress' };
}

export function paymentState(r: Pick<Referral, 'paymentStatus' | 'facilityName' | 'facilityPrice'> & { status?: Referral['status'] }): StateView {
  if (r.paymentStatus === 'Paid') return { label: 'Paid', tone: 'done' };
  if (r.status === 'Cancelled') return { label: 'Not needed', tone: 'neutral' };
  const ev = latestEvent(r as { bookingEvents?: BookingEvent[] });
  if (ev && ['declined', 'expired', 'cancelled_by_centre', 'no_show'].includes(ev.type)) return { label: 'On hold', tone: 'neutral' };
  if (!hasCentre(r)) return { label: 'Not initiated', tone: 'neutral' };
  if (awaitingCentre(r as Referral & WithRequest)) return { label: 'After centre accepts', tone: 'neutral' };
  return { label: 'Payment pending', tone: 'progress' };
}

export function deliveryState(r: Pick<Referral, 'status'> & { bookingEvents?: BookingEvent[] }): StateView | null {
  if (r.status !== 'Report Ready' && latestEvent(r)?.type === 'completed') return { label: 'Scan done', tone: 'done' };
  switch (r.status) {
    // 'Completed' is set by the clinician-book proxy when the centre booking succeeds,
    // not when the scan happens, so it says nothing about delivery.
    case 'Report Ready':
      return { label: 'Report ready', tone: 'done' };
    default:
      return null; // nothing to show until the exam happens
  }
}

/** What needs the doctor, with a short reason. Null when nothing does. */
export function attention(r: Referral, now = Date.now()): { reason: string; tone: Tone; action: string } | null {
  if (r.status === 'Cancelled') return null;
  const booking = bookingState(r);
  if (booking.tone === 'stopped' && booking.label === 'Booking failed') return { reason: 'Booking failed', tone: 'stopped', action: 'Retry' };
  if (booking.tone === 'stopped' && r.paymentStatus !== 'Paid' || booking.label === 'Missed appointment') return { reason: booking.label, tone: 'stopped', action: 'Rebook' };
  const ev = latestEvent(r as { bookingEvents?: BookingEvent[] });
  if (ev?.type === 'rescheduled' && Date.now() - Date.parse(ev.at) < 3 * 86_400_000) return { reason: 'Moved by centre', tone: 'progress', action: 'Review' };
  if (hasCentre(r) && r.paymentStatus !== 'Paid' && !awaitingCentre(r as Referral & WithRequest)) {
    const days = Math.floor((now - new Date(r.createdAt).getTime()) / 86_400_000);
    if (days >= 2) return { reason: `Unpaid ${days} days`, tone: 'progress', action: 'Remind' };
  }
  if (r.status === 'Report Ready') return { reason: 'Report ready', tone: 'done', action: 'Review' };
  return null;
}

/** "MRI brain, with contrast" from the catalog's long names. */
export function examLabel(r: Pick<Referral, 'scanType' | 'bodyPart' | 'contrastOption'>): string {
  const short = r.scanType.replace(/\s*\(.*\)\s*/, '').replace(/ Scan$/, '').trim();
  const part = r.bodyPart ? r.bodyPart.toLowerCase() : '';
  const contrast = r.contrastOption === 'With Contrast' ? ', with contrast' : r.contrastOption === 'Without Contrast' ? ', without contrast' : '';
  return `${short}${part ? ' ' + part : ''}${contrast}`;
}
