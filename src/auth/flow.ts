// State that travels between sign-in steps. Kept in memory only: a phone number or email
// never goes into the address bar or storage. A reload mid-flow starts again, which is safe.
import { useSyncExternalStore } from 'react';

export type Channel = 'phone' | 'email';
export interface Flow {
  channel: Channel;
  /** 'verify' is a password sign-in whose email is not confirmed yet (POST /auth/verify-code). */
  purpose: 'auth' | 'reset' | 'verify';
  /** What the server needs: E.164 phone or lower-case email */
  dest: string;
  /** What the doctor sees: masked */
  display: string;
  resendAt: number;
  resendsLeft: number;
  setupToken?: string;
  resetToken?: string;
  lockedUntil?: number;
  next: string;
}

/** Full-page messages, as on the website's clinician sign-in. */
export type NoticeKind = 'locked' | 'pwlocked' | 'resends' | 'regexpired' | 'forbidden' | 'generic';
export interface Notice { kind: NoticeKind; until?: number; message?: string }
let notice: Notice | null = null;
export function setNotice(n: Notice | null) { notice = n; subs.forEach((s) => s()); }
export function getNotice() { return notice; }

let flow: Flow | null = null;
const subs = new Set<() => void>();

export function setFlow(next: Flow | null) {
  flow = next;
  subs.forEach((s) => s());
}
export function patchFlow(p: Partial<Flow>) {
  if (flow) setFlow({ ...flow, ...p });
}
export function getFlow() {
  return flow;
}
export function useNotice(): Notice | null {
  return useSyncExternalStore((s) => { subs.add(s); return () => subs.delete(s); }, () => notice);
}
export function useFlow(): Flow | null {
  return useSyncExternalStore(
    (s) => {
      subs.add(s);
      return () => subs.delete(s);
    },
    () => flow,
  );
}

let leaving = false;
/** True between a finished flow and the next screen showing. Guards render nothing
 *  then, instead of bouncing back to the start (router moves are transitions). */
export function isLeaving() { return leaving; }
/** Clears the flow once the app has moved on to the next screen. */
export function endFlow() {
  leaving = true;
  setTimeout(() => { leaving = false; setFlow(null); }, 1000);
}
