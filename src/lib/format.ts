import { formatMoney } from './currency';
// Formats for Nigeria: naira, Lagos time, day-month dates. One place so every screen agrees.

const TZ = 'Africa/Lagos';
const LOCALE = 'en-NG';

const naira = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 });

/** "₦45,000", or "Price pending" when the price is not known (design system rule: never "₦0" or "Free"). */
/** A total on a summary card: 0 in the doctor's local currency until there is an amount (ResQ amounts are in naira). */
export function formatTotal(amount: number | null | undefined, localCurrency: string): string {
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? naira.format(amount) : formatMoney(0, localCurrency);
}

export function formatNaira(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return 'Price pending';
  return naira.format(amount);
}

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "15 Dec 2026" */
export function formatDate(value: string | number | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

/** "Tuesday, 15 December" */
export function formatLongDay(value: string | number | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(d);
}

/** "2:00 pm" */
export function formatTime(value: string | number | Date | null | undefined): string {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function formatRelative(value: string | number | Date | null | undefined, now = Date.now()): string {
  const d = toDate(value);
  if (!d) return '';
  const s = Math.round((now - d.getTime()) / 1000);
  if (s < 0) return formatDate(d);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  return formatDate(d);
}

/** Greeting by Lagos time. */
export function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', hour12: false }).format(now));
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** "AN" from "Dr Adaeze Nwosu"; ignores titles. "?" when empty. */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '')
    .replace(/^(dr|prof|mr|mrs|ms|miss)\.?\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** "Dr Nwosu" from a full name, for greetings. Falls back to "Doctor". */
export function doctorShortName(fullname: string | null | undefined): string {
  const words = (fullname ?? '').replace(/^(dr|prof)\.?\s+/i, '').trim().split(/\s+/).filter(Boolean);
  const last = words[words.length - 1];
  return last ? `Dr ${last}` : 'Doctor';
}

/** Masks a phone for display in lists: +234 803 ••• 4512 */
export function maskPhone(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/[^\d+]/g, '');
  if (digits.length < 7) return phone ?? '';
  return `${digits.slice(0, digits.length - 7)} ${digits.slice(-7, -4)} ••• ${digits.slice(-4)}`.trim();
}

/** "+234 803 000 0014" for Nigerian numbers; other numbers are grouped plainly. */
export function formatPhone(phone: string | null | undefined): string {
  const raw = (phone ?? '').trim();
  const d = raw.replace(/[^\d]/g, '');
  if (/^234\d{10}$/.test(d)) return `+234 ${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}`;
  if (/^0\d{10}$/.test(d)) return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  return raw;
}
