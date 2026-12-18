import { describe, expect, it } from 'vitest';
import {
  cancellable,
  ageOn, draftFrom, editable, emptyDraft, emptyScan, firstIncomplete, fromLegacy, safetyQuestions, scanLabel,
  stepsFor, toBody, validateClinical, validatePatient, validateScan, validateSend, bodyPartLimit, setBodyPartLimits, setMultiBodyParts, validateStep, type ReferDraft,
} from './model';
import type { ReferralV3 } from '../contract/contract';

const NOW = new Date('2026-12-15T12:00:00Z');
const CT = 'CT Scan (Computed Tomography)';
const MRI = 'MRI Scan (Magnetic Resonance Imaging)';

function filled(): ReferDraft {
  const d = emptyDraft();
  d.patient = { name: 'Halima Bello', sex: 'Female', dob: '1990-03-02', dial: '+234', phone: '0803 000 0014', email: '', address: '' };
  d.scan = { ...emptyScan(), scanType: CT, bodyParts: ['Chest'], contrastOption: 'Without Contrast' };
  d.clinical = { indication: 'Persistent cough four weeks, weight loss', question: '', history: '', priority: 'Routine', emergencyAck: false };
  d.safety = { pregnant: 'no' };
  d.send.consent = true;
  return d;
}

describe('age', () => {
  it('counts birthdays', () => {
    expect(ageOn('2000-12-15', NOW)).toBe(26);
    expect(ageOn('2000-12-16', NOW)).toBe(25);
  });
  it('rejects impossible dates', () => {
    expect(ageOn('2001-02-29', NOW)).toBeNull();
    expect(ageOn('15/12/2000', NOW)).toBeNull();
  });
});

describe('patient step', () => {
  it('needs first and last name, sex, dob and a valid phone', () => {
    const e = validatePatient({ name: 'Halima', sex: '', dob: '', dial: '+234', phone: '0803', email: 'x@', address: '' }, NOW);
    expect(Object.keys(e).sort()).toEqual(['dob', 'email', 'lastName', 'phone', 'sex']);
    expect(e.phone).not.toMatch(/your/);
  });
  it('takes first and last name from their own fields', () => {
    const p = { ...filled().patient, firstName: 'Ada', lastName: '' };
    expect(validatePatient(p, NOW).lastName).toMatch(/last name/);
    expect(validatePatient({ ...p, lastName: 'Eze Okafor', name: 'Ada Eze Okafor' }, NOW)).toEqual({});
  });
  it('safety answers are optional', () => {
    const d = filled(); d.safety = {};
    expect(validateStep('safety', d)).toEqual({});
  });
  it('rejects a future birth date', () => {
    expect(validatePatient({ ...filled().patient, dob: '2027-01-01' }, NOW).dob).toMatch(/future/);
  });
  it('needs an email when the server requires one', () => {
    expect(validatePatient(filled().patient, NOW, { requireEmail: true }).email).toMatch(/email/);
    expect(validatePatient({ ...filled().patient, email: 'g@example.com' }, NOW, { requireEmail: true })).toEqual({});
  });
  it('passes a complete patient', () => {
    expect(validatePatient(filled().patient, NOW)).toEqual({});
  });
});

describe('scan step: one scan type, several body parts', () => {
  it('needs a scan type and at least one body part', () => {
    expect(validateScan(emptyScan())).toMatchObject({ scanType: expect.any(String), bodyParts: expect.any(String) });
    expect(validateScan({ ...emptyScan(), scanType: CT, bodyParts: ['Chest'] })).toEqual({});
  });
  it('caps body parts by scan type, from the catalog when it sends limits', () => {
    setMultiBodyParts(true);
    expect(bodyPartLimit(CT)).toBe(4);
    expect(bodyPartLimit('Nuclear Medicine')).toBe(1);
    const five = ['Brain', 'Chest', 'Abdomen', 'Pelvis', 'Neck'];
    expect(validateScan({ ...emptyScan(), scanType: CT, bodyParts: five }).bodyParts).toMatch(/up to 4/);
    expect(validateScan({ ...emptyScan(), scanType: CT, bodyParts: five.slice(0, 4) })).toEqual({});
    setBodyPartLimits({ [CT]: 2 });
    expect(bodyPartLimit(CT)).toBe(2);
    setBodyPartLimits(undefined);
    expect(validateScan({ ...emptyScan(), scanType: CT, bodyParts: ['Chest', 'chest'] }).bodyParts).toMatch(/once/);
  });
  it('allows one body part when the server cannot store more', () => {
    setMultiBodyParts(false);
    expect(bodyPartLimit(CT)).toBe(1);
    expect(validateScan({ ...emptyScan(), scanType: CT, bodyParts: ['Chest', 'Abdomen'] }).bodyParts).toMatch(/one body part/);
    setMultiBodyParts(true);
  });
  it('labels the scan plainly', () => {
    expect(scanLabel({ scanType: MRI, bodyParts: ['Knee'], contrastOption: 'Not Specified' })).toBe('MRI knee');
    expect(scanLabel({ scanType: CT, bodyParts: ['Chest', 'Abdomen', 'Pelvis'], contrastOption: 'With Contrast' })).toBe('CT chest, abdomen and pelvis, with contrast');
    expect(scanLabel({ scanType: CT, bodyPart: 'Chest', contrastOption: 'With Contrast' })).toBe('CT chest, with contrast');
  });
});

describe('safety questions', () => {
  it('asks about pregnancy only for women of childbearing age with ionising scans', () => {
    const d = filled();
    expect(safetyQuestions(d).map((q) => q.id)).toContain('pregnant');
    d.patient.sex = 'Male';
    expect(safetyQuestions(d).map((q) => q.id)).not.toContain('pregnant');
    d.patient.sex = 'Female';
    d.patient.dob = '1950-01-01';
    expect(safetyQuestions(d).map((q) => q.id)).not.toContain('pregnant');
  });
  it('asks MRI and contrast questions', () => {
    const d = filled();
    d.patient.sex = 'Male';
    d.scan = { ...emptyScan(), scanType: MRI, bodyParts: ['Brain'], contrastOption: 'With Contrast' };
    expect(safetyQuestions(d).map((q) => q.id)).toEqual(['pacemaker', 'metalImplant', 'claustrophobia', 'kidney', 'contrastAllergy', 'diabetesMetformin']);
  });
  it('skips the safety step when nothing applies', () => {
    const d = filled();
    d.patient.sex = 'Male';
    d.scan = { ...emptyScan(), scanType: 'Ultrasound (US)', bodyParts: ['Abdomen'] };
    expect(stepsFor(d)).not.toContain('safety');
  });
});

describe('clinical and consent', () => {
  it('requires a reason and the emergency acknowledgement', () => {
    const e = validateClinical({ indication: 'pain', question: '', history: '', priority: 'Emergency', emergencyAck: false });
    expect(e.indication).toBeTruthy();
    expect(e.emergencyAck).toBeTruthy();
  });
  it('does not ask for consent, and a guardian is optional for a child', () => {
    const d = filled();
    d.send.consent = false;
    d.patient.dob = '2015-06-01';
    expect(validateSend(d, NOW)).toEqual({});
  });
  it('checks a guardian once one is added', () => {
    const d = filled();
    d.patient.dob = '2015-06-01';
    d.send.caregiverOn = true;
    expect(validateSend(d, NOW)['caregiver.name']).toMatch(/guardian/);
  });
  it('sends the link by text and email, whichever the patient has, with no choice to make', () => {
    const d = filled();
    d.send.channels = [];
    expect(validateSend(d, NOW)).toEqual({});
    expect(toBody({ ...d, patient: { ...d.patient, email: '' } }).linkChannels).toEqual(['sms']);
    expect(toBody({ ...d, patient: { ...d.patient, email: 'a@b.co' } }).linkChannels).toEqual(['sms', 'email']);
  });
});

describe('to the server', () => {
  it('keeps the live fields filled so the current server still works', () => {
    const d = filled();
    d.scan.bodyParts = ['Chest', 'Abdomen'];
    d.clinical.question = 'Rule out fracture';
    const b = toBody(d);
    expect(b.scanType).toBe(CT);
    expect(b.bodyPart).toBe('Chest, Abdomen');
    expect(b.bodyParts).toEqual(['Chest', 'Abdomen']);
    expect(b.patientPhone).toBe('+2348030000014');
    expect(b.clinicalNote).toContain('Question: Rule out fracture');
    expect(b.facilityName).toBe('Patient Choice (Open Referral)');
    expect(b.caregiver).toBeNull();
  });
  it('drops answers to questions no longer shown', () => {
    const d = filled();
    d.safety.pacemaker = 'yes'; // left over from an MRI that was removed
    expect(toBody(d).safety).not.toHaveProperty('pacemaker');
  });
  it('round-trips through edit', () => {
    const d = filled();
    const b = toBody(d);
    const r = { ...b, referralId: 'REF-1', status: 'Submitted', paymentStatus: 'Pending', link: { channels: ['sms'], resendCount: 0 } } as unknown as ReferralV3;
    const e = draftFrom(r, 'edit');
    expect(e.patient.phone).toBe('08030000014');
    expect(e.clinical.indication).toBe(d.clinical.indication);
    expect(firstIncomplete(e)).toBe('review');
  });
  it('opens an old-app draft where work is left', () => {
    const d = fromLegacy({ id: 'x', formData: { fullName: 'Ada Obi', gender: 'female', scanType: CT, bodyPart: 'Chest' } });
    expect(d.patient.sex).toBe('Female');
    expect(firstIncomplete(d)).toBe('patient');
  });
});

describe('editable', () => {
  const base = { status: 'Submitted', paymentStatus: 'Pending', facilityName: 'Patient Choice (Open Referral)' } as ReferralV3;
  it('allows changes before booking only', () => {
    expect(editable(base)).toBe(true);
    expect(editable({ ...base, paymentStatus: 'Paid' })).toBe(false);
    expect(editable({ ...base, status: 'Cancelled' })).toBe(false);
    expect(editable({ ...base, status: 'Booking in Progress', facilityName: 'Northgate', slot: { date: '2026-12-16', time: '', display: '' } })).toBe(false);
  });
});

describe('body parts and repeats', () => {
  it('keeps the obvious scan and body part pairs right', async () => {
    const { partsFor } = await import('./model');
    expect(partsFor('Mammography', ['Breast', 'Chest', 'Knee']).shown).toEqual(['Breast']);
    expect(partsFor('X-Ray', ['Obstetric', 'Chest']).shown).toEqual(['Chest']);
    expect(partsFor('Ultrasound (US)', ['Obstetric', 'Chest']).shown).toEqual(['Obstetric', 'Chest']);
  });
  it('warns about the same scan for the same patient within 30 days', async () => {
    const { findRepeats } = await import('./model');
    const d = filled();
    const base = { patientName: 'Halima Bello', patientPhone: '+2348030000014', scanType: CT, bodyPart: 'Chest', status: 'Submitted' };
    const refs = [
      { ...base, referralId: 'A', createdAt: '2026-12-01T10:00:00Z' },
      { ...base, referralId: 'B', createdAt: '2026-10-01T10:00:00Z' },
      { ...base, referralId: 'C', createdAt: '2026-12-10T10:00:00Z', status: 'Cancelled' },
      { ...base, referralId: 'D', createdAt: '2026-12-10T10:00:00Z', bodyPart: 'Knee' },
    ] as unknown as ReferralV3[];
    expect(findRepeats(d, refs, NOW.getTime()).map((x) => x.referralId)).toEqual(['A']);
  });
});

describe('cancellable', () => {
  const base = { status: 'Submitted', paymentStatus: 'Pending', facilityName: 'Patient Choice (Open Referral)' } as ReferralV3;
  it('allows cancelling until the patient pays, even after a booking', () => {
    expect(cancellable(base)).toBe(true);
    expect(cancellable({ ...base, status: 'Booking in Progress', facilityName: 'Northgate', slot: { date: '2026-12-16', time: '10:00 AM', display: '' } })).toBe(true);
    expect(cancellable({ ...base, status: 'Completed' })).toBe(true);
    expect(cancellable({ ...base, paymentStatus: 'Paid' })).toBe(false);
    expect(cancellable({ ...base, status: 'Cancelled' })).toBe(false);
    expect(cancellable({ ...base, status: 'Expired' })).toBe(false);
  });
});
