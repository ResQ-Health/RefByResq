// "Continue with Google": Firebase gives a Google ID token, the referral server checks it
// (POST /auth/google) and returns our own session. Firebase loads only when the button is tapped,
// and keeps nothing: its own sign-in is held in memory and dropped straight after.
import { env, isMock } from '../lib/env';

export const googleAvailable = isMock || Boolean(env.firebase.apiKey && env.firebase.authDomain);

export interface GoogleIdentity { idToken: string; email: string; fullname: string }
/** The doctor closed the Google window. Not an error worth showing. */
export class GoogleCancelled extends Error {}

const REDIRECT_FLAG = 'rq_google_redirect';

async function firebaseAuth() {
  const [{ initializeApp, getApps }, fa] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
  const app = getApps()[0] ?? initializeApp({
    apiKey: env.firebase.apiKey,
    authDomain: env.firebase.authDomain,
    projectId: env.firebase.projectId,
    appId: env.firebase.appId,
  });
  let auth;
  try {
    auth = fa.initializeAuth(app, { persistence: fa.inMemoryPersistence, popupRedirectResolver: fa.browserPopupRedirectResolver });
  } catch {
    auth = fa.getAuth(app); // already set up earlier in this page
  }
  return { auth, fa };
}

async function identityFrom(user: { email: string | null; displayName: string | null; getIdToken: () => Promise<string> }, signOut: () => Promise<void>): Promise<GoogleIdentity> {
  const idToken = await user.getIdToken();
  const out = { idToken, email: user.email ?? '', fullname: user.displayName ?? '' };
  await signOut().catch(() => undefined);
  return out;
}

/** Opens Google. Falls back to a full-page redirect where pop-ups are blocked (some installed apps). */
export async function signInWithGoogle(): Promise<GoogleIdentity> {
  if (isMock) {
    await new Promise((r) => setTimeout(r, 600));
    return { idToken: 'mock-google-id-token', email: 'adaeze.nwosu@example.com', fullname: 'Adaeze Nwosu' };
  }
  const { auth, fa } = await firebaseAuth();
  const provider = new fa.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const res = await fa.signInWithPopup(auth, provider);
    return identityFrom(res.user, () => fa.signOut(auth));
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') throw new GoogleCancelled();
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-environment') {
      try { sessionStorage.setItem(REDIRECT_FLAG, '1'); } catch { /* private mode: the redirect still works */ }
      await fa.signInWithRedirect(auth, provider);
      return new Promise<never>(() => undefined); // the page is leaving
    }
    throw err;
  }
}

/** After a redirect fallback, picks up the Google result on the sign-in page. */
export async function googleRedirectResult(): Promise<GoogleIdentity | null> {
  if (isMock) return null;
  let flagged = false;
  try { flagged = sessionStorage.getItem(REDIRECT_FLAG) === '1'; sessionStorage.removeItem(REDIRECT_FLAG); } catch { /* none */ }
  if (!flagged) return null;
  const { auth, fa } = await firebaseAuth();
  const res = await fa.getRedirectResult(auth);
  return res ? identityFrom(res.user, () => fa.signOut(auth)) : null;
}
