// First-party error reports and usage events. Patient data never leaves in them:
// routes lose their ids, text loses emails, phone numbers, ids and long numbers,
// and events carry only names and small, known values.
import { api } from '../api/client';
import { env } from './env';
import { features } from './features';
import type { TelemetryError, TelemetryEvent } from '../contract/contract';

/** Events the app may send. Anything else is dropped. */
export const EVENTS = [
  'signed_in', 'referral_started', 'referral_sent', 'referral_edited', 'referral_cancelled',
  'booking_made', 'link_sent', 'result_opened', 'result_reviewed', 'critical_acknowledged',
  'payment_reminder', 'support_ticket', 'push_on', 'install_shown', 'install_done',
] as const;
export type EventName = (typeof EVENTS)[number];

const MAX_ERRORS = 30; // per page load
const MAX_EVENTS = 200;
let errors: TelemetryError[] = [];
let events: TelemetryEvent[] = [];
const seen = new Set<string>();
let errorCount = 0;
let eventCount = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Strip anything that could identify a patient or a doctor from free text. */
export function scrub(text: string): string {
  return String(text ?? '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\bREF-[A-Z0-9-]+/gi, '[ref]')
    .replace(/\b(res|rep|ses|att|usr|prov)_[A-Za-z0-9_]+/g, '[id]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
    .replace(/[?&](code|token|referralId|email|phone)=[^&\s]*/gi, '?[param]')
    .slice(0, 500);
}

/** "/referrals/REF-123/print" → "/referrals/:id/print"; drafts and results the same. */
export function routeOf(pathname: string): string {
  return pathname
    .split('/')
    .map((seg, i, all) => (i > 0 && ['referrals', 'results', 'patients', 'refer'].includes(all[i - 1] ?? '') && seg && !['new', 'sent'].includes(seg) ? ':id' : seg))
    .join('/')
    .replace(/\/refer\/:id\/[a-z]+$/, '/refer/:id/:step');
}

function device(): string {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? 'Android' : /iphone|ipad/i.test(ua) ? 'iOS' : /mac/i.test(ua) ? 'macOS' : /windows/i.test(ua) ? 'Windows' : 'Other';
  const installed = window.matchMedia?.('(display-mode: standalone)').matches ? 'installed' : 'browser';
  return `${os}, ${installed}, ${window.innerWidth < 700 ? 'phone' : window.innerWidth < 1100 ? 'tablet' : 'desktop'}`;
}

function schedule() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; void flush(); }, 10_000);
}

export async function flush(): Promise<void> {
  if (!errors.length && !events.length) return;
  const body = { errors: errors.splice(0), events: events.splice(0, 50) };
  try { await api('POST /telemetry', { body }); } catch { /* monitoring must never break the app */ }
  if (events.length) schedule();
}

export function reportError(err: unknown, where = 'window'): void {
  if (!features.telemetry || errorCount >= MAX_ERRORS) return;
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Unknown error');
  const message = scrub(`${where}: ${e.message}`);
  if (seen.has(message)) return;
  seen.add(message);
  errorCount++;
  errors.push({ at: new Date().toISOString(), message, stack: e.stack ? scrub(e.stack).slice(0, 1500) : undefined, route: routeOf(location.pathname), release: env.version, device: device() });
  schedule();
}

export function track(name: EventName, props?: Record<string, string | number | boolean>): void {
  if (!features.telemetry || !EVENTS.includes(name) || eventCount >= MAX_EVENTS) return;
  eventCount++;
  const safe: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(props ?? {})) {
    if (typeof v === 'number' || typeof v === 'boolean') safe[k] = v;
    else if (typeof v === 'string' && /^[a-z0-9_ -]{1,24}$/i.test(v)) safe[k] = v; // short labels only, never free text
  }
  events.push({ at: new Date().toISOString(), name, route: routeOf(location.pathname), ...(Object.keys(safe).length ? { props: safe } : {}) });
  schedule();
}

/** Called once at start. */
export function startTelemetry(): void {
  if (!features.telemetry) return;
  window.addEventListener('error', (e) => reportError(e.error ?? e.message, 'error'));
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush(); });
}

/** Test helper. */
export function _pending() { return { errors, events }; }
