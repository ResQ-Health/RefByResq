import { describe, expect, it } from 'vitest';
import { addDays, eventView, fmtTime, matchService, matchVisit, openDays, payments, slotStillAhead, slotsFromHours, toMinutes, weekday } from './model';
import type { CentreOption, Referral, WorkingDay } from '../contract/contract';
import { emptyDraft, emptyScan, setBookingEnabled, stepsFor, toBody, validateCentre } from '../refer/model';

const WEEK: WorkingDay[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((day) => ({ day: day as WorkingDay['day'], isAvailable: true, startTime: '08:00', endTime: '10:00' }));
// 2026-12-15 is a Tuesday; 10:00 Lagos = 09:00 UTC.
const NOW = new Date('2026-12-15T09:00:00Z');

describe('time helpers', () => {
  it('reads both clock styles', () => {
    expect(toMinutes('08:30')).toBe(510);
    expect(toMinutes('2:00 PM')).toBe(840);
    expect(toMinutes('12:15 AM')).toBe(15);
    expect(Number.isNaN(toMinutes('25:00'))).toBe(true);
    expect(fmtTime(840)).toBe('2:00 PM');
  });
  it('knows weekdays and crosses months', () => {
    expect(weekday('2026-12-15')).toBe('Tuesday');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
  it('summarises opening days', () => {
    expect(openDays(WEEK)).toBe('Open Mon–Fri');
  });
});

describe('slots from working hours', () => {
  it('fits the service length before closing and skips times too soon today', () => {
    const days = slotsFromHours(WEEK, 45, '2026-12-15', 2, NOW);
    expect(days[0]!.times).toEqual([]); // 10:00 now + 90 min lead: nothing left today
    expect(days[1]!.times).toEqual(['8:00 AM', '8:30 AM', '9:00 AM']); // 9:15 would end after 10:00
  });
  it('gives no times on closed days', () => {
    const sat = slotsFromHours(WEEK, 30, '2026-12-19', 1, NOW);
    expect(sat[0]!.times).toEqual([]);
  });
  it('knows when a chosen time has passed', () => {
    expect(slotStillAhead({ date: '2026-12-15', time: '9:00 AM' }, NOW)).toBe(false);
    expect(slotStillAhead({ date: '2026-12-15', time: '11:00 AM' }, NOW)).toBe(true);
    expect(slotStillAhead({ date: '2026-12-16', time: '8:00 AM' }, NOW)).toBe(true);
  });
});

describe('matching a centre service', () => {
  const c = {
    providerId: 'p', name: 'X', address: {}, area: 'A', workingHours: WEEK,
    services: [
      { serviceId: 'ct', name: 'CT', scanType: 'CT Scan (Computed Tomography)', bodyPart: null, contrast: null, price: 80000, duration: 30 },
      { serviceId: 'ctc', name: 'CT contrast', scanType: 'CT Scan (Computed Tomography)', bodyPart: null, contrast: 'With Contrast', price: 110000, duration: 45 },
      { serviceId: 'ctknee', name: 'CT knee', scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Knee', contrast: null, price: 70000, duration: 30 },
    ],
  } as CentreOption;
  it('prefers the same body part, then the asked contrast', () => {
    expect(matchService(c, { scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Knee' })?.serviceId).toBe('ctknee');
    expect(matchService(c, { scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Chest', contrastOption: 'With Contrast' })?.serviceId).toBe('ctc');
    expect(matchService(c, { scanType: 'CT Scan (Computed Tomography)', bodyPart: 'Chest' })?.serviceId).toBe('ct');
    expect(matchService(c, { scanType: 'X-Ray', bodyPart: 'Chest' })).toBeNull();
  });
});

describe('booking in the referral', () => {
  it('adds the centre step only when booking is available', () => {
    setBookingEnabled(false);
    expect(stepsFor(emptyDraft())).not.toContain('centre');
    setBookingEnabled(true);
    expect(stepsFor(emptyDraft())).toContain('centre');
    setBookingEnabled(false);
  });
  it('needs one centre and a time when booking now', () => {
    const d = emptyDraft();
    d.scan = { ...emptyScan(), scanType: 'X-Ray', bodyParts: ['Chest', 'Knee'] };
    d.booking = { mode: 'now', choice: null };
    expect(validateCentre(d, NOW).centre).toBeTruthy();
    d.booking.choice = { providerId: 'p', serviceId: 's', name: 'X', address: 'A', area: 'A', price: 15000, duration: 15, slot: null };
    expect(validateCentre(d, NOW).slot).toBeTruthy();
    d.booking.choice.slot = { date: '2026-12-15', time: '8:00 AM' };
    expect(validateCentre(d, NOW).slot).toMatch(/passed/);
    d.booking.choice.slot = { date: '2026-12-20', time: '8:00 AM' };
    expect(validateCentre(d, NOW)).toEqual({});
  });
  it('sends the centre and time to the server, or an open referral', () => {
    const d = emptyDraft();
    d.patient.phone = '08030000014';
    d.scan = { ...emptyScan(), scanType: 'X-Ray', bodyParts: ['Chest'] };
    expect(toBody(d).facilityName).toBe('Patient Choice (Open Referral)');
    d.booking = { mode: 'now', choice: { providerId: 'p1', serviceId: 's1', name: 'Northgate', address: '12 Road, Ikeja', area: 'Ikeja', price: 15000, duration: 15, slot: { date: '2026-12-16', time: '9:00 AM' } } };
    const b = toBody(d);
    expect(b).toMatchObject({ providerId: 'p1', serviceId: 's1', facilityName: 'Northgate', facilityPrice: 15000, slot: { date: '2026-12-16', time: '9:00 AM' } });
    expect(b.slot?.display).toMatch(/16 Dec at 9:00 AM/);
  });
  it('sends every service of the visit and the total', () => {
    const d = emptyDraft();
    d.patient.phone = '08030000014';
    d.scan = { ...emptyScan(), scanType: 'X-Ray', bodyParts: ['Chest', 'Knee'] };
    d.booking = { mode: 'now', choice: { providerId: 'p1', serviceId: 's1', name: 'Northgate', address: 'A', area: 'Ikeja', price: 30000, duration: 30, slot: { date: '2026-12-16', time: '9:00 AM' },
      services: [{ serviceId: 's1', name: 'X-Ray', bodyPart: 'Chest', price: 15000 }, { serviceId: 's2', name: 'X-Ray', bodyPart: 'Knee', price: 15000 }] } };
    expect(toBody(d)).toMatchObject({ serviceId: 's1', serviceIds: ['s1', 's2'], facilityPrice: 30000 });
  });
});

describe('one centre for the whole visit', () => {
  const centre = (services: CentreOption['services']): CentreOption => ({ providerId: 'p', name: 'C', address: {}, area: 'A', workingHours: [], services });
  const svc = (id: string, bodyPart: string | null, price: number): CentreOption['services'][number] => ({ serviceId: id, name: id, scanType: 'CT Scan (Computed Tomography)', bodyPart, contrast: null, price, duration: 20 });
  const ask = (bodyParts: string[]) => ({ scanType: 'CT Scan (Computed Tomography)', bodyParts });
  it('prices a general service once per body part', () => {
    const m = matchVisit(centre([svc('ct', null, 50000)]), ask(['Chest', 'Abdomen']));
    expect(m).toMatchObject({ total: 100000, duration: 40 });
    expect(m!.lines.map((l) => l.bodyPart)).toEqual(['Chest', 'Abdomen']);
  });
  it('prefers a combined service that names every body part', () => {
    const m = matchVisit(centre([svc('a', 'Abdomen', 60000), svc('p', 'Pelvis', 60000), svc('ap', 'Abdomen and Pelvis', 90000)]), ask(['Pelvis', 'Abdomen']));
    expect(m).toMatchObject({ total: 90000 });
    expect(m!.lines).toHaveLength(1);
  });
  it('leaves out a centre that cannot do every body part', () => {
    expect(matchVisit(centre([svc('b', 'Brain', 50000), svc('c', 'Chest', 50000)]), ask(['Brain', 'Knee']))).toBeNull();
  });
});

describe('centre events and payments', () => {
  it('asks to re-book when a centre declines or the patient misses it', () => {
    expect(eventView({ type: 'declined', at: '' })?.needsRebook).toBe(true);
    expect(eventView({ type: 'no_show', at: '' })?.needsRebook).toBe(true);
    expect(eventView({ type: 'rescheduled', at: '' })?.needsRebook).toBe(false);
  });
  it('totals what is waiting and what was paid this month, without cancelled ones', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    const r = (id: string, p: Partial<Referral>) => ({ referralId: id, facilityName: 'Northgate', facilityPrice: 10000, paymentStatus: 'Pending', status: 'Booking in Progress', createdAt: '2026-12-10T10:00:00Z', ...p }) as Referral;
    const out = payments([
      r('a', {}),
      r('b', { paymentStatus: 'Paid', paymentDetails: { method: 'card', reference: 'x', paidAt: '2026-12-12T10:00:00Z' } }),
      r('c', { paymentStatus: 'Paid', paymentDetails: { method: 'card', reference: 'y', paidAt: '2026-11-12T10:00:00Z' } }),
      r('d', { status: 'Cancelled' }),
      r('e', { facilityName: 'Patient Choice (Open Referral)', facilityPrice: 0 }),
    ], now);
    expect(out.totals).toEqual({ awaiting: 10000, awaitingCount: 1, paidMonth: 10000, paidMonthCount: 1 });
    expect(out.unpaid[0]!.overdueDays).toBe(5);
  });
});
