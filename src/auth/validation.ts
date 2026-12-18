// Ported from the website's src/auth/authValidation.ts so both accept and reject the same input.
// DOM helpers dropped; logic and wording unchanged except where noted.

const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.con': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahoo.co': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com',
};
const DISPOSABLE = new Set(['mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com', 'yopmail.com', 'trashmail.com', 'sharklasers.com', 'getnada.com']);
const CTRY: Record<string, { n: string; len: number }> = {
  '+233': { n: 'Ghanaian', len: 9 },
  '+27': { n: 'South African', len: 9 },
  '+44': { n: 'UK', len: 10 },
};
const NG_MOBILE = /^[789]\d{9}$/;

export const COUNTRIES = [
  { dial: '+234', label: 'Nigeria', short: 'NG' },
  { dial: '+233', label: 'Ghana', short: 'GH' },
  { dial: '+27', label: 'South Africa', short: 'ZA' },
  { dial: '+44', label: 'United Kingdom', short: 'UK' },
] as const;
export type Dial = (typeof COUNTRIES)[number]['dial'];

export function maskEmail(email: string): string {
  const [local, dom] = email.split('@');
  if (!dom || !local) return email;
  return `${local.charAt(0)}•••@${dom}`;
}

export function maskPhone(dial: string, digits: string): string {
  return `${dial} ••• •••• ${digits.slice(-3)}`;
}

export interface EmailCheck { ok?: true; value?: string; display?: string; err?: string; fix?: string }
export function validateEmail(raw: string): EmailCheck {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return { err: 'Enter your email address.' };
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) || /\.\./.test(s)) return { err: 'Enter a valid email address, like name@example.com.' };
  const [local, dom] = s.split('@') as [string, string];
  const typo = TYPOS[dom];
  if (typo) {
    const fixed = `${local}@${typo}`;
    return { err: `Did you mean ${fixed}?`, fix: fixed };
  }
  if (DISPOSABLE.has(dom)) return { err: 'Use a permanent email address. Temporary inboxes are not supported.' };
  return { ok: true, value: s, display: maskEmail(s) };
}

export interface PhoneCheck { ok?: true; dest?: string; display?: string; err?: string }
export function validatePhone(dial: string, raw: string): PhoneCheck {
  const s = String(raw ?? '').trim();
  if (!s) return { err: 'Enter your phone number.' };
  if (/[A-Za-z]/.test(s)) return { err: 'Use digits only. Letters are not allowed in a phone number.' };
  let d = s.replace(/[\s\-().]/g, '');
  const plus = d.startsWith('+');
  d = d.replace(/^\+/, '');
  if (/\D/.test(d)) return { err: 'That number has characters we cannot use. Use digits only.' };
  const dd = dial.replace('+', '');
  if (plus) {
    if (!d.startsWith(dd)) return { err: 'That number starts with a different country code. Choose the right country.' };
    d = d.slice(dd.length);
  } else if (dial === '+234' && d.startsWith('234') && d.length === 13) {
    d = d.slice(3);
  }
  d = d.replace(/^0+/, '');
  if (!d) return { err: 'Enter your phone number.' };
  if (dial === '+234') {
    if (d.length < 10) return { err: 'That number is too short. Nigerian numbers have 10 digits after the 0.' };
    if (d.length > 10) return { err: 'That number is too long. Check for an extra digit.' };
    if (!NG_MOBILE.test(d)) return { err: 'Nigerian mobile numbers start with 070, 080, 081, 090 or 091.' };
  } else if (CTRY[dial]) {
    const cy = CTRY[dial]!;
    if (d.length < cy.len) return { err: `That number is too short. ${cy.n} numbers have ${cy.len} digits after the 0.` };
    if (d.length > cy.len) return { err: 'That number is too long. Check for an extra digit.' };
  } else if (d.length < 6 || d.length > 12) {
    return { err: 'Check your phone number and try again.' };
  }
  return { ok: true, dest: `${dial}${d}`, display: maskPhone(dial, d) };
}

export function validateName(raw: string, label: string, min = 2, max = 40): { ok?: true; value?: string; err?: string } {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return { err: `Enter ${label}.` };
  if (s.length < min) return { err: `That looks too short. Enter ${label} in full.` };
  if (s.length > max) return { err: `That is too long. Use ${max} characters or fewer.` };
  if (!/^[\p{L}][\p{L}\p{M}'’.\- ]*$/u.test(s)) return { err: 'Use letters, spaces, hyphens and apostrophes only.' };
  return { ok: true, value: s };
}

export function passwordRule(pw: string, email?: string): string {
  if (!pw) return 'Enter a new password.';
  if (pw.length < 8) return 'Use at least 8 characters.';
  if (pw.length > 128) return 'That password is too long. Use 128 characters or fewer.';
  if (email && pw.toLowerCase() === email.toLowerCase()) return 'Do not use your email address as your password.';
  if (/^(.)\1+$/.test(pw)) return 'Choose something less repetitive.';
  if (['password', 'password1', '12345678', 'qwertyuiop', '11111111'].includes(pw.toLowerCase())) return 'That password is too common. Choose another.';
  return '';
}

/** Added: licence numbers are short codes; keep them plain so they print cleanly on requisitions. */
export function validateLicence(raw: string): { ok?: true; value?: string; err?: string } {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return { ok: true, value: '' };
  if (s.length < 4 || s.length > 30 || !/^[A-Z0-9][A-Z0-9/\- ]*$/.test(s)) return { err: 'Use letters, numbers, spaces, / or - only, as printed on your licence.' };
  return { ok: true, value: s };
}

export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

/** From the website: a pasted international number keeps its country; anything else is Nigerian. */
export function inferDial(raw: string): Dial {
  const s = String(raw ?? '').trim();
  for (const c of COUNTRIES) if (s.startsWith(c.dial)) return c.dial;
  return '+234';
}

/** From the website's setup rules: licence and issuing body go together. */
export function validateLicencePair(rawLic: string, rawBody: string): { lic: string; body: string; err?: { lic?: string; body?: string } } {
  const lic = String(rawLic ?? '').trim().toUpperCase();
  const body = String(rawBody ?? '').replace(/\s+/g, ' ').trim();
  if (lic && !/^[A-Z0-9][A-Z0-9/\- ]{3,23}$/.test(lic)) return { lic, body, err: { lic: 'Use 4 to 24 letters, numbers, dashes or slashes.' } };
  if (lic && !body) return { lic, body, err: { body: 'Add the issuing body for this licence number.' } };
  if (!lic && body) return { lic, body, err: { lic: 'Add the licence number, or clear the issuing body.' } };
  if (body.length > 60) return { lic, body, err: { body: 'That is too long. Use 60 characters or fewer.' } };
  return { lic, body };
}
