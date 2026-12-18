// Doctor sign-in, ported from the website's clinician sign-in (resq-website, src/auth/ClinicianSignIn.tsx and
// clinicianApiRuntime.ts, branch fix/sign-in-and-service-finder). Same steps, wording, endpoints and limits.
// One difference: the website ends by handing the doctor to this app (POST /auth/handoff-code); here the
// session starts directly. Each step has its own address so the phone's back gesture works.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { apiChecked, ApiFailure, api } from '../api/client';
import { SessionResponseSchema } from '../api/schemas';
import { describeProblem } from '../api/errors';
import { useSession, type SignOutReason } from '../session/session';
import { Banner, Button, TextField } from '../ui/components';
import { Icon } from '../ui/Icon';
import { safeNext } from '../lib/redirect';
import { env, isMock } from '../lib/env';
import { COUNTRIES, fmtClock, inferDial, passwordRule, validateEmail, validateLicencePair, validateName, validatePhone, type Dial } from './validation';
import { endFlow, getFlow, isLeaving, patchFlow, setFlow, setNotice, useFlow, useNotice, type Channel, type Flow, type Notice } from './flow';
import { googleAvailable, GoogleCancelled, googleRedirectResult, signInWithGoogle, type GoogleIdentity } from './google';
import './auth.css';

const MOCK_CODE_HINT = '123456';
const W = env.websiteUrl;

/* ---------- Layout ---------- */
interface Back { to?: string; onClick?: () => void; label: string }
interface Msg { tone: 'err' | 'ok' | 'info'; text: string }

function AuthLayout({ back, kicker, title, lede, line, banner, children }: { back?: Back; kicker?: string; title: string; lede?: ReactNode; line?: string; banner?: Msg | null; children: ReactNode }) {
  const navigate = useNavigate();
  useEffect(() => {
    document.querySelector<HTMLElement>('.si h1')?.focus({ preventScroll: true });
    document.title = `${title.replace(/\.$/, '')} · RefByResQ`;
  }, [title]);
  return (
    <div className="si">
      <div className="si-col">
        <header className="si-top">
          <Link to="/sign-in" className="si-brand" aria-label="RefByResQ sign in">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={30} height={30} />
            <b>RefByResQ</b>
          </Link>
        </header>
        <main className="si-main">
          <div className="si-wrap">
            {back ? (
              <button type="button" className="si-back" aria-label={back.label} onClick={() => (back.onClick ? back.onClick() : navigate(back.to ?? '/sign-in'))}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5m7 7-7-7 7-7" /></svg>
              </button>
            ) : null}
            {banner ? (
              banner.tone === 'err'
                ? <p className="si-err-line" role="alert"><Icon name="alert" size={16} />{banner.text}</p>
                : <div className="si-banner"><Banner tone={banner.tone === 'ok' ? 'done' : 'neutral'} icon={banner.tone === 'ok' ? 'check' : 'info'}>{banner.text}</Banner></div>
            ) : null}
            {kicker ? <span className="si-kick">{kicker}</span> : null}
            <h1 tabIndex={-1}>{title}</h1>
            {lede ? <p className="si-lede" aria-live="polite">{lede}</p> : null}
            {line ? <p className="si-line">{line}</p> : null}
            {children}
          </div>
        </main>
        <footer className="si-foot">
          <a href={`${W}/terms`} target="_blank" rel="noopener noreferrer">Terms of Use</a>
          <a href={`${W}/privacy`} target="_blank" rel="noopener noreferrer">Privacy Policy</a>
          <a href={`${W}/help-centre`} target="_blank" rel="noopener noreferrer">Help</a>
          <a href={`${W}/sign-in`}>Patient sign in</a>
        </footer>
      </div>
      <MeetPanel />
    </div>
  );
}

const ic = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
const DocIcon = () => <svg {...ic}><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></svg>;
const PinIcon = () => <svg {...ic}><path d="M12 21s7-6.2 7-11.5A7 7 0 005 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>;
const EyeIcon = () => <svg {...ic}><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
const SendIcon = () => <svg {...ic}><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg>;
const MailIcon = () => <svg {...ic} strokeWidth={1.8}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 8 8 6 8-6" /></svg>;
const GoogleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6C12.3 13.5 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
    <path fill="#FBBC05" d="M10.4 28.8a14.5 14.5 0 0 1 0-9.6l-7.8-6a24 24 0 0 0 0 21.6l7.8-6z" />
    <path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2.1 1.4-4.7 2.3-7.7 2.3-6.3 0-11.7-4-13.6-9.8l-7.8 6C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

/** The website's "Meet RefByResQ" panel. Desktop shows it in full; tablets keep the three points. */
function MeetPanel() {
  return (
    <aside className="ax" aria-label="About RefByResQ for clinicians">
      <div className="ax-in">
        <div className="ax-head">
          <span className="ax-ey"><i />Meet RefByResQ</span>
          <h2>Better referrals. <mark className="ax-mk">A clearer path</mark> for your patients.</h2>
          <p>Create diagnostic referrals, connect patients with available centres and follow their progress.</p>
        </div>
        <figure className="ax-demo" role="img" aria-label="Illustration of a RefByResQ referral: a CT scan referral with a choice of centre, and a tracker of its progress.">
          <div className="ax-frame">
            <div className="ax-fh"><span className="ax-tl sm"><DocIcon /></span><b>New referral</b></div>
            <div className="ax-fb">
              <div className="ax-fl"><small>Patient</small><div className="ax-fld"><span className="ax-av"><Icon name="user" size={14} /></span>Select a patient</div></div>
              <div className="ax-fl"><small>Examination</small><div className="ax-fld">CT scan · Abdomen &amp; Pelvis<span className="ax-ch">With contrast</span></div></div>
              <div className="ax-fl"><small>Centre</small><div className="ax-seg"><span className="on">Patient chooses</span><span>Choose a centre</span></div></div>
              <div className="ax-go">Send referral <Icon name="chevronRight" size={16} /></div>
            </div>
          </div>
          <div className="ax-upd ax-u1"><span className="ax-tl"><SendIcon /></span><div><b>Referral sent</b><span>Waiting for the centre</span></div><time>Just now</time></div>
          <div className="ax-upd ax-u2">
            <small>Referral progress</small>
            <ol className="ax-trk"><li className="done">Sent</li><li className="now">Seen by centre</li><li>Booked</li></ol>
          </div>
          <figcaption className="ax-cap">Illustrative composition, not live data.</figcaption>
        </figure>
        <ul className="ax-pts">
          <li><span className="ax-tl"><DocIcon /></span><b>Create referrals</b><span>Send a clear referral without the paperwork.</span></li>
          <li><span className="ax-tl"><PinIcon /></span><b>Choose a centre</b><span>Pick a centre yourself, or let your patient choose.</span></li>
          <li><span className="ax-tl"><EyeIcon /></span><b>Follow progress</b><span>Know where every referral stands, without calling.</span></li>
        </ul>
      </div>
    </aside>
  );
}

/** Ticks once a second while a countdown runs. */
function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function MockTips() {
  if (!isMock) return null;
  return (
    <details className="si-mock">
      <summary>Preview tips</summary>
      <p>Existing doctor: 0803 000 0000 or adaeze.nwosu@example.com. Any other number or email creates a new account.</p>
      <p>Code {MOCK_CODE_HINT}. Password Passw0rd!</p>
      <p>Patient account (refused): 0803 111 1111. Email not yet confirmed: unverified@example.com with the password.</p>
    </details>
  );
}

/** Errors every "send a code" call shares: wrong account type and too many tries get their own page. */
function sendFailed(err: unknown, channel: Channel, navigate: (to: string) => void): string | null {
  if (err instanceof ApiFailure && err.status === 403) {
    showNotice({ kind: 'forbidden', message: err.body?.message }, navigate);
    return null;
  }
  if (err instanceof ApiFailure && err.code === 'locked') {
    showNotice({ kind: 'locked', until: err.body?.until }, navigate);
    return null;
  }
  if (err instanceof ApiFailure && err.status === 503 && channel === 'phone') return 'Text messages are not going through right now. Continue with email instead.';
  return describeProblem(err).detail;
}

function showNotice(n: Notice, navigate: (to: string, o?: { replace?: boolean }) => void, replace = false) {
  setNotice(n);
  navigate('/sign-in/notice', { replace });
}

function useFinish() {
  const { establish } = useSession();
  const navigate = useNavigate();
  return (res: unknown, next: string, newAccount = false) => {
    const ok = SessionResponseSchema.safeParse(res);
    if (!ok.success) throw new Error('shape');
    establish(ok.data.token, ok.data.user);
    navigate(newAccount ? `/welcome?next=${encodeURIComponent(next)}` : next, { replace: true });
    endFlow();
  };
}

/* ---------- Phone field with flags ---------- */
function PhoneField({ dial, onDial, value, onChange, error }: { dial: Dial; onDial: (d: Dial) => void; value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <div className={`field${error ? ' field-error si-phone-err' : ''}`}>
      <label htmlFor="phone">Phone number</label>
      <div className="si-phone">
        <div className="cc">
          <select id="cc" aria-label="Country code" value={dial} onChange={(e) => onDial(e.target.value as Dial)}>
            {COUNTRIES.map((c) => <option key={c.dial} value={c.dial}>{c.label} {c.dial}</option>)}
          </select>
          <span className="cc-face" aria-hidden="true"><i className={`cc-fl cc-fl-${dial.slice(1)}`} /><b>{dial}</b><Icon name="chevronRight" size={14} /></span>
        </div>
        <input id="phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="0801 234 5678" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? 'phone-err' : undefined} />
      </div>
      {error ? <p id="phone-err" className="field-err" role="alert"><Icon name="alert" size={14} />{error}</p> : null}
    </div>
  );
}

// Signing out on purpose shows nothing: the sign-in screen says enough.
const REASONS: Partial<Record<SignOutReason, string>> = {
  expired: 'Your session ended. Please sign in again.',
  unauthorized: 'Your session ended. Please sign in again.',
  'other-tab': 'You signed out in another window.',
  'wrong-role': 'This app is for doctors. Sign in with your doctor account.',
};

/* ---------- Entry ---------- */
export function SignInPage() {
  const { state } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const finish = useFinish();
  const next = safeNext(params.get('next'));
  const reason = params.get('reason') as SignOutReason | null;
  const fromGoogle = params.get('auth') === 'google';
  const [dial, setDial] = useState<Dial>('+234');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'' | 'phone' | 'google'>('');
  const [banner, setBanner] = useState<Msg | null>(
    reason && REASONS[reason] ? { tone: reason === 'wrong-role' ? 'err' : 'info', text: REASONS[reason] }
      : fromGoogle ? (googleAvailable ? { tone: 'info', text: 'Tap Continue with Google to finish signing in.' } : { tone: 'info', text: 'Google sign-in is not available in the app yet. Use your phone number or email.' })
        : null,
  );

  const google = async (id?: GoogleIdentity) => {
    setBusy('google');
    setBanner(null);
    try {
      const who = id ?? await signInWithGoogle();
      const res = await api('POST /auth/google', { body: { idToken: who.idToken, email: who.email || undefined, fullname: who.fullname || undefined } });
      finish(res, next);
    } catch (err) {
      if (err instanceof GoogleCancelled) return;
      if (err instanceof ApiFailure && err.status === 403) return showNotice({ kind: 'forbidden', message: err.body?.message }, navigate);
      setBanner({ tone: 'err', text: err instanceof ApiFailure ? describeProblem(err).detail : 'Google sign-in did not finish. Try again, or use your phone number or email.' });
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    if (fromGoogle && googleAvailable) document.getElementById('google-btn')?.focus();
    // Back from Google after a full-page redirect (pop-ups blocked)
    if (googleAvailable && !isMock) void googleRedirectResult().then((id) => { if (id) void google(id); }).catch(() => setBanner({ tone: 'err', text: 'Google sign-in did not finish. Try again.' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state.status === 'signed-in') return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const v = validatePhone(dial, phone);
    if (!v.ok) return setError(v.err ?? 'Enter your phone number.');
    setBusy('phone');
    try {
      const res = await api('POST /auth/phone-otp/send', { body: { phoneNumber: v.dest!, purpose: 'auth' } });
      setFlow({ channel: 'phone', purpose: 'auth', dest: v.dest!, display: v.display!, resendAt: res.resendAt, resendsLeft: res.resendsLeft, next });
      navigate('/sign-in/code');
    } catch (err) {
      const msg = sendFailed(err, 'phone', navigate);
      if (msg) setError(msg);
    } finally {
      setBusy('');
    }
  };

  const q = next !== '/home' ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <AuthLayout kicker="REFBYRESQ FOR CLINICIANS" title="Welcome to RefByResQ." lede="Sign in or create your clinician account to manage diagnostic referrals." line="Your referrals, easier to follow." banner={banner}>
      <form className="si-form" onSubmit={submit} noValidate>
        <PhoneField dial={dial} onDial={setDial} value={phone} onChange={(v) => { setPhone(v); setError(''); }} error={error} />
        <Button type="submit" variant="primary" size="lg" full loading={busy === 'phone'} disabled={Boolean(busy)}>{busy === 'phone' ? 'Sending code…' : 'Continue'}</Button>
      </form>
      <div className="si-or"><span>or</span></div>
      <div className="si-stack">
        <Button size="lg" full disabled={Boolean(busy)} onClick={() => navigate(`/sign-in/email${q}`)}><MailIcon />Continue with email</Button>
        {googleAvailable ? <Button id="google-btn" size="lg" full loading={busy === 'google'} disabled={Boolean(busy)} onClick={() => void google()}><GoogleIcon />{busy === 'google' ? 'Connecting…' : 'Continue with Google'}</Button> : null}
      </div>
      <p className="si-small si-terms">By continuing you agree to the <a href={`${W}/terms`} target="_blank" rel="noopener noreferrer">Terms of Use</a> and <a href={`${W}/privacy`} target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</p>
      <div className="si-links"><Link to={`/sign-in/password${q}`}>Sign in with a password</Link></div>
      <MockTips />
    </AuthLayout>
  );
}

/* ---------- Email ---------- */
export function EmailPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [fix, setFix] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setFix('');
    const v = validateEmail(email);
    if (!v.ok) {
      setFix(v.fix ?? '');
      return setError(v.err ?? 'Enter a valid email.');
    }
    setBusy(true);
    try {
      const res = await api('POST /auth/email-otp/send', { body: { email: v.value!, purpose: 'auth' } });
      setFlow({ channel: 'email', purpose: 'auth', dest: v.value!, display: v.display!, resendAt: res.resendAt, resendsLeft: res.resendsLeft, next });
      navigate('/sign-in/code');
    } catch (err) {
      const msg = sendFailed(err, 'email', navigate);
      if (msg) setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout back={{ to: `/sign-in${next !== '/home' ? `?next=${encodeURIComponent(next)}` : ''}`, label: 'Back to sign in' }} title="Continue with email" lede="We will send a 6-digit code to your email address.">
      <form className="si-form" onSubmit={submit} noValidate>
        <TextField id="email" label="Email address" type="email" inputMode="email" placeholder="you@example.com" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); setError(''); setFix(''); }} error={error} autoFocus />
        {fix ? <p className="si-fix"><button type="button" className="si-link" onClick={() => { setEmail(fix); setFix(''); setError(''); }}>Use {fix}</button></p> : null}
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{busy ? 'Sending code…' : 'Send code'}</Button>
      </form>
      <MockTips />
    </AuthLayout>
  );
}

/* ---------- Code ---------- */
function changeTarget(f: Flow): string {
  if (f.purpose === 'reset') return '/sign-in/recover';
  if (f.purpose === 'verify') return '/sign-in/password';
  return f.channel === 'email' ? '/sign-in/email' : '/sign-in';
}

export function CodePage() {
  const flow = useFlow();
  const navigate = useNavigate();
  const finish = useFinish();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [banner, setBanner] = useState<Msg | null>(flow?.purpose === 'verify' ? { tone: 'info', text: 'We sent a 6-digit code to verify your email.' } : null);
  const submitted = useRef('');
  const now = useNow(Boolean(flow && flow.resendAt > Date.now()));

  if (!flow) return isLeaving() ? null : <Navigate to="/sign-in" replace />;
  const wait = flow.resendAt - now;
  const isEmail = flow.channel === 'email';
  const by = isEmail ? 'by email' : 'by SMS';

  const verify = async (value: string) => {
    if (busy || submitted.current === value) return;
    submitted.current = value;
    setBusy(true);
    setError('');
    try {
      const res = flow.purpose === 'verify'
        ? await api('POST /auth/verify-code', { body: { email: flow.dest, code: value } })
        : isEmail
          ? await api('POST /auth/email-otp/verify', { body: { email: flow.dest, code: value, purpose: flow.purpose as 'auth' | 'reset' } })
          : await api('POST /auth/phone-otp/verify', { body: { phoneNumber: flow.dest, code: value, purpose: flow.purpose as 'auth' | 'reset' } });
      if ('resetToken' in res && res.resetToken) {
        patchFlow({ resetToken: res.resetToken });
        navigate('/sign-in/new-password', { replace: true });
      } else if ('needsSetup' in res && res.needsSetup) {
        // A reset code for a number with no account starts a new account, as on the website.
        patchFlow({ setupToken: res.setupToken, purpose: 'auth' });
        navigate('/sign-in/setup', { replace: true });
      } else {
        finish(res, flow.next);
      }
    } catch (err) {
      submitted.current = '';
      setCode('');
      if (err instanceof ApiFailure && err.status === 403) return showNotice({ kind: 'forbidden', message: err.body?.message }, navigate, true);
      if (err instanceof ApiFailure && err.code === 'locked') return showNotice({ kind: 'locked', until: err.body?.until }, navigate, true);
      if (err instanceof ApiFailure && err.code === 'expired') setError('That code has expired. Send a new code.');
      else if (err instanceof ApiFailure && typeof err.body?.left === 'number') setError(`That code is not right. ${err.body.left} ${err.body.left === 1 ? 'try' : 'tries'} left.`);
      else if (err instanceof ApiFailure && err.status === 400) setError(err.body?.message || 'That code is not right. Check it and try again.');
      else setError(describeProblem(err).detail);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (resending || wait > 0) return;
    setResending(true);
    setError('');
    setBanner(null);
    try {
      const purpose = flow.purpose === 'reset' ? 'reset' : 'auth';
      // Email resends go through /auth/resend-code so the server counts them; a plain send would reset the count.
      const res = isEmail
        ? await api('POST /auth/resend-code', { body: { email: flow.dest, purpose } })
        : await api('POST /auth/phone-otp/send', { body: { phoneNumber: flow.dest, purpose, isResend: true } });
      patchFlow({ resendAt: res.resendAt || Date.now() + 30_000, resendsLeft: res.resendsLeft ?? Math.max(0, flow.resendsLeft - 1) });
      setCode('');
      submitted.current = '';
      setBanner({ tone: 'ok', text: 'A new code is on its way. Use the newest one.' });
      document.getElementById('code')?.focus();
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'locked') return showNotice({ kind: 'locked', until: err.body?.until }, navigate, true);
      if (err instanceof ApiFailure && err.code === 'resends') return showNotice({ kind: 'resends' }, navigate, true);
      if (err instanceof ApiFailure && err.code === 'cooldown' && err.body?.until) patchFlow({ resendAt: err.body.until });
      else setBanner({ tone: 'err', text: err instanceof ApiFailure ? (err.body?.message || 'Could not send a new code.') : 'Unable to resend code right now.' });
    } finally {
      setResending(false);
    }
  };

  const lede = flow.purpose === 'reset'
    ? <>If there is a ResQ clinician account for <strong>{flow.display}</strong>, we sent it a 6-digit code {by}. It is valid for 10 minutes.</>
    : <>We sent a 6-digit code to <strong>{flow.display}</strong> {by}. It is valid for 10 minutes.</>;
  const change = () => navigate(changeTarget(flow));

  return (
    <AuthLayout back={{ onClick: change, label: 'Back' }} title="Enter your code" lede={lede} banner={banner}>
      <form className="si-form" onSubmit={(e) => { e.preventDefault(); if (!code) setError('Enter the 6-digit code.'); else if (code.length < 6) setError('Enter all 6 digits.'); else void verify(code); }} noValidate>
        <TextField
          id="code"
          label="6-digit code"
          className="code-field"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          placeholder="••••••"
          value={code}
          error={error}
          hint={isMock ? `Preview code: ${MOCK_CODE_HINT}` : undefined}
          autoFocus
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(v);
            setError('');
            if (v.length === 6) void verify(v); // paste or autofill submits by itself
          }}
        />
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{busy ? 'Verifying…' : 'Verify'}</Button>
      </form>
      <div className="si-resend" aria-live="polite">
        {wait > 0 ? <p className="si-small si-timer">You can send a new code in {fmtClock(wait)}</p>
          : flow.resendsLeft > 0 ? <p><button type="button" className="si-link" onClick={() => void resend()} disabled={resending}>{resending ? 'Sending…' : 'Send a new code'}</button></p>
            : <p className="si-small">You have used all your resends. Use the last code we sent.</p>}
      </div>
      <details className="si-help">
        <summary>Didn’t get a code?</summary>
        <ul>
          <li>It can take a minute to arrive.</li>
          <li>{isEmail ? 'Check your inbox and your spam folder.' : 'Check your SMS messages.'}</li>
          <li>Check the details, or <button type="button" className="si-link" onClick={change}>{isEmail ? 'change email address' : 'change number'}</button>.</li>
          {flow.purpose === 'auth' ? <li><button type="button" className="si-link" onClick={() => navigate('/sign-in/password')}>Try another way to sign in</button></li> : null}
        </ul>
      </details>
    </AuthLayout>
  );
}

/* ---------- Notices ---------- */
export function NoticePage() {
  const notice = useNotice();
  const navigate = useNavigate();
  const until = notice?.until ?? 0;
  const now = useNow(until > Date.now());
  if (!notice) return isLeaving() ? null : <Navigate to="/sign-in" replace />;
  const left = until - now;
  const go = (to: string) => { setNotice(null); setFlow(null); navigate(to, { replace: true }); };
  const start = { label: 'Back to start', run: () => go('/sign-in'), disabled: false };

  let title = 'Something went wrong';
  let body = notice.message || 'Please go back and try again.';
  let primary = start;
  let secondary: { label: string; run: () => void } | null = null;
  if (notice.kind === 'locked') {
    title = 'Too many wrong codes';
    body = left > 0 ? `For your safety we paused code entry. You can try again in ${fmtClock(left)}.` : 'The pause is over. You can try again now.';
    primary = { label: left > 0 ? `Try again in ${fmtClock(left)}` : 'Try again', run: () => go('/sign-in'), disabled: left > 0 };
    secondary = { label: 'Sign in with a password', run: () => go('/sign-in/password') };
  } else if (notice.kind === 'pwlocked') {
    title = 'Password sign-in paused';
    body = `${left > 0 ? `Too many wrong passwords. Try again in ${fmtClock(left)}. ` : 'The pause is over. '}You can sign in with an email code instead.`;
    primary = { label: 'Sign in with email code', run: () => go('/sign-in/email'), disabled: false };
    secondary = { label: 'Reset my password', run: () => go('/sign-in/recover') };
  } else if (notice.kind === 'resends') {
    title = 'No more codes for now';
    body = 'You have used all your resends for this session. Use the last code we sent, or sign in with a password.';
    secondary = { label: 'Sign in with a password', run: () => go('/sign-in/password') };
  } else if (notice.kind === 'regexpired') {
    title = 'Your verification timed out';
    body = 'For your security we ask you to verify again. It only takes a moment.';
    primary = { label: 'Start again', run: () => go('/sign-in'), disabled: false };
  } else if (notice.kind === 'forbidden') {
    title = 'Clinician portal only';
    body = notice.message || 'This sign-in page is exclusively for Clinicians.';
  }

  return (
    <AuthLayout back={{ onClick: () => go('/sign-in'), label: 'Back to sign in' }} title={title} lede={<span className="si-timer">{body}</span>}>
      <div className="si-stack">
        <Button variant="primary" size="lg" full disabled={primary.disabled} onClick={primary.run}>{primary.label}</Button>
        {secondary ? <Button size="lg" full onClick={secondary.run}>{secondary.label}</Button> : null}
      </div>
      <p className="si-need">Need help? <a href={`${W}/help-centre`} target="_blank" rel="noopener noreferrer">Visit the Help Centre</a></p>
    </AuthLayout>
  );
}
/** Old address for the lock screen. */
export const LockedPage = NoticePage;

/* ---------- Password ---------- */
function readIdent(raw: string): { ok: true; value: string; display: string; isEmail: boolean } | { ok: false; err: string } {
  const s = raw.trim();
  if (!s) return { ok: false, err: 'Enter your phone number or email.' };
  if (s.includes('@')) {
    const v = validateEmail(s);
    return v.ok ? { ok: true, value: v.value!, display: v.display!, isEmail: true } : { ok: false, err: v.err ?? 'Enter a valid email address.' };
  }
  const p = validatePhone(inferDial(s), s);
  return p.ok ? { ok: true, value: p.dest!, display: p.display!, isEmail: false } : { ok: false, err: p.err ?? 'Enter a valid phone number.' };
}

export function PasswordPage() {
  const { state } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const finish = useFinish();
  const next = safeNext(params.get('next'));
  const [ident, setIdent] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [errs, setErrs] = useState<{ ident?: string; pw?: string }>({});
  const [banner, setBanner] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);
  if (state.status === 'signed-in') return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBanner(null);
    const id = readIdent(ident);
    const err: { ident?: string; pw?: string } = {};
    if (!id.ok) err.ident = id.err;
    if (!password) err.pw = 'Enter your password.';
    setErrs(err);
    if (!id.ok || err.pw) return;
    setBusy(true);
    try {
      const res = await api('POST /auth/login', { body: id.isEmail ? { email: id.value, identifier: id.value, password } : { identifier: id.value, password } });
      if (res.requiresVerification) {
        if (!id.isEmail) { setErrs({ pw: 'Sign in with a code to confirm your account first.' }); return; }
        setFlow({ channel: 'email', purpose: 'verify', dest: id.value, display: id.display, resendAt: Date.now() + 30_000, resendsLeft: 3, next });
        navigate('/sign-in/code');
        return;
      }
      finish(res, next);
    } catch (e2) {
      setPassword('');
      if (e2 instanceof ApiFailure && e2.status === 403) return showNotice({ kind: 'forbidden', message: e2.body?.message }, navigate);
      if (e2 instanceof ApiFailure && e2.code === 'pwlocked') return showNotice({ kind: 'pwlocked', until: e2.body?.until ?? Date.now() + 900_000 }, navigate);
      if (e2 instanceof ApiFailure && (e2.status === 401 || e2.status === 400)) {
        const left = e2.body?.left;
        if (typeof left === 'number' && left <= 2) setBanner({ tone: 'err', text: `You have ${left} ${left === 1 ? 'try' : 'tries'} left before we pause password sign-in.` });
        setErrs({ pw: e2.body?.message || 'That phone number, email or password is not right.' });
      } else setErrs({ pw: describeProblem(e2).detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout back={{ to: '/sign-in', label: 'Back to sign in' }} title="Sign in with a password" lede="Use the phone number or email on your account." banner={banner}>
      <form className="si-form" onSubmit={submit} noValidate>
        <TextField id="ident" label="Phone number or email" placeholder="0801 234 5678 or you@example.com" autoComplete="username" autoCapitalize="none" spellCheck={false} value={ident} onChange={(e) => { setIdent(e.target.value); setErrs((p) => ({ ...p, ident: '' })); }} error={errs.ident} autoFocus />
        <div className="si-pw">
          <TextField id="pw" label="Password" type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setErrs((p) => ({ ...p, pw: '' })); }} error={errs.pw} />
          <button type="button" className="si-eye" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? 'Hide password' : 'Show password'}>{show ? 'Hide' : 'Show'}</button>
        </div>
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <div className="si-links"><Link to="/sign-in/recover">Forgot your password?</Link></div>
      <MockTips />
    </AuthLayout>
  );
}

/* ---------- Forgot ---------- */
export function RecoverPage() {
  const navigate = useNavigate();
  const [ident, setIdent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const id = readIdent(ident);
    if (!id.ok) return setError(id.err);
    const channel: Channel = id.isEmail ? 'email' : 'phone';
    setBusy(true);
    try {
      const res = id.isEmail
        ? await api('POST /auth/email-otp/send', { body: { email: id.value, purpose: 'reset' } })
        : await api('POST /auth/phone-otp/send', { body: { phoneNumber: id.value, purpose: 'reset' } });
      setFlow({ channel, purpose: 'reset', dest: id.value, display: id.display, resendAt: res.resendAt, resendsLeft: res.resendsLeft, next: '/home' });
      navigate('/sign-in/code');
    } catch (err) {
      const msg = sendFailed(err, channel, navigate);
      if (msg) setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout back={{ to: '/sign-in/password', label: 'Back to sign in' }} title="Reset your password" lede="Enter the phone number or email on your account. We will send you a code.">
      <form className="si-form" onSubmit={submit} noValidate>
        <TextField id="ident" label="Phone number or email" placeholder="0801 234 5678 or you@example.com" autoComplete="username" autoCapitalize="none" spellCheck={false} value={ident} onChange={(e) => { setIdent(e.target.value); setError(''); }} error={error} autoFocus />
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{busy ? 'Sending code…' : 'Send code'}</Button>
      </form>
    </AuthLayout>
  );
}

/* ---------- New password ---------- */
export function NewPasswordPage() {
  const flow = useFlow();
  const navigate = useNavigate();
  const finish = useFinish();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [errs, setErrs] = useState<{ pw?: string; pw2?: string }>({});
  const [busy, setBusy] = useState(false);
  if (!flow?.resetToken) return isLeaving() ? null : <Navigate to="/sign-in/recover" replace />;

  const rule = pw ? passwordRule(pw, flow.channel === 'email' ? flow.dest : undefined) : '';
  const longEnough = pw.length >= 8;
  const match = Boolean(pw) && pw === pw2;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: { pw?: string; pw2?: string } = {};
    const r = passwordRule(pw, flow.channel === 'email' ? flow.dest : undefined);
    if (r) err.pw = r;
    if (!pw2) err.pw2 = 'Enter the password again.';
    else if (pw !== pw2) err.pw2 = 'The two passwords do not match.';
    setErrs(err);
    if (err.pw || err.pw2) return;
    setBusy(true);
    try {
      const res = await apiChecked('POST /auth/reset-password', SessionResponseSchema, { body: { resetToken: flow.resetToken!, newPassword: pw } });
      finish(res, '/home');
    } catch (e2) {
      if (e2 instanceof ApiFailure && e2.status === 401) return showNotice({ kind: 'regexpired' }, navigate, true);
      setErrs({ pw: e2 instanceof ApiFailure ? (e2.body?.message || 'Could not save new password.') : describeProblem(e2).detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout back={{ to: '/sign-in/recover', label: 'Back to password reset' }} title="Choose a new password" lede="You will be signed in as soon as you save it.">
      <form className="si-form" onSubmit={submit} noValidate>
        <div className="si-pw">
          <TextField id="pw" label="New password" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw} onChange={(e) => { setPw(e.target.value); setErrs({}); }} error={errs.pw} autoFocus />
          <button type="button" className="si-eye" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? 'Hide passwords' : 'Show passwords'}>{show ? 'Hide' : 'Show'}</button>
        </div>
        <TextField id="pw2" label="Confirm new password" type={show ? 'text' : 'password'} autoComplete="new-password" value={pw2} onChange={(e) => { setPw2(e.target.value); setErrs((p) => ({ ...p, pw2: '' })); }} error={errs.pw2} />
        <ul className="si-pwlist" aria-live="polite">
          <li className={longEnough ? 'ok' : ''}>At least 8 characters</li>
          <li className={match ? 'ok' : ''}>Both passwords match</li>
          {rule && longEnough ? <li className="no">{rule}</li> : null}
        </ul>
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{busy ? 'Saving…' : 'Save password and sign in'}</Button>
      </form>
    </AuthLayout>
  );
}

/* ---------- Account setup (new doctor) ---------- */
const LockSvg = () => <svg className="si-lock" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;

export function SetupPage() {
  const flow = useFlow();
  const navigate = useNavigate();
  const finish = useFinish();
  const [f, setF] = useState({ fn: '', ln: '', semail: '', sphone: '', lic: '', body: '' });
  const [agree, setAgree] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [fix, setFix] = useState('');
  const [banner, setBanner] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);
  if (!flow?.setupToken) return isLeaving() ? null : <Navigate to="/sign-in" replace />;
  const viaPhone = flow.channel === 'phone';
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((p) => ({ ...p, [k]: e.target.value }));
    setErrs((p) => ({ ...p, [k]: '' }));
    if (k === 'semail') setFix('');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const err: Record<string, string> = {};
    const fn = validateName(f.fn, 'your first name');
    const ln = validateName(f.ln, 'your last name');
    if (!fn.ok) err.fn = fn.err!;
    if (!ln.ok) err.ln = ln.err!;
    let email = viaPhone ? '' : flow.dest;
    if (viaPhone) {
      const em = validateEmail(f.semail);
      if (!f.semail.trim()) err.semail = 'Enter your email address.';
      else if (!em.ok) { err.semail = em.err!; setFix(em.fix ?? ''); } else email = em.value!;
    }
    let phoneNumber = viaPhone ? flow.dest : '';
    if (!viaPhone && f.sphone.trim()) {
      const pr = validatePhone(inferDial(f.sphone), f.sphone);
      if (!pr.ok) err.sphone = pr.err!;
      else phoneNumber = pr.dest!;
    }
    const lic = validateLicencePair(f.lic, f.body);
    if (lic.err?.lic) err.lic = lic.err.lic;
    if (lic.err?.body) err.body = lic.err.body;
    if (!agree) err.agree = 'Tick the box to agree before you continue.';
    setErrs(err);
    if (Object.keys(err).length) {
      setBanner({ tone: 'err', text: 'Fix the highlighted fields to continue.' });
      setTimeout(() => document.querySelector<HTMLElement>('.si [aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setBanner(null);
    setBusy(true);
    try {
      const res = await apiChecked('POST /auth/complete-setup', SessionResponseSchema, {
        body: {
          setupToken: getFlow()!.setupToken!,
          firstName: fn.value!,
          lastName: ln.value!,
          email: email || undefined,
          phoneNumber: phoneNumber || undefined,
          licenseNumber: lic.lic || undefined,
          issuingBody: lic.body || undefined,
        },
      });
      finish(res, flow.next, true);
    } catch (e2) {
      if (e2 instanceof ApiFailure && (e2.status === 401 || e2.code === 'regexpired')) return showNotice({ kind: 'regexpired' }, navigate, true);
      if (e2 instanceof ApiFailure && e2.code === 'emailTaken') return setErrs({ semail: e2.body?.message || 'That email address is already on another account.' });
      if (e2 instanceof ApiFailure && e2.code === 'phoneTaken') {
        if (viaPhone) return setBanner({ tone: 'err', text: e2.body?.message || 'That phone number is already on another account.' });
        return setErrs({ sphone: e2.body?.message || 'That phone number is already on another account.' });
      }
      if (e2 instanceof ApiFailure && e2.status === 403) return showNotice({ kind: 'forbidden', message: e2.body?.message }, navigate, true);
      setBanner({ tone: 'err', text: e2 instanceof ApiFailure ? (e2.body?.message || 'Could not finish creating your account.') : describeProblem(e2).detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout back={{ onClick: () => { setFlow(null); navigate('/sign-in', { replace: true }); }, label: 'Back to sign in' }} title="Set up your doctor account" lede="Tell us who you are to start sending referrals. You can add your licence now or later." banner={banner}>
      <form className="si-form" onSubmit={submit} noValidate>
        <div className="two-col">
          <TextField id="fn" label="First name" autoComplete="given-name" value={f.fn} onChange={set('fn')} error={errs.fn} autoFocus />
          <TextField id="ln" label="Last name" autoComplete="family-name" value={f.ln} onChange={set('ln')} error={errs.ln} />
        </div>
        {viaPhone ? (
          <>
            <div className="si-locked"><TextField id="lp" label="Phone number" value={flow.display} readOnly aria-readonly="true" hint="Verified." /><LockSvg /></div>
            <TextField id="semail" label="Email address" type="email" inputMode="email" placeholder="you@example.com" autoComplete="email" autoCapitalize="none" spellCheck={false} value={f.semail} onChange={set('semail')} error={errs.semail} />
            {fix ? <p className="si-fix"><button type="button" className="si-link" onClick={() => { setF((p) => ({ ...p, semail: fix })); setFix(''); setErrs((p) => ({ ...p, semail: '' })); }}>Use {fix}</button></p> : null}
          </>
        ) : (
          <>
            <TextField id="sphone" label="Phone number" optional type="tel" inputMode="tel" placeholder="0801 234 5678" autoComplete="tel" value={f.sphone} onChange={set('sphone')} error={errs.sphone} hint="We will not verify this now." />
            <div className="si-locked"><TextField id="le" label="Email address" value={flow.display} readOnly aria-readonly="true" hint="Verified." /><LockSvg /></div>
          </>
        )}
        <div className="two-col">
          <TextField id="lic" label="Licence number" optional autoComplete="off" autoCapitalize="characters" value={f.lic} onChange={set('lic')} error={errs.lic} />
          <TextField id="body" label="Issuing body" optional placeholder="e.g. MDCN" autoComplete="off" value={f.body} onChange={set('body')} error={errs.body} />
        </div>
        <p className="field-hint">Optional. You will need it confirmed by ResQ before you can complete a referral.</p>
        <div className="field">
          <label className={`check${errs.agree ? ' check-error' : ''}`}>
            <input type="checkbox" checked={agree} onChange={(e) => { setAgree(e.target.checked); setErrs((p) => ({ ...p, agree: '' })); }} aria-invalid={errs.agree ? true : undefined} aria-describedby={errs.agree ? 'agree-err' : undefined} />
            <span>I agree to the <a href={`${W}/terms`} target="_blank" rel="noopener noreferrer">Terms of Use</a> and <a href={`${W}/privacy`} target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</span>
          </label>
          {errs.agree ? <p id="agree-err" className="field-err" role="alert"><Icon name="alert" size={14} />{errs.agree}</p> : null}
        </div>
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{busy ? 'Creating account…' : 'Create account'}</Button>
      </form>
    </AuthLayout>
  );
}
