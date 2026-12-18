// Settings and account: phone, email, password, devices, privacy (download, delete).
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DeviceSession } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { describeProblem, safeServerMessage } from '../api/errors';
import { fmtClock, passwordRule, validateEmail, validatePhone, type Dial } from '../auth/validation';
import { useResource, setData } from '../data/store';
import { env } from '../lib/env';
import { features } from '../lib/features';
import { formatPhone, formatRelative } from '../lib/format';
import { useSession } from '../session/session';
import { useTheme, type ThemePref } from '../theme/theme';
import { usePwa } from '../pwa/pwa';
import { InstallCard } from '../pwa/InstallCard';
import type { ParsedClinician } from '../api/schemas';
import { Avatar, Banner, Button, List, ListRow, PageHeader, Segmented, Sheet, Skeleton, TextField, useToast } from '../ui/components';
import { FormActions, PasswordField, PasswordRules, PhoneField } from '../ui/forms';
import { Icon } from '../ui/Icon';
import '../ui/choose.css';

const errText = (e: unknown) => (e instanceof ApiFailure && e.body?.message ? safeServerMessage(e.body.message) : describeProblem(e).detail);
const Unavailable = () => <Banner tone="neutral" icon="info">This arrives when the ResQ server is updated.</Banner>;

/* =========================== Settings hub =========================== */
export function SettingsPage({ previewControls }: { previewControls?: React.ReactNode }) {
  const { user, signOut } = useSession();
  const { pref, setPref } = useTheme();
  const { installMode } = usePwa();
  return (
    <>
      <PageHeader title="Settings" />
      <section className="settings-group" aria-labelledby="s-account">
        <h2 id="s-account" className="section-title">Account</h2>
        <List label="Account">
          <ListRow to="/profile" leading={<Avatar icon="user" size={38} />} title="Profile" subtitle="Name, practice, licence, signature" />
          <ListRow to={features.accountApi ? '/settings/phone' : undefined} leading={<Avatar icon="phone" size={38} />} title="Phone" subtitle={user?.phoneNumber ? formatPhone(user.phoneNumber) : 'Not added'} />
          <ListRow to={features.accountApi ? '/settings/email' : undefined} leading={<Avatar icon="help" size={38} />} title="Email" subtitle={user?.email || 'Not added'} />
          <ListRow to="/settings/password" leading={<Avatar icon="lock" size={38} />} title="Password" subtitle={features.accountApi ? 'Set, change or reset' : 'Reset with a code'} />
        </List>
      </section>
      <section className="settings-group" aria-labelledby="s-sec">
        <h2 id="s-sec" className="section-title">Security</h2>
        <List label="Security">
          {features.accountApi ? <ListRow to="/settings/devices" leading={<Avatar icon="monitor" size={38} />} title="Devices" subtitle="Where you are signed in" /> : null}
          <ListRow leading={<Avatar icon="shield" size={38} />} title="Auto-lock" subtitle={env.idleLockMinutes > 0 ? `Hides patient details after ${env.idleLockMinutes} min idle` : 'Off'} />
        </List>
      </section>
      <section className="settings-group" aria-labelledby="s-notif">
        <h2 id="s-notif" className="section-title">Notifications</h2>
        <List label="Notifications"><ListRow to="/settings/notifications" leading={<Avatar icon="bell" size={38} />} title="Notification settings" subtitle="Push, text and email for each event" /></List>
      </section>
      <section className="settings-group" aria-labelledby="s-look">
        <h2 id="s-look" className="section-title">Appearance</h2>
        <div className="card" style={{ padding: 16 }}>
          <Segmented<ThemePref> label="Theme" full value={pref} onChange={setPref} options={[
            { value: 'system', label: 'System', icon: 'monitor' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' },
          ]} />
        </div>
      </section>
      <section className="settings-group" aria-labelledby="s-priv">
        <h2 id="s-priv" className="section-title">Privacy</h2>
        <List label="Privacy">
          <ListRow leading={<Avatar icon="lock" size={38} />} title="Signing out clears this device" subtitle="Drafts and saved details are wiped" />
        </List>
      </section>
      {installMode !== 'installed' && installMode !== 'unsupported' ? (
        <section className="settings-group" aria-labelledby="s-app"><h2 id="s-app" className="section-title">App</h2><InstallCard force /></section>
      ) : null}
      {previewControls}
      <Button variant="danger" full icon="logout" onClick={() => signOut('manual')}>Sign out</Button>
      <p className="phase-note about-line">
        RefByResQ {env.version} · <a href={`${env.websiteUrl}/terms`} target="_blank" rel="noopener noreferrer">Terms</a> · <a href={`${env.websiteUrl}/privacy`} target="_blank" rel="noopener noreferrer">Privacy</a>
      </p>
    </>
  );
}

/* =========================== Devices =========================== */
export function DevicesPage() {
  const toast = useToast();
  const res = useResource(features.accountApi ? 'sessions' : null, async (signal) => (await api('GET /auth/sessions', { signal })).sessions);
  const [confirm, setConfirm] = useState<DeviceSession | 'all' | null>(null);
  const [busy, setBusy] = useState(false);
  const list = res.data ?? [];
  const others = list.filter((s) => !s.current);
  const go = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === 'all') {
        const r = await api('POST /auth/logout-others', { body: {} });
        setData('sessions', list.filter((s) => s.current));
        toast({ tone: 'done', title: `Signed out of ${r.revoked} ${r.revoked === 1 ? 'device' : 'devices'}` });
      } else {
        await api('DELETE /auth/sessions/:id', { params: { id: confirm.id } });
        setData('sessions', list.filter((s) => s.id !== confirm.id));
        toast({ tone: 'done', title: `Signed out of ${confirm.device}` });
      }
      setConfirm(null);
    } catch (e) { toast({ tone: 'danger', title: 'Not signed out', body: errText(e) }); }
    finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Devices" back={{ to: '/settings', label: 'Settings' }} />
      {!features.accountApi ? <Unavailable /> : res.loading ? <Skeleton h={180} r={20} /> : (
        <>
          <List label="Signed-in devices">
            {list.map((s) => (
              <ListRow key={s.id} leading={<Avatar icon={/android|iphone|ipad|ios/i.test(s.device) ? 'phone' : 'monitor'} size={38} tone={s.current ? 'done' : 'neutral'} />}
                title={s.current ? `${s.device} (this one)` : s.device}
                subtitle={[s.current ? 'Active now' : `Last used ${formatRelative(s.lastSeenAt)}`, s.approxLocation].filter(Boolean).join(' · ')}
                aside={!s.current ? <Button size="sm" variant="quiet" className="danger-text" onClick={() => setConfirm(s)}>Sign out</Button> : undefined} />
            ))}
          </List>
          {others.length ? <Button full variant="danger" icon="logout" onClick={() => setConfirm('all')}>Sign out of all other devices</Button> : <p className="muted">Only this device is signed in.</p>}
          <p className="muted small">Lost a phone or used a shared computer? Sign it out here. Anyone using it will need a code to get back in.</p>
        </>
      )}
      <Sheet open={Boolean(confirm)} onClose={() => setConfirm(null)} title={confirm === 'all' ? 'Sign out of all other devices?' : 'Sign out of this device?'}
        footer={<><Button onClick={() => setConfirm(null)}>Keep</Button><Button variant="danger" loading={busy} onClick={() => void go()}>Sign out</Button></>}>
        <p className="muted">{confirm === 'all' ? `${others.length} ${others.length === 1 ? 'device' : 'devices'} will be signed out at once.` : confirm ? `${confirm.device} will be signed out at once.` : ''}</p>
      </Sheet>
    </>
  );
}

/* =========================== Change phone or email =========================== */
export function ContactChangePage({ channel }: { channel: 'phone' | 'email' }) {
  const { user, updateUser } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [dial, setDial] = useState<Dial>('+234');
  const [value, setValue] = useState('');
  const [dest, setDest] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (resendAt <= now) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [resendAt, now]);
  const label = channel === 'phone' ? 'phone number' : 'email';

  const send = async (e?: FormEvent, isResend = false) => {
    e?.preventDefault();
    const check = channel === 'phone' ? validatePhone(dial, value) : validateEmail(value);
    if (check.err) return setErr(check.err.replace('your phone number', 'the new phone number'));
    const target = channel === 'phone' ? (check as { dest?: string }).dest! : (check as { value?: string }).value!;
    setBusy(true); setErr('');
    try {
      const r = await api('POST /auth/contact/send', { body: { channel, value: target, isResend } });
      setDest(target); setCode('');
      setResendAt(Date.now() + (r.cooldownMs ?? 30_000)); setNow(Date.now());
    } catch (e2) {
      const until = (e2 instanceof ApiFailure ? (e2.body as { until?: number } | null)?.until : undefined);
      if (until) { setDest(target); setResendAt(until); }
      setErr(errText(e2));
    } finally { setBusy(false); }
  };
  const verify = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6-digit code.');
    setBusy(true); setErr('');
    try {
      const r = await api('POST /auth/contact/verify', { body: { channel, value: dest, code } });
      updateUser(r.user as unknown as ParsedClinician);
      toast({ tone: 'done', title: channel === 'phone' ? 'Phone number changed' : 'Email changed' });
      navigate('/settings');
    } catch (e2) {
      const l = e2 instanceof ApiFailure ? (e2.body as { left?: number } | null)?.left : undefined;
      if (e2 instanceof ApiFailure && e2.status === 429) { setDest(''); }
      setErr(errText(e2) + (typeof l === 'number' ? ` ${l} ${l === 1 ? 'try' : 'tries'} left.` : ''));
    } finally { setBusy(false); }
  };

  const current = channel === 'phone' ? (user?.phoneNumber ? formatPhone(user.phoneNumber) : 'Not added') : user?.email || 'Not added';
  return (
    <>
      <PageHeader title={channel === 'phone' ? 'Phone number' : 'Email'} back={{ to: '/settings', label: 'Settings' }} />
      <div className="narrow">
        <div className="card status-line"><Icon name={channel === 'phone' ? 'bell' : 'help'} size={20} /><span>Current</span><b className="break">{current}</b></div>
        {!features.accountApi ? <Unavailable /> : !dest ? (
          <form className="stack-form" onSubmit={(e) => void send(e)} noValidate>
            {channel === 'phone'
              ? <PhoneField id="new-phone" label="New phone number" dial={dial} onDial={setDial} value={value} onChange={(v) => { setValue(v); setErr(''); }} error={err} autoComplete="tel-national" />
              : <TextField label="New email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={value} onChange={(e) => { setValue(e.target.value); setErr(''); }} error={err} />}
            <FormActions note={`We send a code to the new ${label} to check it is yours. Your sign-in stays the same until you confirm.`}>
              <Button variant="secondary" onClick={() => navigate('/settings')}>Cancel</Button>
              <Button type="submit" variant="primary" loading={busy}>Send code</Button>
            </FormActions>
          </form>
        ) : (
          <form className="stack-form" onSubmit={(e) => void verify(e)} noValidate>
            <p>Enter the code we sent to <b className="break">{channel === 'phone' ? formatPhone(dest) : dest}</b>.</p>
            <TextField label="6-digit code" className="code-field" placeholder="••••••" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr(''); }} error={err} />
            <div className="row-between">
              <button type="button" className="link-btn" onClick={() => { setDest(''); setErr(''); }}>Change {label}</button>
              {resendAt > now ? <span className="muted small tnum">New code in {fmtClock(resendAt - now)}</span> : <button type="button" className="link-btn" onClick={() => { setValue(value); void send(undefined, true); }}>Send a new code</button>}
            </div>
            <FormActions><Button type="submit" variant="primary" loading={busy}>Confirm</Button></FormActions>
          </form>
        )}
      </div>
    </>
  );
}

/* =========================== Password =========================== */
// No password yet (accounts made with a code): set one, nothing else asked.
// A password already: change it with the current one, or reset it with a code to the doctor's own phone or email.
export function PasswordSettingsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useSession();
  const status = useResource(features.accountApi ? 'password-status' : null, async (signal) => (await api('GET /auth/password', { signal })).hasPassword, 0);
  const [mode, setMode] = useState<'change' | 'reset'>('change');
  const has = status.data === true;
  const done = (title: string) => { if (features.accountApi) setData('password-status', true); toast({ tone: 'done', title }); navigate('/settings'); };
  const title = !features.accountApi ? 'Reset password' : status.data === false ? 'Set a password' : mode === 'reset' ? 'Reset password' : 'Change password';
  return (
    <>
      <PageHeader title={title} back={mode === 'reset' && features.accountApi ? undefined : { to: '/settings', label: 'Settings' }} />
      <div className="narrow">
        {!features.accountApi ? <ResetPassword email={user?.email} phone={user?.phoneNumber} onCancel={() => navigate('/settings')} onDone={() => done('Password reset')} />
          : status.loading && status.data === undefined ? <Skeleton h={260} r={20} />
          : status.error && status.data === undefined ? <Banner tone="danger" icon="alert" action={<Button size="sm" onClick={status.reload}>Try again</Button>}>{errText(status.error)}</Banner>
          : mode === 'reset' ? <ResetPassword email={user?.email} phone={user?.phoneNumber} onCancel={() => setMode('change')} onDone={() => done('Password reset')} />
          : <ChangePassword has={has} email={user?.email} onForgot={() => setMode('reset')} onDone={() => done(has ? 'Password changed' : 'Password set')} onCancel={() => navigate('/settings')} />}
      </div>
    </>
  );
}

function NewPasswordFields({ next, setNext, again, setAgain, err, email, label = 'New password' }: {
  next: string; setNext: (v: string) => void; again: string; setAgain: (v: string) => void; err: Record<string, string>; email?: string; label?: string;
}) {
  return (
    <>
      <PasswordField label={label} autoComplete="new-password" value={next} onChange={setNext} error={err.next} />
      <PasswordField label="Confirm password" autoComplete="new-password" value={again} onChange={setAgain} error={err.again} />
      <PasswordRules pw={next} pw2={again} rule={next ? passwordRule(next, email) : ''} />
    </>
  );
}

function checkNew(next: string, again: string, email?: string): Record<string, string> {
  const rule = passwordRule(next, email);
  if (rule) return { next: rule };
  if (next !== again) return { again: 'The two passwords do not match.' };
  return {};
}

function ChangePassword({ has, email, onForgot, onDone, onCancel }: { has: boolean; email?: string; onForgot: () => void; onDone: () => void; onCancel: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = checkNew(next, again, email);
    if (has && !cur) errs.cur = 'Enter your current password.';
    else if (has && next && next === cur) errs.next = 'Choose a password different from the current one.';
    setErr(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await api('POST /auth/password', { body: { ...(has ? { current: cur } : {}), next } });
      onDone();
    } catch (e2) {
      setErr(e2 instanceof ApiFailure && e2.status === 403 ? { cur: errText(e2) } : { form: errText(e2) });
    } finally { setBusy(false); }
  };
  return (
    <form className="stack-form" onSubmit={(e) => void submit(e)} noValidate>
      {err.form ? <Banner tone="danger" icon="alert">{err.form}</Banner> : null}
      {has ? null : <p className="muted">You sign in with a code today. Add a password if you would like to sign in with it too.</p>}
      {has ? (
        <div className="pw-current">
          <PasswordField label="Current password" autoComplete="current-password" value={cur} onChange={setCur} error={err.cur} />
          <button type="button" className="link-btn" onClick={onForgot}>Forgot your current password?</button>
        </div>
      ) : null}
      <NewPasswordFields next={next} setNext={setNext} again={again} setAgain={setAgain} err={err} email={email} label={has ? 'New password' : 'Password'} />
      <FormActions note="You can always sign in with a code instead.">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={busy}>{has ? 'Change password' : 'Set password'}</Button>
      </FormActions>
    </form>
  );
}

function ResetPassword({ email, phone, onCancel, onDone }: { email?: string; phone?: string; onCancel: () => void; onDone: () => void }) {
  const { establish } = useSession();
  const [stage, setStage] = useState<'send' | 'code' | 'new'>('send');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (resendAt <= now) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [resendAt, now]);
  // Signed in, so no choice: the code goes to the phone number and the email on the account (Mo, Dec 16).
  // Today's server has one endpoint for each, so both are asked for and either code works.
  const where = [phone ? formatPhone(phone) : '', email ?? ''].filter(Boolean);

  const send = async (isResend = false) => {
    setBusy(true); setErr({});
    const calls = [
      phone ? api('POST /auth/phone-otp/send', { body: { phoneNumber: phone, purpose: 'reset', ...(isResend ? { isResend } : {}) } }) : null,
      email ? api('POST /auth/email-otp/send', { body: { email, purpose: 'reset' } }) : null,
    ].filter((x): x is NonNullable<typeof x> => x !== null);
    const results = await Promise.allSettled(calls);
    const okOnes = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.resendAt] : []));
    if (okOnes.length) { setResendAt(Math.max(...okOnes)); setNow(Date.now()); setCode(''); setStage('code'); }
    else setErr({ form: errText((results[0] as PromiseRejectedResult | undefined)?.reason) });
    setBusy(false);
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setErr({ code: 'Enter the 6-digit code.' });
    setBusy(true); setErr({});
    let lastErr: unknown = null;
    for (const tryIt of [
      phone ? () => api('POST /auth/phone-otp/verify', { body: { phoneNumber: phone, code, purpose: 'reset' } }) : null,
      email ? () => api('POST /auth/email-otp/verify', { body: { email, code, purpose: 'reset' } }) : null,
    ]) {
      if (!tryIt) continue;
      try {
        const r = await tryIt();
        if ('resetToken' in r && r.resetToken) { setToken(r.resetToken); setStage('new'); setBusy(false); return; }
      } catch (e2) { lastErr = e2; }
    }
    setErr({ code: lastErr ? errText(lastErr) : 'This code could not be used to reset your password. Ask for a new one.' });
    setBusy(false);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const errs = checkNew(next, again, email);
    setErr(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const r = await api('POST /auth/reset-password', { body: { resetToken: token, newPassword: next } });
      // The reset signs in afresh; keep this device signed in with the new session.
      if (r.token && r.user) establish(r.token, r.user as unknown as ParsedClinician);
      onDone();
    } catch (e2) { setErr({ form: errText(e2) }); }
    finally { setBusy(false); }
  };

  if (stage === 'send') return (
    <div className="stack-form">
      {err.form ? <Banner tone="danger" icon="alert">{err.form}</Banner> : null}
      <p>We&rsquo;ll send a 6-digit code to your phone number and email{where.length ? <>: <b className="break">{where.join(' and ')}</b></> : null}.</p>
      <FormActions>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!where.length} onClick={() => void send()}>Send code</Button>
      </FormActions>
    </div>
  );
  if (stage === 'code') return (
    <form className="stack-form" onSubmit={(e) => void verify(e)} noValidate>
      <p>Enter the code from your text message or email.</p>
      <TextField label="6-digit code" className="code-field" placeholder="••••••" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr({}); }} error={err.code ?? err.form} />
      <div className="row-between">
        <span />
        {resendAt > now ? <span className="muted small tnum">New code in {fmtClock(resendAt - now)}</span> : <button type="button" className="link-btn" onClick={() => void send(true)}>Send a new code</button>}
      </div>
      <FormActions>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={busy}>Continue</Button>
      </FormActions>
    </form>
  );
  return (
    <form className="stack-form" onSubmit={(e) => void save(e)} noValidate>
      {err.form ? <Banner tone="danger" icon="alert">{err.form}</Banner> : null}
      <NewPasswordFields next={next} setNext={setNext} again={again} setAgain={setAgain} err={err} email={email} />
      <FormActions>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={busy}>Save new password</Button>
      </FormActions>
    </form>
  );
}


