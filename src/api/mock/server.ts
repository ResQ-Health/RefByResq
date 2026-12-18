// A fetch replacement that answers like the referral server, for mock mode and tests.
// Scenario switches (Settings > Example data controls) let every state be seen on demand.
import { mockAppointments, mockCatalog, mockCentres, mockDoctor, mockReferrals, mockToken } from './data';
import { matchVisit, slotDisplay, slotsFromHours } from '../../book/model';
import { lagosYmd } from '../../data/referrals';
import { notices, prefs, reportPdf, results, setPrefs } from './results';
import { KEYS, read } from '../../lib/storage';
import type { LinkChannel, LinkState, Referral, ReferralV3, ServerDraft } from '../../contract/contract';

export type MockScenario = 'normal' | 'empty' | 'slow' | 'flaky' | 'offline' | 'server-error' | 'session-expired';
export const MOCK_SCENARIOS: { id: MockScenario; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'empty', label: 'New doctor, no data' },
  { id: 'slow', label: 'Slow connection (3 s)' },
  { id: 'flaky', label: 'Unreliable connection' },
  { id: 'offline', label: 'Offline' },
  { id: 'server-error', label: 'Server error' },
  { id: 'session-expired', label: 'Session expired' },
];

export function currentScenario(): MockScenario {
  const v = read(KEYS.mockScenario);
  return (MOCK_SCENARIOS.some((s) => s.id === v) ? v : 'normal') as MockScenario;
}

const referrals: Referral[] = structuredClone(mockReferrals);
// Centre events on two examples: one moved by the centre, one declined.
{
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const chidi = referrals.find((r) => r.referralId === 'REF-EX-0002') as ReferralV3 | undefined;
  if (chidi) chidi.bookingEvents = [{ type: 'rescheduled', at: ago(5), note: 'Scanner maintenance on the original day.', newSlot: chidi.slot }];
  const kemi = referrals.find((r) => r.referralId === 'REF-EX-0007') as ReferralV3 | undefined;
  if (kemi) { kemi.bookingEvents = [{ type: 'declined', at: ago(3), note: 'Mammography unit closed for servicing this week.' }]; kemi.status = 'Booking in Progress'; }
}
// Link history for the example referrals: one sent and opened, one sent and not opened.
{
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const ahead = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
  referrals.forEach((r, i) => {
    if (!r.patientPhone && !r.patientEmail) return;
    // Sent automatically on create: a text when there is a phone, an email when there is an email (D59).
    const channels: LinkChannel[] = [...(r.patientPhone ? ['sms' as const] : []), ...(r.patientEmail ? ['email' as const] : [])];
    (r as ReferralV3).link = i % 3 === 1
      ? { sentAt: ago(30), channels, lastChannel: channels[0]!, resendCount: 0, openedAt: ago(20), expiresAt: ahead(6) }
      : { sentAt: ago(7), channels, lastChannel: channels[0]!, resendCount: 0, expiresAt: ahead(7) };
  });
}
let doctor = structuredClone(mockDoctor);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function wait(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

// Live simulation (VITE_SIM_LIVE=1, test builds only): answer only what today's servers have, 404 the rest.
const LIVE_TODAY: [string, RegExp][] = [
  ['POST', /^\/auth\/register$/],
  ['POST', /^\/auth\/verify-code$/],
  ['POST', /^\/auth\/resend-code$/],
  ['POST', /^\/auth\/login$/],
  ['POST', /^\/auth\/google$/],
  ['POST', /^\/auth\/email-otp\/send$/],
  ['POST', /^\/auth\/email-otp\/verify$/],
  ['POST', /^\/auth\/phone-otp\/send$/],
  ['POST', /^\/auth\/phone-otp\/verify$/],
  ['POST', /^\/auth\/complete-setup$/],
  ['POST', /^\/auth\/reset-password$/],
  ['POST', /^\/auth\/handoff-code$/],
  ['POST', /^\/auth\/exchange-handoff$/],
  ['GET', /^\/auth\/me$/],
  ['PUT', /^\/auth\/profile$/],
  ['GET', /^\/clinical\/catalog$/],
  ['GET', /^\/clinical\/scan-types$/],
  ['GET', /^\/clinical\/body-parts$/],
  ['GET', /^\/clinical\/contrast-options$/],
  ['POST', /^\/clinical\/seed$/],
  ['POST', /^\/referrals$/],
  ['GET', /^\/referrals$/],
  ['GET', /^\/referrals\/[^\/]+$/],
  ['POST', /^\/referrals\/[^\/]+\/pay$/],
  ['GET', /^\/referrals\/clinician-appointments$/],
  ['GET', /^\/patients\/lookup$/],
  ['GET', /^\/patients$/],
  ['GET', /^\/v1\/appointments\/clinician$/],
  ['POST', /^\/v1\/appointments\/clinician\/book$/],
  ['GET', /^\/v1\/appointments\/patient$/],
  ['GET', /^\/health$/],
  ['GET', /^\/health$/],
];
const simLive = import.meta.env.VITE_SIM_LIVE === '1';

export async function mockFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const scenario = currentScenario();
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://mock.invalid');
  const method = (init.method ?? 'GET').toUpperCase();
  const path = url.pathname.replace(/^.*?\/api/, '');
  const auth = new Headers(init.headers).get('Authorization');
  if (simLive && !LIVE_TODAY.some(([m, rx]) => m === method && rx.test(path))) {
    console.warn(`[sim-live] 404 ${method} ${path}`);
    return json(404, { success: false, message: 'Not found' });
  }

  await wait(scenario === 'slow' ? 3000 : 250 + Math.random() * 450, init.signal);
  if (scenario === 'offline') throw new TypeError('Failed to fetch');
  if (scenario === 'flaky' && Math.random() < 0.4) throw new TypeError('Failed to fetch');
  if (scenario === 'server-error' && !path.startsWith('/auth/')) return json(500, { success: false, message: 'Internal Server Error' });

  const needsAuth = !(path.startsWith('/auth/') && !['/auth/me', '/auth/profile', '/auth/handoff-code'].includes(path)) && !['/clinical/catalog', '/health', '/telemetry'].includes(path);
  if (needsAuth && (!auth || scenario === 'session-expired')) {
    return json(401, { success: false, message: 'Not authorized, no token provided' });
  }

  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const body = isForm ? Object.fromEntries((init.body as FormData).entries()) as Record<string, unknown> : init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const empty = scenario === 'empty';

  const authReply = mockAuth(method, path, body);
  if (authReply) return authReply;

  if (method === 'POST' && path === '/auth/exchange-handoff') {
    if (body.code !== 'mock') return json(401, { success: false, message: 'Sign-in link expired or already used. Please sign in again.' });
    return json(200, { success: true, token: mockToken(), user: doctor });
  }
  if (method === 'GET' && path === '/auth/me') return json(200, { success: true, user: doctor });
  if (method === 'GET' && path === '/centres') {
    const q = url.searchParams;
    const parts = (q.get('bodyParts') ?? q.get('bodyPart') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const ask = { scanType: q.get('scanType') ?? '', bodyParts: parts, contrastOption: q.get('contrast') ?? '' };
    if (!ask.scanType || !parts.length) return json(400, { success: false, message: 'scanType and bodyParts are required' });
    const text = (q.get('q') ?? '').toLowerCase().trim();
    const sort = q.get('sort') ?? 'recommended';
    const limit = Math.min(50, Math.max(1, Number(q.get('limit') ?? 10) || 10));
    const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
    const today = lagosYmd(new Date());
    const rows = mockCentres
      .map((c) => ({ c, m: matchVisit(c, ask) }))
      .filter((x) => x.m && (!text || x.c.name.toLowerCase().includes(text) || x.c.area.toLowerCase().includes(text)) && (q.get('instant') !== '1' || x.c.instantBooking))
      .map(({ c, m }) => {
        const ids = m!.lines.map((l) => l.service.serviceId);
        const first = freeDays(c.providerId, ids, today, 14)?.find((d) => d.times.length);
        // Only the services the visit uses; a general service appears once.
        const used = [...new Map(m!.lines.map((l) => [l.service.serviceId, l.service])).values()];
        return { ...c, services: used, nextSlot: first ? { date: first.date, time: first.times[0]! } : null, _total: m!.total };
      });
    const soon = (c: (typeof rows)[number]) => (c.nextSlot ? `${c.nextSlot.date} ${minutes(c.nextSlot.time)}` : '9999');
    const by: Record<string, (a: (typeof rows)[number], b: (typeof rows)[number]) => number> = {
      price: (a, b) => a._total - b._total,
      'price-desc': (a, b) => b._total - a._total,
      rating: (a, b) => (b.rating?.average ?? 0) - (a.rating?.average ?? 0),
      soonest: (a, b) => soon(a).localeCompare(soon(b)),
      // Instant booking first, then the soonest time, then price.
      recommended: (a, b) => Number(Boolean(b.instantBooking)) - Number(Boolean(a.instantBooking)) || soon(a).localeCompare(soon(b)) || a._total - b._total,
    };
    rows.sort(by[sort] ?? by.recommended!);
    const shown = rows.slice((page - 1) * limit, page * limit).map(({ _total, ...c }) => { void _total; return c; });
    return json(200, { success: true, centres: shown, total: rows.length, page, hasMore: page * limit < rows.length });
  }
  const cm = /^\/centres\/([^/]+)$/.exec(path);
  if (method === 'GET' && cm) {
    const c = mockCentres.find((x) => x.providerId === decodeURIComponent(cm[1]!));
    if (!c) return json(404, { success: false, message: 'Centre not found' });
    return json(200, {
      success: true,
      centre: {
        ...c,
        about: `${c.name} is a diagnostic centre in ${c.area}, Lagos. Scans are read by consultant radiologists, and reports go to the referring doctor through ResQ, usually within a day. The centre has step-free access, a private changing area and a waiting room for carers. Patients with an appointment are seen within 15 minutes of their time on most days.`,
        email: `hello@${c.providerId.replace('prov-', '')}.example.com`,
        images: [],
        services: c.services.map((x) => ({ ...x, category: x.scanType.split(' ')[0], description: `${x.name} at ${c.name}. Bring any earlier scans or reports.`, uses: x.scanType.startsWith('MRI') ? 'Soft tissue, brain, spine and joints.' : x.scanType.startsWith('CT') ? 'Bleeding, injuries, chest and abdominal problems.' : x.scanType.startsWith('Ultrasound') ? 'Pregnancy, abdomen, pelvis and soft tissue.' : 'Bones, chest and general imaging.' })),
        socialMedia: { website: 'https://example.com', instagram: 'https://instagram.com/example' },
        accreditations: [{ name: 'Facility registration', issuer: 'Lagos State Health Facility Monitoring and Accreditation Agency (HEFAMAA)', year: '2024' }],
        bookingPolicy: { text: 'Arrive 15 minutes before your time with a photo ID and this requisition. If you cannot make it, change or cancel at least 24 hours before through your booking link. Late arrivals may be moved to the next free time.' },
        ratingBreakdown: c.rating ? { '5': Math.round(c.rating.count * 0.68), '4': Math.round(c.rating.count * 0.2), '3': Math.round(c.rating.count * 0.07), '2': Math.round(c.rating.count * 0.03), '1': Math.round(c.rating.count * 0.02) } : {},
        reviews: c.rating ? [
          { id: 'rv1', author: 'Chioma A.', rating: 5, text: 'Quick and well organised. My report came the next day.', at: '2026-11-28T10:00:00Z', likes: 12 },
          { id: 'rv2', author: 'Tunde O.', rating: 4, text: 'Friendly staff. I waited about 20 minutes past my time.', at: '2026-11-12T14:00:00Z', likes: 4 },
          { id: 'rv3', author: 'Ngozi E.', rating: 5, text: 'Clean, calm and they explained everything before the scan.', at: '2026-10-30T09:00:00Z', likes: 9 },
          { id: 'rv4', author: 'Ibrahim K.', rating: 3, text: 'Good scan, but parking was hard to find.', at: '2026-10-02T09:00:00Z', likes: 1 },
        ] : [],
      },
    });
  }
  const sm = /^\/centres\/([^/]+)\/slots$/.exec(path);
  if (method === 'GET' && sm) {
    const q = url.searchParams;
    const from = q.get('from') || lagosYmd(new Date());
    const days = Math.min(21, Number(q.get('days') ?? 14) || 14);
    const ids = (q.get('serviceIds') ?? q.get('serviceId') ?? '').split(',').filter(Boolean);
    const out = freeDays(decodeURIComponent(sm[1]!), ids, from, days);
    if (!out) return json(404, { success: false, message: 'Centre or service not found' });
    return json(200, { success: true, days: out });
  }
  const p7 = await mockPhase7(method, path, body, empty);
  if (p7) return p7;
  const p6 = mockPhase6(method, path, body);
  if (p6) return p6;
  const p5 = mockPhase5(method, path, body, url);
  if (p5) return p5;
  const p3 = mockPhase3(method, path, body, new Headers(init.headers).get('Idempotency-Key'));
  if (p3) return p3;
  if (method === 'PUT' && path === '/auth/profile') {
    doctor = { ...doctor, ...(body as Partial<typeof doctor>), email: doctor.email };
    return json(200, { success: true, message: 'Clinician profile updated successfully', user: doctor });
  }
  if (method === 'GET' && path === '/clinical/catalog') {
    return json(200, { success: true, ...mockCatalog, count: { scanTypes: mockCatalog.scanTypes.length, bodyParts: mockCatalog.bodyParts.length } });
  }
  if (method === 'GET' && path === '/referrals') {
    acceptDueRequests();
    const q = (url.searchParams.get('search') ?? '').toLowerCase();
    const list = (empty ? [] : referrals).filter((r) =>
      !q || [r.referralId, r.patientName, r.scanType, r.bodyPart].some((v) => v.toLowerCase().includes(q)),
    );
    const unique = new Set(list.map((r) => r.patientEmail || r.patientPhone || r.patientName));
    return json(200, { success: true, count: list.length, uniquePatientCount: unique.size, referrals: list });
  }
  if (method === 'GET' && path === '/referrals/clinician-appointments') {
    const list = empty ? [] : mockAppointments;
    return json(200, { success: true, appointments: list, count: list.length, fallbackUsed: false });
  }
  if (method === 'GET' && path === '/patients/lookup') {
    const email = (url.searchParams.get('email') ?? '').toLowerCase();
    const hit = referrals.find((r) => r.patientEmail && r.patientEmail === email);
    return hit
      ? json(200, { success: true, found: true, patient: { id: hit._id, fullName: hit.patientName, gender: hit.patientGender, dob: hit.patientDob, email: hit.patientEmail, phone: hit.patientPhone, address: hit.patientAddress, source: 'previous_referral' } })
      : json(200, { success: true, found: false, message: 'No existing patient profile found for this email address.' });
  }
  return json(404, { success: false, message: `Route not found: ${path}` });
}

/* ---------- Sign-in endpoints (rules mirror server/controllers/authController.js) ---------- */
export const MOCK_CODE = '123456';
export const MOCK_PASSWORD = 'Passw0rd!';
interface OtpRec { attempts: number; resends: number; resendAt: number; lockUntil: number; lockCount: number; expiresAt: number }
const otps = new Map<string, OtpRec>();
const pwFails = new Map<string, { n: number; lockUntil: number }>();
const setupTokens = new Map<string, { email?: string; phone?: string }>();
const resetTokens = new Set<string>();

function normPhone(v: unknown): string | null {
  let raw = String(v ?? '').trim().replace(/[\s\-()]/g, '');
  if (!raw) return null;
  if (raw.startsWith('00')) raw = '+' + raw.slice(2);
  if (!raw.startsWith('+')) {
    if (raw.startsWith('0') && raw.length >= 10) raw = '+234' + raw.slice(1);
    else if (raw.startsWith('234') && raw.length >= 13) raw = '+' + raw;
  }
  return /^\+[1-9]\d{6,14}$/.test(raw) ? raw : null;
}
const isDoctorPhone = (p: string) => p === doctor.phoneNumber;
const isDoctorEmail = (e: string) => e === doctor.email;
/** Preview accounts that show the website's other paths: a patient (clinician portal only) and an unconfirmed email. */
const PATIENT_PHONE = '+2348031111111', PATIENT_EMAIL = 'patient@example.com', UNVERIFIED_EMAIL = 'unverified@example.com';
const notClinician = () => json(403, { success: false, message: 'Access denied. This portal is exclusively for Clinicians. Your account is registered as a Patient.' });
const session = () => json(200, { success: true, needsSetup: false, token: mockToken(), user: doctor });

function sendCode(dest: string, purpose: string, isResend: boolean): Response {
  const k = `${purpose}:${dest}`;
  const now = Date.now();
  const rec = otps.get(k);
  if (rec && rec.lockUntil > now) return json(429, { success: false, error: 'locked', until: rec.lockUntil, message: 'Too many wrong codes. Please try again later.' });
  if (isResend && rec && rec.resendAt > now) return json(429, { success: false, error: 'cooldown', until: rec.resendAt, message: 'Please wait a moment before requesting a new code.' });
  if (isResend && rec && rec.resends >= 3) return json(429, { success: false, error: 'resends', message: 'You have used all your resends. Please try again later.' });
  const resends = isResend ? (rec?.resends ?? 0) + 1 : 0;
  otps.set(k, { attempts: isResend ? (rec?.attempts ?? 0) : 0, resends, resendAt: now + 30_000, lockUntil: 0, lockCount: rec?.lockCount ?? 0, expiresAt: now + 600_000 });
  return json(200, { success: true, resendAt: now + 30_000, resendsLeft: Math.max(0, 3 - resends), message: 'Verification code sent.' });
}

function checkCode(dest: string, purpose: string, code: unknown): Response | null {
  const k = `${purpose}:${dest}`;
  const now = Date.now();
  const rec = otps.get(k);
  if (rec && rec.lockUntil > now) return json(429, { success: false, error: 'locked', until: rec.lockUntil, message: 'Too many wrong codes. Please try again later.' });
  if (!rec || rec.expiresAt <= now) return json(400, { success: false, error: 'expired', message: 'That code has expired. Send a new code.' });
  if (String(code ?? '').trim() !== MOCK_CODE) {
    rec.attempts += 1;
    if (rec.attempts >= 5) {
      const ms = rec.lockCount > 0 ? 900_000 : 300_000;
      rec.lockUntil = now + ms;
      rec.lockCount += 1;
      rec.attempts = 0;
      return json(429, { success: false, error: 'locked', until: rec.lockUntil, repeat: ms === 900_000, message: 'Too many wrong codes. Please try again later.' });
    }
    return json(400, { success: false, error: 'wrong', left: 5 - rec.attempts, message: 'That code is not right.' });
  }
  otps.delete(k);
  return null;
}

function mockAuth(method: string, path: string, body: Record<string, unknown>): Response | null {
  if (method !== 'POST') return null;
  const purpose = body.purpose === 'reset' ? 'reset' : 'auth';
  if (path === '/auth/phone-otp/send' || path === '/auth/email-otp/send') {
    const dest = path.includes('phone') ? normPhone(body.phoneNumber) : String(body.email ?? '').trim().toLowerCase();
    if (!dest) return json(400, { success: false, message: 'Enter a valid phone number including country code.' });
    if (dest === PATIENT_PHONE || dest === PATIENT_EMAIL) return notClinician();
    return sendCode(dest, purpose, Boolean(body.isResend));
  }
  // Email resends count against the same limit; a plain send would start the count again.
  if (path === '/auth/resend-code') {
    const dest = String(body.email ?? '').trim().toLowerCase();
    if (!dest) return json(400, { success: false, message: 'Email is required' });
    return sendCode(dest, purpose, true);
  }
  // The code a password sign-in sends when the email is not confirmed yet.
  if (path === '/auth/verify-code') {
    const dest = String(body.email ?? '').trim().toLowerCase();
    if (!dest || !body.code) return json(400, { success: false, message: 'Email and code are required' });
    const fail = checkCode(dest, 'auth', body.code);
    if (fail) return fail;
    return json(200, { success: true, token: mockToken(), user: doctor });
  }
  if (path === '/auth/google') {
    if (body.idToken !== 'mock-google-id-token') return json(401, { success: false, message: 'Google ID token is required.' });
    return json(200, { success: true, token: mockToken(), user: doctor });
  }
  if (path === '/auth/phone-otp/verify' || path === '/auth/email-otp/verify') {
    const phone = path.includes('phone');
    const dest = phone ? normPhone(body.phoneNumber) : String(body.email ?? '').trim().toLowerCase();
    if (!dest) return json(400, { success: false, message: 'Enter a valid phone number.' });
    const fail = checkCode(dest, purpose, body.code);
    if (fail) return fail;
    const known = phone ? isDoctorPhone(dest) : isDoctorEmail(dest);
    if (purpose === 'reset' && known) {
      const t = 'reset-' + Math.random().toString(36).slice(2);
      resetTokens.add(t);
      return json(200, { success: true, resetToken: t });
    }
    if (known) return session();
    const t = 'setup-' + Math.random().toString(36).slice(2);
    setupTokens.set(t, phone ? { phone: dest } : { email: dest });
    return json(200, { success: true, needsSetup: true, setupToken: t, ...(phone ? { phoneNumber: dest } : { email: dest }) });
  }
  if (path === '/auth/complete-setup') {
    const tok = setupTokens.get(String(body.setupToken ?? ''));
    if (!tok) return json(401, { success: false, error: 'regexpired', message: 'Verification timed out. Please start again.' });
    const email = (tok.email ?? String(body.email ?? '')).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(400, { success: false, message: 'Enter a valid email address.' });
    if (String(body.firstName ?? '').trim().length < 2 || String(body.lastName ?? '').trim().length < 2) return json(400, { success: false, message: 'First name and last name are required.' });
    if (tok.phone && isDoctorEmail(email)) return json(409, { success: false, error: 'emailTaken', message: 'That email address is already registered to another account.' });
    setupTokens.delete(String(body.setupToken));
    const fullname = `${String(body.firstName).trim()} ${String(body.lastName).trim()}`;
    const phone = tok.phone ?? '';
    const lic = String(body.licenseNumber ?? '').trim().toUpperCase();
    doctor = { ...doctor, id: 'usr_mock02', email, fullname, full_name: fullname, phoneNumber: phone, phone_number: phone, licenseNumber: lic, license_number: lic, specialty: 'General Practitioner', practiceName: 'ResQ Network', practice_name: 'ResQ Network', practiceAddress: '', practice_address: '' };
    referrals.length = 0; // a new doctor starts with nothing
    if (!body.password) hasPassword = false; // made with a code only
    return session();
  }
  if (path === '/auth/login') {
    const id = String(body.identifier ?? body.email ?? '').trim();
    const key = id.includes('@') ? id.toLowerCase() : normPhone(id) ?? '';
    if (!key || !body.password) return json(400, { success: false, message: 'Phone number or email and password are required' });
    const f = pwFails.get(key) ?? { n: 0, lockUntil: 0 };
    if (f.lockUntil > Date.now()) return json(429, { success: false, error: 'pwlocked', until: f.lockUntil, message: 'Too many wrong password attempts. Try again later or sign in with a code.' });
    if (key === PATIENT_PHONE || key === PATIENT_EMAIL) return notClinician();
    if (key === UNVERIFIED_EMAIL && body.password === MOCK_PASSWORD) {
      sendCode(key, 'auth', false);
      return json(200, { success: true, requiresVerification: true, email: key, message: 'Please enter verification code sent to your email' });
    }
    const known = id.includes('@') ? isDoctorEmail(key) : isDoctorPhone(key);
    if (known && body.password === MOCK_PASSWORD) {
      pwFails.delete(key);
      return json(200, { success: true, requiresVerification: false, token: mockToken(), user: doctor });
    }
    f.n += 1;
    if (f.n >= 5) {
      f.lockUntil = Date.now() + 900_000;
      f.n = 0;
      pwFails.set(key, f);
      return json(429, { success: false, error: 'pwlocked', until: f.lockUntil, message: 'Too many wrong password attempts. Password sign-in is paused for 15 minutes.' });
    }
    pwFails.set(key, f);
    return json(401, { success: false, left: 5 - f.n, message: 'That phone number, email or password is not right.' });
  }
  if (path === '/auth/reset-password') {
    if (!resetTokens.has(String(body.resetToken ?? ''))) return json(401, { success: false, message: 'Reset link timed out. Please verify your code again.' });
    const pw = String(body.newPassword ?? '');
    if (pw.length < 8 || pw.length > 128) return json(400, { success: false, message: 'Password must be 8 to 128 characters.' });
    resetTokens.delete(String(body.resetToken));
    hasPassword = true;
    return session();
  }
  return null;
}

/* ---------- Phase 3 (proposed endpoints; rules match contract.ts Phase3Endpoints) ---------- */
const drafts = new Map<string, ServerDraft>();
const byIdempotency = new Map<string, string>();
const OPEN = 'Patient Choice (Open Referral)';
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

function canEdit(r: ReferralV3) {
  if (r.status === 'Cancelled' || r.paymentStatus === 'Paid') return false;
  if (r.facilityName && r.facilityName !== OPEN && r.slot?.date) return false;
  return r.status === 'Submitted' || r.status === 'Booking in Progress';
}

function sendLink(r: ReferralV3, channel: LinkChannel): LinkState {
  const prev = r.link ?? { channels: [], resendCount: 0 };
  const count = (r.link?.sentAt ? prev.resendCount + 1 : 0);
  const link: LinkState = {
    ...prev,
    sentAt: new Date().toISOString(),
    channels: [...new Set([...prev.channels, channel])],
    lastChannel: channel,
    resendCount: count,
    nextResendAt: new Date(Date.now() + (count >= 3 ? 300_000 : 60_000)).toISOString(),
    expiresAt: plusDays(7),
  };
  r.link = link;
  return link;
}

/* ---------- Phase 4: centres, times and booking ---------- */
const booked = new Set<string>(); // providerId|date|time
// One time is "taken by someone else" between listing and booking, to show that path.
let raceArmed = true;
const key = (p: string, d: string, t: string) => `${p}|${d}|${t}`;
for (const r of mockReferrals) {
  const c = mockCentres.find((x) => x.name === r.facilityName);
  if (c && r.slot?.date) booked.add(key(c.providerId, r.slot.date, r.slot.time));
}
/** Free times with room for every service of the visit, back to back. */
function freeDays(providerId: string, serviceIds: string | string[], from: string, days: number) {
  const c = mockCentres.find((x) => x.providerId === providerId);
  const ids = Array.isArray(serviceIds) ? serviceIds : [serviceIds];
  const svcs = ids.map((id) => c?.services.find((x) => x.serviceId === id));
  if (!c || !ids.length || svcs.some((x) => !x)) return null;
  const minutesNeeded = svcs.reduce((n, x) => n + x!.duration, 0);
  return slotsFromHours(c.workingHours, minutesNeeded, from, days).map((d) => ({
    date: d.date,
    // Busy centres: every third time is already booked.
    times: d.times.filter((t, i) => !booked.has(key(providerId, d.date, t)) && (i + d.date.length + providerId.length) % 3 !== 0),
  }));
}
function tryBook(providerId: string, serviceIds: string[], slot: { date: string; time: string }): { ok: true; centre: typeof mockCentres[number]; price: number } | Response {
  const c = mockCentres.find((x) => x.providerId === providerId);
  const svcs = serviceIds.map((id) => c?.services.find((x) => x.serviceId === id));
  if (!c || !serviceIds.length || svcs.some((x) => !x)) return json(400, { success: false, message: 'That centre or service is no longer available.' });
  const day = freeDays(providerId, serviceIds, slot.date, 1)?.[0];
  const free = day?.times.includes(slot.time);
  const raced = raceArmed && providerId === 'prov-marina';
  if (!free || raced) {
    if (raced) { raceArmed = false; booked.add(key(providerId, slot.date, slot.time)); }
    return json(409, { success: false, error: 'slot_taken', message: 'That time was just taken.', days: freeDays(providerId, serviceIds, slot.date, 7) });
  }
  booked.add(key(providerId, slot.date, slot.time));
  return { ok: true, centre: c, price: svcs.reduce((n, x) => n + x!.price, 0) };
}

const idsOf = (b: Record<string, unknown>) => (Array.isArray(b.serviceIds) && b.serviceIds.length ? b.serviceIds.map(String) : [String(b.serviceId)]);
/** Request centres: the patient waits for the centre to accept (24 hours) before paying. In the demo they accept after a minute. */
const demoRequests = new Map<string, number>(); // referralId -> when the demo centre accepts
const requestFields = (c: (typeof mockCentres)[number]) => (c.instantBooking ? { centreRequest: null } : { centreRequest: { confirmBy: new Date(Date.now() + 24 * 36e5).toISOString(), acceptedAt: null } });
function acceptDueRequests() {
  const now = Date.now();
  for (const [id, due] of demoRequests) {
    if (due > now) continue;
    demoRequests.delete(id);
    const r = referrals.find((x) => x.referralId === id) as ReferralV3 | undefined;
    if (!r?.centreRequest || r.centreRequest.acceptedAt || r.status === 'Cancelled') continue;
    const at = new Date(due).toISOString();
    r.centreRequest = { ...r.centreRequest, acceptedAt: at };
    r.bookingEvents = [...(r.bookingEvents ?? []), { type: 'accepted', at }];
    r.status = 'Confirmed';
  }
}
const linesFor = (c: (typeof mockCentres)[number], ids: string[], parts: string[]) => ids.map((id, i) => {
  const x = c.services.find((y) => y.serviceId === id)!;
  return { serviceId: id, name: x.name, bodyPart: x.bodyPart ?? parts[i] ?? null, price: x.price };
});
const minutes = (t: string) => {
  const m = /(\d+):(\d+)\s*(AM|PM)/i.exec(t);
  return m ? String((Number(m[1]) % 12 + (m[3]!.toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(m[2])).padStart(4, '0') : '9999';
};

function mockPhase3(method: string, path: string, body: Record<string, unknown>, idem: string | null): Response | null {
  const findRef = (id: string) => referrals.find((r) => r.referralId === decodeURIComponent(id)) as ReferralV3 | undefined;

  if (method === 'POST' && path === '/referrals') {
    if (!body.patientName || !body.scanType || !body.bodyPart) {
      return json(400, { success: false, message: 'Patient name, scan type, and body part are required' });
    }
    // A retry with the same key returns the first referral instead of a second one.
    if (idem && byIdempotency.has(idem)) {
      const again = findRef(byIdempotency.get(idem)!);
      if (again) return json(200, { success: true, message: 'Referral already created', referral: again });
    }
    let facility: Partial<ReferralV3> = { facilityName: OPEN, facilityAddress: '', facilityPrice: 0, slot: { date: '', time: '', display: '' } };
    const wantSlot = body.slot as { date?: string; time?: string } | undefined;
    if (body.providerId && body.serviceId && wantSlot?.date && wantSlot.time) {
      const res = tryBook(String(body.providerId), idsOf(body), { date: wantSlot.date, time: wantSlot.time });
      if (res instanceof Response) return res;
      facility = { facilityName: res.centre.name, facilityAddress: [res.centre.address.street, res.centre.address.city].filter(Boolean).join(', '), facilityPrice: res.price, providerId: res.centre.providerId, serviceId: String(body.serviceId), facilityId: res.centre.providerId, slot: { date: wantSlot.date, time: wantSlot.time, display: slotDisplay(wantSlot.date, wantSlot.time) }, ...requestFields(res.centre) };
    }
    const n = referrals.filter((r) => r.referralId.startsWith('REF-EX-')).length + 1;
    const id = `REF-EX-${String(n + 20).padStart(4, '0')}`;
    const base = structuredClone(referrals[referrals.length - 1]!) as ReferralV3;
    const created: ReferralV3 = {
      ...base,
      ...(body as Partial<ReferralV3>),
      referralId: id,
      _id: id.toLowerCase(),
      doctorEmail: doctor.email,
      doctorName: doctor.fullname,
      status: facility.facilityName === OPEN ? 'Submitted' : (facility as { centreRequest?: unknown }).centreRequest ? 'Booking in Progress' : 'Confirmed',
      paymentStatus: 'Pending',
      paymentDetails: undefined,
      bookingEvents: [],
      centreRequest: null,
      ...facility,
      patientSyncStatus: 'Synced',
      clinicianSyncStatus: 'Synced',
      referralLink: `https://patient.example.invalid/?referralId=${id}`,
      link: { channels: [], resendCount: 0 },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    delete (created as Partial<ReferralV3> & { draftId?: string }).draftId;
    delete (created as Partial<ReferralV3> & { linkChannels?: unknown }).linkChannels;
    const channels = Array.isArray(body.linkChannels) ? (body.linkChannels as LinkChannel[]) : [];
    for (const c of channels) sendLink(created, c);
    if (created.link) { created.link.resendCount = 0; }
    referrals.unshift(created as Referral);
    if ((created as ReferralV3).centreRequest) demoRequests.set(id, Date.now() + 60_000);
    if (idem) byIdempotency.set(idem, id);
    if (typeof body.draftId === 'string') drafts.delete(body.draftId);
    return json(201, { success: true, message: 'Referral created', referral: created });
  }

  let m = /^\/referrals\/([^/]+)$/.exec(path);
  if (m && method === 'PATCH') {
    const r = findRef(m[1]!);
    if (!r) return json(404, { success: false, message: 'Referral not found' });
    if (!canEdit(r)) return json(409, { success: false, message: 'This referral can no longer be changed: the patient has booked or paid, or it was cancelled.' });
    const keep = { referralId: r.referralId, _id: r._id, status: r.status, paymentStatus: r.paymentStatus, link: r.link, referralLink: r.referralLink, createdAt: r.createdAt, facilityName: r.facilityName };
    Object.assign(r, body, keep, { editedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    delete (r as Partial<ReferralV3> & { draftId?: string }).draftId;
    delete (r as Partial<ReferralV3> & { linkChannels?: unknown }).linkChannels;
    return json(200, { success: true, referral: r });
  }
  m = /^\/referrals\/([^/]+)\/cancel$/.exec(path);
  if (m && method === 'POST') {
    const r = findRef(m[1]!);
    if (!r) return json(404, { success: false, message: 'Referral not found' });
    if (r.paymentStatus === 'Paid') return json(409, { success: false, message: 'The patient has paid, so this referral cannot be cancelled here. Contact support for a refund.' });
    if (r.status === 'Cancelled') return json(409, { success: false, message: 'This referral is already cancelled.' });
    r.status = 'Cancelled';
    r.cancelledAt = new Date().toISOString();
    r.cancelReason = String(body.reason ?? '').slice(0, 200);
    return json(200, { success: true, referral: r });
  }
  m = /^\/referrals\/([^/]+)\/send-link$/.exec(path);
  if (m && method === 'POST') {
    const r = findRef(m[1]!);
    if (!r) return json(404, { success: false, message: 'Referral not found' });
    if (r.status === 'Cancelled') return json(409, { success: false, message: 'This referral was cancelled.' });
    const ch = body.channel as LinkChannel;
    if (!['sms', 'whatsapp', 'email'].includes(ch)) return json(400, { success: false, message: 'Choose how to send the link.' });
    if (ch === 'email' && !r.patientEmail) return json(400, { success: false, message: 'There is no email for this patient.' });
    if (ch !== 'email' && !r.patientPhone) return json(400, { success: false, message: 'There is no phone number for this patient.' });
    const wait = r.link?.nextResendAt ? Date.parse(r.link.nextResendAt) - Date.now() : 0;
    if (wait > 0) return json(429, { success: false, message: `Please wait ${Math.ceil(wait / 1000)} seconds before sending again.`, nextResendAt: r.link!.nextResendAt });
    return json(200, { success: true, link: sendLink(r, ch) });
  }

  m = /^\/referrals\/([^/]+)\/book$/.exec(path);
  if (m && method === 'POST') {
    const r = findRef(m[1]!);
    if (!r) return json(404, { success: false, message: 'Referral not found' });
    if (r.paymentStatus === 'Paid' || r.status === 'Cancelled') return json(409, { success: false, error: 'not_bookable', message: 'This referral is paid or cancelled, so it cannot be booked again here.' });
    const slot = body.slot as { date: string; time: string };
    const res = tryBook(String(body.providerId), idsOf(body), slot);
    if (res instanceof Response) return res;
    Object.assign(r, { facilityName: res.centre.name, facilityAddress: [res.centre.address.street, res.centre.address.city].filter(Boolean).join(', '), facilityPrice: res.price, providerId: res.centre.providerId, serviceId: String(body.serviceId), facilityId: res.centre.providerId, services: linesFor(res.centre, idsOf(body), r.bodyParts ?? [r.bodyPart]), slot: { ...slot, display: slotDisplay(slot.date, slot.time) }, ...requestFields(res.centre), status: res.centre.instantBooking ? 'Confirmed' : 'Booking in Progress', clinicianSyncStatus: 'Synced', patientSyncStatus: 'Synced', bookingEvents: [], updatedAt: new Date().toISOString() });
    if (!res.centre.instantBooking) demoRequests.set(r.referralId, Date.now() + 60_000);
    return json(200, { success: true, referral: r });
  }

  if (method === 'GET' && path === '/drafts') return json(200, { success: true, drafts: [...drafts.values()] });
  m = /^\/drafts\/([^/]+)$/.exec(path);
  if (m && method === 'PUT') {
    const d: ServerDraft = { id: m[1]!, updatedAt: new Date().toISOString(), title: String(body.title ?? ''), data: (body.data as Record<string, unknown>) ?? {} };
    if (JSON.stringify(d.data).length > 50_000) return json(413, { success: false, message: 'Draft too large.' });
    drafts.set(d.id, d);
    return json(200, { success: true, draft: d });
  }
  if (m && method === 'DELETE') {
    drafts.delete(m[1]!);
    return json(200, { success: true });
  }

  if (method === 'POST' && path === '/clinician/licence') {
    const file = body.file as File | undefined;
    if (!file || typeof file === 'string') return json(400, { success: false, message: 'Attach a photo or PDF of your licence.' });
    if (file.size > 5 * 1024 * 1024) return json(413, { success: false, message: 'The file is larger than 5 MB.' });
    doctor = { ...doctor, licenseNumber: String(body.licenceNumber ?? doctor.licenseNumber), license_number: String(body.licenceNumber ?? doctor.licenseNumber), licenceStatus: 'in_review', licenceIssuingBody: String(body.issuingBody ?? ''), licenceNote: '' } as typeof doctor;
    return json(200, { success: true, user: doctor });
  }
  if (method === 'PUT' && path === '/clinician/signature') {
    const sig = body.signature as File | undefined;
    if (sig && typeof sig !== 'string' && sig.size > 300 * 1024) return json(413, { success: false, message: 'The signature image is too large.' });
    const toUrl = (f: File | undefined) => (f && typeof f !== 'string' && f.size ? URL.createObjectURL(f) : undefined);
    doctor = { ...doctor, signatureUrl: sig ? toUrl(sig) : (doctor as { signatureUrl?: string }).signatureUrl } as typeof doctor;
    if (body.remove === 'signature') delete (doctor as { signatureUrl?: string }).signatureUrl;
    return json(200, { success: true, user: doctor });
  }
  if (method === 'POST' && path === '/clinician/terms') {
    doctor = { ...doctor, termsAcceptedVersion: String(body.version ?? '') } as typeof doctor;
    return json(200, { success: true, user: doctor });
  }
  if (method === 'POST' && path === '/attachments') {
    const file = body.file as File | undefined;
    if (!file || typeof file === 'string') return json(400, { success: false, message: 'Choose a file.' });
    if (file.size > 10 * 1024 * 1024) return json(413, { success: false, message: 'The file is larger than 10 MB.' });
    return json(201, { success: true, attachment: { id: `att_${Math.random().toString(36).slice(2, 10)}`, name: file.name, size: file.size, mime: file.type } });
  }
  return null;
}

/* ---------- Phase 5: results and notifications ---------- */
const sent = new Map<string, number>(); // result id → last share time
function mockPhase5(method: string, path: string, body: Record<string, unknown>, url: URL): Response | null {
  const counts = () => ({ unread: results.filter((r) => !r.reviewedAt).length, unacknowledgedCritical: results.filter((r) => r.critical && !r.acknowledgedAt).length });
  // A brand-new doctor has no results or notifications yet.
  if (currentScenario() === 'empty' && method === 'GET' && (path === '/results' || path === '/notifications')) {
    return json(200, path === '/results' ? { success: true, results: [], unread: 0, unacknowledgedCritical: 0 } : { success: true, items: [], unread: 0, hasMore: false });
  }
  if (method === 'GET' && path === '/results') return json(200, { success: true, results, ...counts() });
  let m = /^\/results\/([^/]+)$/.exec(path);
  if (m && method === 'GET') {
    const r = results.find((x) => x.id === decodeURIComponent(m![1]!));
    if (!r) return json(404, { success: false, message: 'Result not found' });
    r.readAt ??= new Date().toISOString();
    return json(200, { success: true, result: r, pdfUrl: reportPdf(r) });
  }
  m = /^\/results\/([^/]+)\/(review|acknowledge|share)$/.exec(path);
  if (m && method === 'POST') {
    const r = results.find((x) => x.id === decodeURIComponent(m![1]!));
    if (!r) return json(404, { success: false, message: 'Result not found' });
    const now = new Date().toISOString();
    if (m[2] === 'acknowledge') {
      if (!r.critical) return json(409, { success: false, message: 'Only urgent results need acknowledging.' });
      const note = String(body.note ?? '').trim();
      if (note.length < 5) return json(400, { success: false, message: 'Say what you will do.' });
      Object.assign(r, { acknowledgedAt: now, acknowledgeNote: note.slice(0, 500) });
    } else if (m[2] === 'review') {
      if (r.critical && !r.acknowledgedAt) return json(409, { success: false, message: 'Acknowledge the urgent finding first.' });
      r.reviewedAt ??= now;
    } else {
      const last = sent.get(r.id) ?? 0;
      if (Date.now() - last < 60_000) return json(429, { success: false, message: 'Already sent. Try again in a minute.' });
      sent.set(r.id, Date.now());
      r.sharedAt = now;
    }
    return json(200, { success: true, result: r });
  }
  if (method === 'GET' && path === '/notifications') {
    const before = url.searchParams.get('before');
    const list = notices.filter((n) => !before || n.at < before).sort((a, b) => b.at.localeCompare(a.at));
    return json(200, { success: true, items: list.slice(0, 30), unread: notices.filter((n) => !n.read).length, hasMore: list.length > 30 });
  }
  if (method === 'POST' && path === '/notifications/read') {
    const ids = body.ids;
    notices.forEach((n) => { if (ids === 'all' || (Array.isArray(ids) && ids.includes(n.id))) n.read = true; });
    return json(200, { success: true, unread: notices.filter((n) => !n.read).length });
  }
  if (path === '/notifications/preferences') {
    if (method === 'GET') return json(200, { success: true, prefs });
    if (method === 'PUT') return json(200, { success: true, prefs: setPrefs(body as never) });
  }
  if (method === 'GET' && path === '/push/key') return json(200, { success: true, publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' });
  if (method === 'POST' && (path === '/push/subscribe' || path === '/push/unsubscribe')) return json(200, { success: true });
  return null;
}

/* ---------- Phase 6: account, privacy, support, telemetry ---------- */
const sessions = [
  { id: 'ses_this', device: 'This browser', createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), lastSeenAt: new Date().toISOString(), current: true, approxLocation: 'Lagos' },
  { id: 'ses_phone', device: 'Chrome on Android', createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString(), lastSeenAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), current: false, approxLocation: 'Lagos' },
  { id: 'ses_clinic', device: 'Edge on Windows', createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), lastSeenAt: new Date(Date.now() - 6 * 86_400_000).toISOString(), current: false, approxLocation: 'Ikeja' },
];
const contactCodes = new Map<string, { resendAt: number; tries: number }>();
let hasPassword = true;
let deletion: { scheduledFor: string; requestedAt: string } | null = null;
let lastExport = 0;
const tickets: { id: string; category: string; subject: string; status: string; createdAt: string; updatedAt: string; referralId?: string }[] = [
  { id: 'SUP-10231', category: 'payment', subject: 'Patient says they paid but it shows unpaid', status: 'resolved', createdAt: new Date(Date.now() - 12 * 86_400_000).toISOString(), updatedAt: new Date(Date.now() - 11 * 86_400_000).toISOString(), referralId: 'REF-EX-0001' },
];
export const telemetrySeen: unknown[] = [];

function mockPhase6(method: string, path: string, body: Record<string, unknown>): Response | null {
  if (method === 'POST' && path === '/telemetry') {
    telemetrySeen.push(body);
    (globalThis as { __rbrTelemetry?: unknown[] }).__rbrTelemetry = telemetrySeen;
    return json(200, { success: true });
  }
  if (method === 'GET' && path === '/auth/sessions') return json(200, { success: true, sessions });
  let m = /^\/auth\/sessions\/([^/]+)$/.exec(path);
  if (m && method === 'DELETE') {
    const i = sessions.findIndex((x) => x.id === m![1] && !x.current);
    if (i < 0) return json(404, { success: false, message: 'Session not found' });
    sessions.splice(i, 1);
    return json(200, { success: true });
  }
  if (method === 'POST' && path === '/auth/logout') return json(200, { success: true });
  if (method === 'POST' && path === '/auth/logout-others') {
    const n = sessions.filter((x) => !x.current).length;
    sessions.splice(0, sessions.length, ...sessions.filter((x) => x.current));
    return json(200, { success: true, revoked: n });
  }
  if (method === 'POST' && path === '/auth/contact/send') {
    const key = `${body.channel}:${body.value}`;
    const val = String(body.value ?? '');
    if (body.channel === 'email' && val.toLowerCase() === doctor.email.toLowerCase()) return json(400, { success: false, message: 'That is already your email.' });
    if (body.channel === 'phone' && val === doctor.phoneNumber) return json(400, { success: false, message: 'That is already your phone number.' });
    if (val.toLowerCase() === 'taken@example.com' || val === '+2348039999999') return json(409, { success: false, error: body.channel === 'email' ? 'emailTaken' : 'phoneTaken', message: 'Another account already uses that.' });
    const rec = contactCodes.get(key);
    if (rec && rec.resendAt > Date.now()) return json(429, { success: false, error: 'cooldown', message: 'Wait a moment before asking for another code.', until: rec.resendAt });
    contactCodes.set(key, { resendAt: Date.now() + 30_000, tries: 0 });
    return json(200, { success: true, cooldownMs: 30_000 });
  }
  if (method === 'POST' && path === '/auth/contact/verify') {
    const key = `${body.channel}:${body.value}`;
    const rec = contactCodes.get(key);
    if (!rec) return json(400, { success: false, error: 'expired', message: 'Ask for a new code.' });
    if (String(body.code) !== MOCK_CODE) {
      rec.tries += 1;
      const left = 5 - rec.tries;
      if (left <= 0) { contactCodes.delete(key); return json(429, { success: false, error: 'locked', message: 'Too many tries. Ask for a new code later.' }); }
      return json(400, { success: false, error: 'wrong', message: 'That code is not right.', left });
    }
    contactCodes.delete(key);
    doctor = body.channel === 'email' ? { ...doctor, email: String(body.value) } : { ...doctor, phoneNumber: String(body.value), phone_number: String(body.value) };
    return json(200, { success: true, user: doctor });
  }
  if (method === 'GET' && path === '/auth/password') return json(200, { success: true, hasPassword });
  if (method === 'POST' && path === '/auth/password') {
    const next = String(body.next ?? '');
    if (hasPassword && body.current !== MOCK_PASSWORD) return json(403, { success: false, message: 'Your current password is not right.' });
    if (next.length < 8) return json(400, { success: false, message: 'Use at least 8 characters.' });
    hasPassword = true;
    return json(200, { success: true });
  }
  if (method === 'POST' && path === '/account/export') {
    if (Date.now() - lastExport < 60 * 60_000) return json(429, { success: false, message: 'A download was asked for in the last hour. Check your email.' });
    lastExport = Date.now();
    return json(200, { success: true, readyBy: new Date(Date.now() + 15 * 60_000).toISOString(), sentTo: doctor.email });
  }
  if (path === '/account/deletion') {
    if (method === 'GET') return json(200, { success: true, deletion });
    if (method === 'POST') {
      if (String(body.confirm ?? '').trim().toLowerCase() !== doctor.email.toLowerCase()) return json(400, { success: false, message: 'Type your email exactly to confirm.' });
      deletion = { requestedAt: new Date().toISOString(), scheduledFor: new Date(Date.now() + 30 * 86_400_000).toISOString() };
      return json(200, { success: true, deletion });
    }
    if (method === 'DELETE') { deletion = null; return json(200, { success: true }); }
  }
  if (method === 'GET' && path === '/support/tickets') return json(200, { success: true, tickets });
  if (method === 'POST' && path === '/support/tickets') {
    const msg = String(body.message ?? '').trim();
    if (msg.length < 10) return json(400, { success: false, message: 'Tell us a little more.' });
    const t = { id: `SUP-${10232 + tickets.length}`, category: String(body.category), subject: String(body.subject ?? '').slice(0, 120), status: 'open', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...(body.referralId ? { referralId: String(body.referralId) } : {}) };
    tickets.unshift(t);
    return json(201, { success: true, ticket: t });
  }
  return null;
}


/* ---------- Phase 7: profile photo, commission, bank details ---------- */
const BANKS = [
  { code: '044', name: 'Access Bank' }, { code: '023', name: 'Citibank Nigeria' }, { code: '050', name: 'Ecobank Nigeria' },
  { code: '070', name: 'Fidelity Bank' }, { code: '011', name: 'First Bank of Nigeria' }, { code: '214', name: 'First City Monument Bank' },
  { code: '058', name: 'Guaranty Trust Bank' }, { code: '030', name: 'Heritage Bank' }, { code: '301', name: 'Jaiz Bank' },
  { code: '082', name: 'Keystone Bank' }, { code: '50211', name: 'Kuda Bank' }, { code: '999992', name: 'OPay' },
  { code: '999991', name: 'PalmPay' }, { code: '076', name: 'Polaris Bank' }, { code: '101', name: 'Providus Bank' },
  { code: '221', name: 'Stanbic IBTC Bank' }, { code: '068', name: 'Standard Chartered Bank' }, { code: '232', name: 'Sterling Bank' },
  { code: '032', name: 'Union Bank of Nigeria' }, { code: '033', name: 'United Bank For Africa' }, { code: '215', name: 'Unity Bank' },
  { code: '035', name: 'Wema Bank' }, { code: '057', name: 'Zenith Bank' },
];
let bankAccount: { bankCode: string; bankName: string; accountName: string; last4: string; updatedAt: string } | null = null;
const bankCodes = new Map<string, { resendAt: number; tries: number; left: number }>();
const dayAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const commissions = [
  { id: 'cm1', referralId: 'REF-EX-0003', patientName: 'Amaka Obi', scan: 'MRI lumbar spine', centre: 'Harbour Point Diagnostics', scanAmount: 185000, amount: 18500, status: 'pending', createdAt: dayAgo(2) },
  { id: 'cm2', referralId: 'REF-EX-0006', patientName: 'Ifeoma Nnaji', scan: 'CT abdomen', centre: 'Marina Scan Centre', scanAmount: 145000, amount: 14500, status: 'available', createdAt: dayAgo(5) },
  { id: 'cm3', referralId: 'REF-EX-0009', patientName: 'Tunde Adeyemi', scan: 'Ultrasound pelvis', centre: 'Northgate Imaging', scanAmount: 25000, amount: 2500, status: 'available', createdAt: dayAgo(8) },
  { id: 'cm4', referralId: 'REF-EX-0012', patientName: 'Femi Lawal', scan: 'CT abdomen', centre: 'Harbour Point Diagnostics', scanAmount: 150000, amount: 15000, status: 'paid', createdAt: dayAgo(20), paidAt: dayAgo(14), payoutId: 'PO-2026-11-004' },
  { id: 'cm5', referralId: 'REF-EX-0014', patientName: 'Kemi Adebayo', scan: 'Mammography', centre: 'Marina Scan Centre', scanAmount: 40000, amount: 4000, status: 'reversed', createdAt: dayAgo(18) },
];
const payouts = [
  { id: 'PO-2026-11-004', amount: 15000, status: 'paid', scheduledFor: dayAgo(14), paidAt: dayAgo(14), bankName: 'Guaranty Trust Bank', last4: '4821', reference: 'RQ-TRF-88213', items: 1 },
];
const photoUrl = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#59ebe9"/><circle cx="60" cy="46" r="22" fill="#181962"/><path d="M18 120c4-28 22-40 42-40s38 12 42 40" fill="#181962"/></svg>');

async function mockPhase7(method: string, path: string, body: Record<string, unknown>, empty: boolean): Promise<Response | null> {
  if (path === '/auth/profile/photo') {
    if (method === 'PUT') {
      const f = body.photo;
      if (!(f instanceof Blob)) return json(400, { success: false, message: 'Choose a photo.' });
      if (f.size > 5 * 1024 * 1024) return json(413, { success: false, message: 'That photo is larger than 5 MB.' });
      // The preview keeps the picture only in this tab.
      const url = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => res(photoUrl); r.readAsDataURL(f); });
      doctor = { ...doctor, photoUrl: url } as typeof doctor;
      return json(200, { success: true, user: doctor });
    }
    if (method === 'DELETE') {
      const { photoUrl: _p, ...rest } = doctor as typeof doctor & { photoUrl?: string };
      void _p;
      doctor = rest as typeof doctor;
      return json(200, { success: true, user: doctor });
    }
  }
  if (method === 'GET' && path === '/earnings') {
    const items = empty ? [] : commissions;
    const sum = (st: string) => items.filter((c) => c.status === st).reduce((n, c) => n + c.amount, 0);
    const next = new Date(); next.setDate(next.getDate() + ((5 - next.getDay() + 7) % 7 || 7));
    return json(200, {
      success: true,
      summary: { ratePercent: 10, pending: sum('pending'), available: sum('available'), paidThisMonth: 0, paidTotal: sum('paid'), nextPayoutOn: next.toISOString().slice(0, 10), minimumPayout: 5000 },
      items, payouts: empty ? [] : payouts,
    });
  }
  if (method === 'GET' && path === '/payouts/banks') return json(200, { success: true, banks: BANKS });
  if (method === 'GET' && path === '/payouts/bank-account') return json(200, { success: true, account: bankAccount });
  if (method === 'POST' && path === '/payouts/bank-account/resolve') {
    const num = String(body.accountNumber ?? '');
    const bank = BANKS.find((b) => b.code === body.bankCode);
    if (!bank) return json(400, { success: false, message: 'Choose your bank.' });
    if (!/^\d{10}$/.test(num)) return json(400, { success: false, message: 'Account numbers have 10 digits.' });
    if (num.startsWith('000')) return json(422, { success: false, message: 'We could not find that account. Check the number and the bank.' });
    return json(200, { success: true, accountName: 'ADAEZE CHIOMA NWOSU' });
  }
  if (method === 'POST' && path === '/payouts/bank-account/code') {
    const ch = 'both';
    const cur = bankCodes.get(ch);
    if (body.isResend && cur && cur.resendAt > Date.now()) return json(429, { success: false, error: 'cooldown', message: 'Wait a moment before asking for another code.', until: cur.resendAt });
    const left = cur ? (body.isResend ? cur.left - 1 : cur.left) : 3;
    if (left < 0) return json(429, { success: false, error: 'resends', message: 'No more codes for now. Try again in an hour.' });
    const resendAt = Date.now() + 30_000;
    bankCodes.set(ch, { resendAt, tries: 0, left });
    return json(200, { success: true, sentTo: '+234 ••• ••• 0000 and a•••@example.com', resendAt, resendsLeft: left });
  }
  if (method === 'PUT' && path === '/payouts/bank-account') {
    const ch = 'both';
    const cur = bankCodes.get(ch);
    if (!cur) return json(400, { success: false, message: 'Ask for a code first.' });
    if (String(body.code) !== '123456') {
      cur.tries += 1;
      if (cur.tries >= 5) { bankCodes.delete(ch); return json(429, { success: false, error: 'locked', message: 'Too many wrong codes. Ask for a new one.' }); }
      return json(400, { success: false, message: 'That code is not right.', left: 5 - cur.tries });
    }
    const bank = BANKS.find((b) => b.code === body.bankCode);
    const num = String(body.accountNumber ?? '');
    if (!bank || !/^\d{10}$/.test(num)) return json(400, { success: false, message: 'Check the bank and account number.' });
    bankCodes.delete(ch);
    bankAccount = { bankCode: bank.code, bankName: bank.name, accountName: 'ADAEZE CHIOMA NWOSU', last4: num.slice(-4), updatedAt: new Date().toISOString() };
    return json(200, { success: true, account: bankAccount });
  }
  return null;
}
