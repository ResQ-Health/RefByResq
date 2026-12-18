import { track } from '../lib/telemetry';
import { features } from '../lib/features';
import { dropPushOnSignOut } from '../pwa/push';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, apiChecked, onUnauthorized, resetUnauthorizedLatch, ApiFailure } from '../api/client';
import { MeResponseSchema, SessionResponseSchema, type ParsedClinician } from '../api/schemas';
import { LEGACY_KEYS, clearSessionData, read, readJson, write } from '../lib/storage';
import { clearAll } from '../data/store';
import { decodeToken, isExpired, msUntilExpiry } from '../lib/jwt';

export type SignOutReason = 'manual' | 'expired' | 'unauthorized' | 'other-tab' | 'wrong-role';

export type SessionState =
  | { status: 'checking' }
  | { status: 'signed-out'; reason?: SignOutReason }
  /** offline: the stored session could not be confirmed because the network is down. The app works read-only. */
  | { status: 'signed-in'; user: ParsedClinician; confirmed: boolean };

interface SessionApi {
  state: SessionState;
  user: ParsedClinician | null;
  /** Saves a token and user returned by the server (hand-off, sign-in, setup). */
  establish: (token: string, user: ParsedClinician) => void;
  signOut: (reason?: SignOutReason) => void;
  /** Confirms the stored session with the server. */
  refresh: () => Promise<void>;
  exchangeHandoff: (code: string) => Promise<void>;
  /** After a profile change the server returns the updated doctor. */
  updateUser: (user: ParsedClinician) => void;
}

const Ctx = createContext<SessionApi | null>(null);
const channelName = 'rbr-session';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'checking' });
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const generation = useRef(0);
  const clearTimer = () => {
    if (expiryTimer.current) clearTimeout(expiryTimer.current);
    expiryTimer.current = null;
  };

  const signOut = useCallback((reason: SignOutReason = 'manual') => {
    clearTimer();
    generation.current += 1; // any session check still in flight is now stale
    // Stop pushes to this device. The browser drops the subscription; the server removes it
    // when the push service reports it gone (the token may already be cleared below).
    if (reason !== 'other-tab') void dropPushOnSignOut();
    // Revoke this token on the server too. The call reads the token before it is cleared below.
    if (reason === 'manual' && features.accountApi) void api('POST /auth/logout', { body: {} }).catch(() => {});
    clearSessionData(); // token, cached user, drafts and any cached patient data
    clearAll(); // in-memory server data
    setState({ status: 'signed-out', reason });
    if (reason !== 'other-tab') {
      try {
        channel.current?.postMessage({ type: 'signed-out' });
      } catch {
        /* channel closed */
      }
    }
  }, []);

  const scheduleExpiry = useCallback((token: string) => {
    clearTimer();
    const ms = msUntilExpiry(token);
    if (ms === null) return;
    // setTimeout overflows past ~24.8 days; tokens last 7, but guard anyway.
    expiryTimer.current = setTimeout(() => signOut('expired'), Math.max(0, Math.min(ms, 2_000_000_000)));
  }, [signOut]);

  const establish = useCallback((token: string, user: ParsedClinician) => {
    if (user.user_type && user.user_type !== 'Clinician') {
      signOut('wrong-role');
      return;
    }
    write(LEGACY_KEYS.token, token);
    write(LEGACY_KEYS.user, JSON.stringify(user));
    resetUnauthorizedLatch();
    scheduleExpiry(token);
    setState({ status: 'signed-in', user, confirmed: true });
    track('signed_in');
  }, [scheduleExpiry, signOut]);

  const refresh = useCallback(async () => {
    const token = read(LEGACY_KEYS.token);
    if (!token || isExpired(token)) {
      if (token) signOut('expired');
      else setState({ status: 'signed-out' });
      return;
    }
    const claims = decodeToken(token);
    if (claims?.user_type && claims.user_type !== 'Clinician') {
      signOut('wrong-role');
      return;
    }
    const cached = readJson<ParsedClinician>(LEGACY_KEYS.user);
    // Open straight away with the saved profile; the check below signs out if the server refuses the session.
    if (cached && typeof cached.email === 'string') {
      scheduleExpiry(token);
      setState({ status: 'signed-in', user: cached, confirmed: true });
    }
    const gen = generation.current;
    // A sign-out (here or in another tab) while the check was in flight wins over its answer.
    const stale = () => gen !== generation.current || read(LEGACY_KEYS.token) !== token;
    try {
      const me = await apiChecked('GET /auth/me', MeResponseSchema);
      if (stale()) return;
      write(LEGACY_KEYS.user, JSON.stringify(me.user));
      scheduleExpiry(token);
      setState({ status: 'signed-in', user: me.user, confirmed: true });
    } catch (err) {
      if (stale()) return;
      if (err instanceof ApiFailure && (err.status === 401 || err.status === 403)) {
        signOut(err.status === 403 ? 'wrong-role' : 'unauthorized');
        return;
      }
      // Network or server trouble: keep the doctor in with what we know, unconfirmed.
      if (cached && typeof cached.email === 'string') {
        scheduleExpiry(token);
        setState({ status: 'signed-in', user: cached, confirmed: false });
      } else {
        setState({ status: 'signed-out' });
      }
    }
  }, [scheduleExpiry, signOut]);

  const updateUser = useCallback((user: ParsedClinician) => {
    write(LEGACY_KEYS.user, JSON.stringify(user));
    setState((st) => (st.status === 'signed-in' ? { ...st, user } : st));
  }, []);

  const exchangeHandoff = useCallback(async (code: string) => {
    const res = await apiChecked('POST /auth/exchange-handoff', SessionResponseSchema, { body: { code } });
    establish(res.token, res.user);
  }, [establish]);

  // First check, 401 from any request, sign-out in another tab, token removed elsewhere.
  useEffect(() => {
    void refresh();
    const offUnauthorized = onUnauthorized(() => signOut('unauthorized'));
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel(channelName);
      channel.current.onmessage = (e: MessageEvent<{ type?: string }>) => {
        if (e.data?.type === 'signed-out') signOut('other-tab');
      };
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === LEGACY_KEYS.token && !e.newValue) signOut('other-tab');
      if (e.key === LEGACY_KEYS.token && e.newValue) void refresh();
    };
    window.addEventListener('storage', onStorage);
    // Recheck when the app comes back after a long time in the background (phones suspend timers).
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const token = read(LEGACY_KEYS.token);
      if (token && isExpired(token)) signOut('expired');
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      offUnauthorized();
      channel.current?.close();
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
      clearTimer();
    };
  }, [refresh, signOut]);

  const value = useMemo<SessionApi>(() => ({
    state,
    user: state.status === 'signed-in' ? state.user : null,
    establish,
    signOut,
    refresh,
    exchangeHandoff,
    updateUser,
  }), [state, establish, signOut, refresh, exchangeHandoff, updateUser]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}

/** Mock mode only: signs in as the example doctor. */
export async function signInWithExampleAccount(establish: SessionApi['establish']) {
  if (import.meta.env.VITE_DATA_MODE !== 'mock') throw new Error('Example sign-in is only available in mock mode.');
  const { mockToken, mockDoctor } = await import('../api/mock/data');
  establish(mockToken(), { ...mockDoctor });
}
