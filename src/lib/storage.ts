// localStorage can throw (Safari private mode, storage full, blocked cookies). Every access goes through here.

/** Keys shared with the existing app and the website hand-off. Do not rename. */
export const LEGACY_KEYS = { token: 'resq_token', user: 'resq_user' } as const;

/** This app's own keys. Anything holding patient data must be listed in PHI_KEYS so sign-out clears it. */
export const KEYS = {
  theme: 'rbr_theme',
  installDismissedAt: 'rbr_install_dismissed_at',
  installDismissCount: 'rbr_install_dismiss_count',
  installNudged: 'rbr_install_nudged',
  mockScenario: 'rbr_mock_scenario',
  lastRoute: 'rbr_last_route',
} as const;

/** Prefixes of keys that may hold patient data (drafts and caches). Cleared on every sign-out. */
export const PHI_PREFIXES = ['resq_referral_drafts', 'rbr_draft', 'rbr_cache'] as const;

export function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function write(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function remove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* nothing to do */
  }
}

export function readJson<T>(key: string): T | null {
  const raw = read(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    remove(key); // corrupt value: drop it rather than crash on every start
    return null;
  }
}

/** Removes the session and every key that may hold patient data. Keeps preferences such as theme. */
export function clearSessionData(): void {
  remove(LEGACY_KEYS.token);
  remove(LEGACY_KEYS.user);
  remove(KEYS.lastRoute);
  try {
    const doomed: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && PHI_PREFIXES.some((p) => k.startsWith(p))) doomed.push(k);
    }
    doomed.forEach(remove);
    window.sessionStorage.clear();
  } catch {
    /* storage unavailable */
  }
}
