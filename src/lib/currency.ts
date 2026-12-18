// The currency for the doctor's location, from their IP (Vercel's /api/geo), for amounts with nothing in them yet.
// Amounts that come from ResQ are in naira today, so they keep their own currency (see formatNaira).
import { useEffect, useState } from 'react';
import { env } from './env';

const EURO = 'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');
const BY_COUNTRY: Record<string, string> = {
  NG: 'NGN', GH: 'GHS', KE: 'KES', ZA: 'ZAR', EG: 'EGP', RW: 'RWF', UG: 'UGX', TZ: 'TZS', ET: 'ETB', ZM: 'ZMW',
  CM: 'XAF', GA: 'XAF', SN: 'XOF', CI: 'XOF', BJ: 'XOF', TG: 'XOF', BF: 'XOF', ML: 'XOF', NE: 'XOF', MA: 'MAD',
  US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', IN: 'INR', AE: 'AED', SA: 'SAR', QA: 'QAR', CH: 'CHF',
  ...Object.fromEntries(EURO.map((c) => [c, 'EUR'])),
};
const KEY = 'rbr_country';
const DEFAULT = 'NGN';

export function currencyFor(country: string | null | undefined): string {
  return (country && BY_COUNTRY[country.toUpperCase()]) || DEFAULT;
}

let cached: string | null = null;
let pending: Promise<string> | null = null;

function fromBrowser(): string | null {
  try { const r = new Intl.Locale(navigator.language).maximize().region; return r ?? null; } catch { return null; }
}

async function lookup(): Promise<string> {
  try { const s = sessionStorage.getItem(KEY); if (s) return s; } catch { /* private mode */ }
  let country: string | null = null;
  if (env.dataMode !== 'mock') {
    try {
      const r = await fetch('/api/geo', { cache: 'no-store', credentials: 'omit' });
      if (r.ok) { const j = (await r.json()) as { country?: unknown }; if (typeof j.country === 'string' && /^[A-Z]{2}$/.test(j.country)) country = j.country; }
    } catch { /* offline: fall back */ }
  }
  country ??= env.dataMode === 'mock' ? 'NG' : fromBrowser();
  const c = country ?? 'NG';
  try { sessionStorage.setItem(KEY, c); } catch { /* ignore */ }
  return c;
}

export function useLocalCurrency(): string {
  const [cur, setCur] = useState(cached ?? DEFAULT);
  useEffect(() => {
    if (cached) return;
    pending ??= lookup().then((c) => (cached = currencyFor(c)));
    let live = true;
    void pending.then((c) => { if (live) setCur(c); });
    return () => { live = false; };
  }, []);
  return cur;
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString('en')}`;
  }
}
