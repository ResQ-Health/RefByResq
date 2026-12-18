// Reads a JWT's payload to know when it expires. This is NOT verification: the server
// still checks every request. It only lets the app sign out on time instead of failing later.

export interface TokenInfo {
  exp?: number; // seconds since epoch
  email?: string;
  user_type?: string;
}

export function decodeToken(token: string | null | undefined): TokenInfo | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = decodeURIComponent(
      Array.from(atob(padded), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
    );
    const data = JSON.parse(json) as unknown;
    return data && typeof data === 'object' ? (data as TokenInfo) : null;
  } catch {
    return null;
  }
}

/** Milliseconds until the token expires, minus a safety margin for clock drift. Null if unknown. */
export function msUntilExpiry(token: string | null, now = Date.now(), skewMs = 60_000): number | null {
  const info = decodeToken(token);
  if (!info || typeof info.exp !== 'number') return null;
  return info.exp * 1000 - skewMs - now;
}

export function isExpired(token: string | null, now = Date.now()): boolean {
  const ms = msUntilExpiry(token, now);
  return ms !== null && ms <= 0;
}
