// Where to send the doctor after sign-in. Only this app's own pages: never another site
// (open redirect), never protocol-relative (//evil.com), never javascript: or backslash tricks.

const ALLOWED_PREFIXES = [
  '/home', '/referrals', '/results', '/patients', '/appointments', '/payments',
  '/notifications', '/support', '/settings', '/profile', '/more',
];

export function safeNext(raw: string | null | undefined, fallback = '/home'): string {
  if (!raw) return fallback;
  let value: string;
  try {
    value = decodeURIComponent(raw).trim();
  } catch {
    return fallback;
  }
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\u0000-\u001f]/.test(value)) {
    return fallback;
  }
  let url: URL;
  try {
    url = new URL(value, 'https://app.invalid');
  } catch {
    return fallback;
  }
  if (url.origin !== 'https://app.invalid') return fallback;
  const ok = ALLOWED_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(p + '/'));
  return ok ? url.pathname + url.search + url.hash : fallback;
}
