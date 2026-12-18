import type { ParsedClinician } from '../api/schemas';

// The server fills missing practice details with placeholders. Treat those as missing.
const PLACEHOLDER_PRACTICES = new Set(['', 'resq network', 'resq medical center', 'resq health network']);
const PLACEHOLDER_SPECIALTIES = new Set(['', 'specialist', 'medical specialist']);
const PLACEHOLDER_LICENCES = new Set(['', 'verified google auth']);

export function cleanPractice(v: string | undefined): string {
  return PLACEHOLDER_PRACTICES.has((v ?? '').trim().toLowerCase()) ? '' : (v ?? '').trim();
}
export function cleanSpecialty(v: string | undefined): string {
  return PLACEHOLDER_SPECIALTIES.has((v ?? '').trim().toLowerCase()) ? '' : (v ?? '').trim();
}
export function cleanLicence(v: string | undefined): string {
  return PLACEHOLDER_LICENCES.has((v ?? '').trim().toLowerCase()) ? '' : (v ?? '').trim();
}

/** What the requisition needs from the doctor. Missing items prompt the first-run step and a nudge. */
export function missingProfile(u: ParsedClinician | null): ('name' | 'practice' | 'licence')[] {
  if (!u) return [];
  const out: ('name' | 'practice' | 'licence')[] = [];
  if (!(u.fullname ?? '').trim()) out.push('name');
  if (!cleanPractice(u.practiceName)) out.push('practice');
  if (!cleanLicence(u.licenseNumber)) out.push('licence');
  return out;
}

export const SPECIALTIES = [
  'General Practitioner', 'Family Medicine', 'Internal Medicine', 'Paediatrics', 'Obstetrics and Gynaecology', 'General Surgery',
  'Orthopaedics', 'Neurology', 'Neurosurgery', 'Cardiology', 'Oncology', 'Urology', 'ENT (Otorhinolaryngology)', 'Ophthalmology',
  'Gastroenterology', 'Nephrology', 'Pulmonology', 'Emergency Medicine', 'Radiology', 'Endocrinology', 'Dermatology', 'Psychiatry',
];

const SKIP_KEY = 'rbr_welcome_skipped'; // sessionStorage: ask once per session, never nag
export function welcomeSkipped(): boolean {
  try { return sessionStorage.getItem(SKIP_KEY) === '1'; } catch { return false; }
}

/** The doctor's name as it signs requisitions: capitals, with Dr. */
export function signatureName(fullname: string | undefined): string {
  const n = (fullname ?? '').replace(/^dr\.?\s+/i, '').trim();
  return n ? `DR ${n.toUpperCase()}` : '';
}
