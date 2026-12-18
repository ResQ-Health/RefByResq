import { describe, expect, it } from 'vitest';
import { journey, liveAppointments, normaliseAppointment } from './referrals';
import { bookingState, deliveryState } from '../domain/status';
import type { Referral } from '../contract/contract';

describe('appointments from the server', () => {
  it('drops a referral the server lists with only its creation date', () => {
    expect(normaliseAppointment({ id: 'R1', date: '2026-12-10', start_time: '', slot: { date: '', time: '', display: '' } })).toBeNull();
  });
  it('keeps a real visit and reads a non-ISO date', () => {
    const a = normaliseAppointment({ id: 'A1', slot: { date: 'Tue Dec 16 2026', time: '10:30 AM', display: '' } });
    expect(a?.date).toBe('2026-12-16');
    expect(a?.patientName).toBe('Patient');
    expect(a?.scanType).toBe('Scan');
  });
  it('drops items with no id or an unreadable date', () => {
    expect(normaliseAppointment({ slot: { date: '2026-12-16', time: '9:00 AM' } })).toBeNull();
    expect(normaliseAppointment({ id: 'x', date: 'soon', start_time: '9:00 AM' })).toBeNull();
  });
  it('hides visits of cancelled referrals', () => {
    const list = [normaliseAppointment({ id: 'a', referralId: 'R1', date: '2026-12-16', start_time: '9:00 AM' })!];
    expect(liveAppointments(list, [{ referralId: 'R1', status: 'Cancelled' } as Referral])).toHaveLength(0);
    expect(liveAppointments(list, [{ referralId: 'R1', status: 'Confirmed' } as Referral])).toHaveLength(1);
  });
});

describe('Completed means booked, not scanned', () => {
  const r = { status: 'Completed', facilityName: 'Northgate Imaging', paymentStatus: 'Pending', clinicianSyncStatus: 'Synced', patientSyncStatus: 'Synced', createdAt: '' } as Referral;
  it('shows as confirmed booking with no delivery claim', () => {
    expect(bookingState(r).label).toBe('Confirmed');
    expect(deliveryState(r)).toBeNull();
  });
  it('does not tick Scanned in the journey', () => {
    const steps = journey(r);
    expect(steps.find((s) => s.label === 'Booked')?.state).toBe('done');
    expect(steps.find((s) => s.label === 'Scanned')?.state).not.toBe('done');
  });
});

describe('Referral history lines', () => {
  const open = { referralId: 'R1', status: 'Submitted', patientName: 'Ada Obi', patientEmail: 'a@b.co', facilityName: 'Patient Choice (Open Referral)', paymentStatus: 'Pending', createdAt: '2026-12-17T09:00:00Z' } as Referral;
  it('says the link went out and the patient chooses next', () => {
    const [sent, book, pay] = journey(open);
    expect(sent!.detail).toBe('Ada has been notified.');
    expect(book!.label).toBe('Patient books');
    expect(book!.state).toBe('current');
    expect(book!.detail).toMatch(/chooses a centre/);
    expect(pay!.detail).toBe('Ada pays after booking a centre.');
  });
  it('shows a declined booking as needing attention', () => {
    const r = { ...open, status: 'Booking in Progress', facilityName: 'Northgate', slot: { date: '2026-12-20', time: '10:00 AM', display: 'Sat 20 Dec at 10:00 AM' }, bookingEvents: [{ type: 'declined', at: '2026-12-18T09:00:00Z' }] } as unknown as Referral;
    const book = journey(r)[1]!;
    expect(book.state).toBe('failed');
    expect(book.detail).toMatch(/^Book another centre/);
  });
});
