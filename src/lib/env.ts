// One place for build-time settings, validated so a typo never silently turns on mock data in production.
const mode = (import.meta.env.VITE_DATA_MODE ?? 'live') as string;

export const env = {
  dataMode: mode === 'mock' ? 'mock' : 'live',
  isPreview: import.meta.env.VITE_PREVIEW === '1',
  apiBase: (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api',
  patientPortalUrl: ((import.meta.env.VITE_PATIENT_PORTAL_URL as string | undefined) || 'https://resq-client.vercel.app').replace(/\/+$/, ''),
  // ResQ support contacts. Empty hides that option (decision O14).
  supportPhone: (import.meta.env.VITE_SUPPORT_PHONE as string | undefined) ?? '',
  supportWhatsApp: (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined) ?? '',
  supportEmail: (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) ?? '',
  websiteUrl: ((import.meta.env.VITE_WEBSITE_URL as string | undefined) || 'https://resq-website-dusky.vercel.app').replace(/\/+$/, ''),
  idleLockMinutes: clampInt(import.meta.env.VITE_IDLE_LOCK_MINUTES, 15, 0, 240),
  // Google sign-in (Firebase web settings; public by design). Empty API key hides "Continue with Google".
  firebase: {
    apiKey: (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined) ?? '',
    authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) ?? '',
    projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined) ?? '',
    appId: (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined) ?? '',
  },
  version: '0.1.0',
} as const;

// A plain build-time constant, so the build drops every preview-only branch (tips, fake Google sign-in) from live code.
export const isMock: boolean = import.meta.env.VITE_DATA_MODE === 'mock';

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
