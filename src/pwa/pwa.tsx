import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { env } from '../lib/env';
import { KEYS, read, write } from '../lib/storage';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallMode = 'installed' | 'prompt' | 'ios' | 'unsupported';

interface PwaApi {
  /** A new version is waiting. The doctor chooses when to reload, so nothing is lost mid-task. */
  needRefresh: boolean;
  applyUpdate: () => void;
  dismissUpdate: () => void;
  installMode: InstallMode;
  install: () => Promise<boolean>;
  installDismissed: boolean;
  dismissInstall: () => void;
  /** A one-line nudge at a good moment. True at most once per moment, once per session, on phones and tablets. */
  takeNudge: (moment: NudgeMoment) => boolean;
  /** A nudge already showed this session, so the Home card stays out of the way. */
  nudgedThisSession: boolean;
}
export type NudgeMoment = 'welcome' | 'first-referral';

const Ctx = createContext<PwaApi | null>(null);
/** "Not now" backs off: 7 days after the first, 30 after the second, then never (Settings keeps the card). */
const BACKOFF_DAYS = [7, 30];
const SESSION_KEY = 'rbr_install_nudge_session';
function dismissedNow(): boolean {
  const count = Number(read(KEYS.installDismissCount) ?? (read(KEYS.installDismissedAt) ? 1 : 0)) || 0;
  if (count <= 0) return false;
  const days = BACKOFF_DAYS[count - 1];
  if (days === undefined) return true;
  const at = Number(read(KEYS.installDismissedAt) ?? 0);
  return at > 0 && Date.now() - at < days * 86_400_000;
}
function sessionNudged(): boolean {
  try { return window.sessionStorage.getItem(SESSION_KEY) === '1'; } catch { return false; }
}
function smallScreen(): boolean {
  return Boolean(window.matchMedia?.('(max-width: 899px), (pointer: coarse)').matches);
}

export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch support gives it away.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function PwaProvider({ children }: { children: ReactNode }) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updater, setUpdater] = useState<((reload?: boolean) => Promise<void>) | null>(null);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => isStandalone());
  const [installDismissed, setInstallDismissed] = useState(dismissedNow);
  const [nudgedThisSession, setNudgedThisSession] = useState(sessionNudged);

  useEffect(() => {
    if (env.isPreview || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | undefined;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      const update = registerSW({
        immediate: true,
        onNeedRefresh: () => setNeedRefresh(true),
        onRegisteredSW: (_url, reg) => {
          if (!reg) return;
          // Check for a new version hourly and whenever the app comes back to the front.
          interval = setInterval(() => void reg.update(), 60 * 60_000);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void reg.update();
          });
        },
      });
      setUpdater(() => update);
    });
    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault(); // we show our own, calmer prompt
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installMode: InstallMode = installed ? 'installed' : deferred ? 'prompt' : isIos() ? 'ios' : 'unsupported';

  const install = useCallback(async () => {
    if (!deferred) return false;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    setDeferred(null);
    return choice.outcome === 'accepted';
  }, [deferred]);

  const dismissInstall = useCallback(() => {
    const count = (Number(read(KEYS.installDismissCount) ?? (read(KEYS.installDismissedAt) ? 1 : 0)) || 0) + 1;
    write(KEYS.installDismissCount, String(count));
    write(KEYS.installDismissedAt, String(Date.now()));
    setInstallDismissed(true);
  }, []);

  const takeNudge = useCallback((moment: NudgeMoment) => {
    if (installed || installMode === 'unsupported' || installMode === 'installed') return false;
    if (dismissedNow() || sessionNudged() || !smallScreen()) return false;
    const seen = (read(KEYS.installNudged) ?? '').split(',').filter(Boolean);
    if (seen.includes(moment)) return false;
    write(KEYS.installNudged, [...seen, moment].join(','));
    try { window.sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* best effort */ }
    setNudgedThisSession(true);
    return true;
  }, [installed, installMode]);

  const value = useMemo<PwaApi>(() => ({
    needRefresh,
    applyUpdate: () => void updater?.(true),
    dismissUpdate: () => setNeedRefresh(false),
    installMode,
    install,
    installDismissed,
    dismissInstall,
    takeNudge,
    nudgedThisSession,
  }), [needRefresh, updater, installMode, install, installDismissed, dismissInstall, takeNudge, nudgedThisSession]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePwa(): PwaApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePwa must be used inside PwaProvider');
  return v;
}
