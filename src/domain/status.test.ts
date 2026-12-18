import { describe, expect, it } from 'vitest';
import { attention, awaitingCentre, bookingState, deliveryState, examLabel, paymentState } from './status';
import { mockReferrals } from '../api/mock/data';
import { payments } from '../book/model';
import { journey } from '../data/referrals';

const base = mockReferrals[0]!;

describe('status mapping', () => {
  it('open referral is not booked and payment not initiated', () => {
    const r = { ...base, facilityName: 'Patient Choice (Open Referral)', status: 'Submitted' as const, paymentStatus: 'Pending' as const };
    expect(bookingState(r).label).toBe('Not booked');
    expect(paymentState(r).label).toBe('Not initiated');
  });
  it('failed sync on both sides is a failed booking, never "pending"', () => {
    const r = { ...base, status: 'Booking in Progress' as const, clinicianSyncStatus: 'Failed' as const, patientSyncStatus: 'Failed' as const };
    expect(bookingState(r)).toEqual({ label: 'Booking failed', tone: 'stopped' });
    expect(attention(r)?.action).toBe('Retry');
  });
  it('a paid referral is never flagged as unpaid', () => {
    expect(paymentState(base).label).toBe('Paid');
    expect(attention({ ...base, status: 'Confirmed' })).toBeNull();
  });
  it('unpaid after two days needs a reminder', () => {
    const r = { ...base, paymentStatus: 'Pending' as const, status: 'Booking in Progress' as const, createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() };
    expect(attention(r)?.reason).toBe('Unpaid 3 days');
  });
  it('delivery only shows once the exam happened', () => {
    expect(deliveryState({ status: 'Confirmed' })).toBeNull();
    expect(deliveryState({ status: 'Report Ready' })?.label).toBe('Report ready');
  });
  it('exam labels keep contrast exactly', () => {
    expect(examLabel({ scanType: 'MRI Scan (Magnetic Resonance Imaging)', bodyPart: 'Brain', contrastOption: 'With Contrast' })).toBe('MRI brain, with contrast');
    expect(examLabel({ scanType: 'X-Ray', bodyPart: 'Knee', contrastOption: 'Not Specified' })).toBe('X-Ray knee');
  });
});

describe('request centres: no payment until the centre accepts', () => {
  const pending = { ...base, paymentStatus: 'Pending' as const, status: 'Booking in Progress' as const, createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    centreRequest: { confirmBy: new Date(Date.now() + 36e5).toISOString(), acceptedAt: null } };
  it('waits for the centre, payment opens after it accepts, and no reminder to pay meanwhile', () => {
    expect(awaitingCentre(pending)).toBe(true);
    expect(bookingState(pending).label).toBe('Waiting for centre');
    expect(paymentState(pending).label).toBe('After centre accepts');
    expect(attention(pending)).toBeNull();
    expect(payments([pending]).unpaid).toHaveLength(0);
  });
  it('accepted opens payment', () => {
    const r = { ...pending, status: 'Confirmed' as const, centreRequest: { ...pending.centreRequest, acceptedAt: new Date().toISOString() }, bookingEvents: [{ type: 'accepted' as const, at: new Date().toISOString() }] };
    expect(awaitingCentre(r)).toBe(false);
    expect(bookingState(r).label).toBe('Confirmed');
    expect(paymentState(r).label).toBe('Payment pending');
    expect(payments([r]).unpaid).toHaveLength(1);
  });
  it('no answer releases the time and asks the doctor to book another centre', () => {
    const r = { ...pending, bookingEvents: [{ type: 'expired' as const, at: new Date().toISOString() }] };
    expect(bookingState(r)).toEqual({ label: 'No answer from centre', tone: 'stopped' });
    expect(paymentState(r).label).toBe('On hold');
    expect(attention(r)?.action).toBe('Rebook');
    const steps = journey(r);
    expect(steps[1]).toMatchObject({ state: 'failed', note: 'No answer from centre' });
  });
  it('the history says the patient pays once the centre accepts', () => {
    const steps = journey(pending);
    expect(steps[1]).toMatchObject({ state: 'current', note: 'Waiting for centre' });
    expect(steps[2]!.detail).toMatch(/can pay once .* accepts/);
  });
});
