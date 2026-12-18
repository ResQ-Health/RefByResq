import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, apiChecked, ApiFailure } from '../api/client';
import { MeResponseSchema } from '../api/schemas';
import { describeProblem } from '../api/errors';
import { useSession } from '../session/session';
import { Avatar, Banner, Button, ButtonLink, Chip, List, ListRow, Loader, PageHeader, Sheet, TextField, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { InstallNudge } from '../pwa/InstallCard';
import { FormActions, FormSection } from '../ui/forms';
import { features } from '../lib/features';
import { PHOTO_PROBLEM, preparePhoto, safePhotoUrl } from '../lib/photo';
import { formatPhone } from '../lib/format';
import { cleanLicence, cleanPractice, cleanSpecialty, missingProfile, SPECIALTIES, welcomeSkipped } from '../domain/profile';
export { welcomeSkipped };
import { validateLicence, validateName } from '../auth/validation';
import { LICENCE_LABEL } from './credentials';
import type { LicenceStatus } from '../contract/contract';
import './profile.css';



/** "Dr Ada Eze Okafor" → first "Ada", last "Eze Okafor". */
function splitName(full: string | undefined) {
  const n = (full ?? '').replace(/^dr\.?\s+/i, '').trim().replace(/\s+/g, ' ');
  const i = n.indexOf(' ');
  return i < 0 ? { firstName: n, lastName: '' } : { firstName: n.slice(0, i), lastName: n.slice(i + 1) };
}

function ProfileForm({ onDone, submitLabel, compact, onCancel }: { onDone: () => void; submitLabel: string; compact?: boolean; onCancel?: () => void }) {
  const { user, updateUser } = useSession();
  const toast = useToast();
  const [f, setF] = useState({
    ...splitName(user?.fullname),
    specialty: cleanSpecialty(user?.specialty),
    practiceName: cleanPractice(user?.practiceName),
    practiceAddress: user?.practiceAddress ?? '',
    licenseNumber: cleanLicence(user?.licenseNumber),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((p) => ({ ...p, [k]: e.target.value }));
    setErrors((p) => ({ ...p, [k]: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const fn = validateName(f.firstName.trim(), 'your first name', 2, 40);
    const ln = validateName(f.lastName.trim(), 'your last name', 2, 40);
    const name = validateName(`${f.firstName.trim()} ${f.lastName.trim()}`, 'your name', 4, 80);
    const lic = validateLicence(f.licenseNumber);
    if (!fn.ok) errs.firstName = fn.err!;
    if (!ln.ok) errs.lastName = ln.err!;
    if (fn.ok && ln.ok && !name.ok) errs.lastName = name.err!;
    if (!lic.ok) errs.licenseNumber = lic.err!;
    if (f.practiceName.trim().length > 0 && f.practiceName.trim().length < 3) errs.practiceName = 'Enter the full name of your practice or hospital.';
    if (f.practiceAddress.length > 160) errs.practiceAddress = 'Keep the address under 160 characters.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError('');
    try {
      const res = await apiChecked('PUT /auth/profile', MeResponseSchema, {
        body: {
          fullname: name.value!,
          specialty: f.specialty.trim(),
          practiceName: f.practiceName.trim(),
          practiceAddress: f.practiceAddress.trim(),
          licenseNumber: lic.value!,
        },
      });
      updateUser(res.user);
      toast({ tone: 'done', title: 'Profile saved' });
      onDone();
    } catch (err) {
      setFormError(err instanceof ApiFailure && err.network ? 'You are offline. Your changes are still here; save again when you are back.' : describeProblem(err).detail);
    } finally {
      setBusy(false);
    }
  };

  const fields = (
    <>
      <div className="name-pair">
        <TextField label="First name" autoComplete="given-name" value={f.firstName} onChange={set('firstName')} error={errors.firstName} />
        <TextField label="Last name" autoComplete="family-name" value={f.lastName} onChange={set('lastName')} error={errors.lastName} />
      </div>
      <p className="field-hint name-hint">As they should print on referrals, without Dr.</p>
      <TextField label="Specialty" list="specialties" value={f.specialty} onChange={set('specialty')} optional={compact} />
      <datalist id="specialties">{SPECIALTIES.map((x) => <option key={x} value={x} />)}</datalist>
    </>
  );
  const practice = (
    <>
      <TextField label="Practice or hospital" autoComplete="organization" value={f.practiceName} onChange={set('practiceName')} error={errors.practiceName} />
      <TextField label="Practice address" optional autoComplete="street-address" value={f.practiceAddress} onChange={set('practiceAddress')} error={errors.practiceAddress} />
    </>
  );
  const licence = <TextField label="Practising licence number" optional value={f.licenseNumber} onChange={set('licenseNumber')} error={errors.licenseNumber} hint="ResQ checks it before it shows as verified." autoCapitalize="characters" />;

  if (compact) {
    return (
      <form className="stack-form" onSubmit={submit} noValidate>
        {formError ? <Banner tone="stopped" icon="alert">{formError}</Banner> : null}
        {fields}{practice}{licence}
        <Button type="submit" variant="primary" size="lg" full loading={busy}>{submitLabel}</Button>
      </form>
    );
  }
  return (
    <form className="form-stack" onSubmit={submit} noValidate>
      {formError ? <Banner tone="stopped" icon="alert">{formError}</Banner> : null}
      <FormSection title="You" sub="Printed on every requisition.">{fields}</FormSection>
      <FormSection title="Practice">{practice}</FormSection>
      <FormSection title="Licence" sub="Upload the document from Profile, Practising licence.">{licence}</FormSection>
      <FormActions>
        {onCancel ? <Button variant="secondary" onClick={onCancel}>Cancel</Button> : null}
        <Button type="submit" variant="primary" loading={busy}>{submitLabel}</Button>
      </FormActions>
    </form>
  );
}

/** First run after sign-up: a short, warm welcome, then Home. Details are asked for later, on Home. */
export function WelcomePage() {
  const navigate = useNavigate();
  const { user } = useSession();
  const [going, setGoing] = useState(false);
  // A calm moment between welcome and the app: Home downloads behind the rolling mark (at least ~1 s, so it never just flickers).
  const start = async () => {
    setGoing(true);
    const wait = new Promise((r) => setTimeout(r, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 300 : 1100));
    await Promise.all([import('./daily').catch(() => null), wait]);
    navigate('/home', { replace: true });
  };
  const first = (user?.fullname ?? '').replace(/^dr\.?\s+/i, '').split(' ')[0] ?? '';
  return (
    <main className="welcome">
      <div className="welcome-card">
        <div className="welcome-mark" aria-hidden="true"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={56} height={56} /></div>
        <p className="welcome-eyebrow">Welcome to RefByResQ</p>
        <h1 className="display welcome-h" tabIndex={-1}>{first ? `We are so glad you are here, Dr ${first}.` : 'We are so glad you are here.'}</h1>
        <p className="welcome-lede">
          Every scan you request brings a patient closer to an answer. Thank you for joining us on the journey to make diagnostics faster,
          fairer and within reach, and to strengthen healthcare for the people who count on you.
        </p>
        <ul className="welcome-points">
          <li><span aria-hidden="true"><Icon name="referrals" size={20} /></span>Refer a patient in a few taps</li>
          <li><span aria-hidden="true"><Icon name="calendar" size={20} /></span>Follow each one from booking to report</li>
          <li><span aria-hidden="true"><Icon name="results" size={20} /></span>Get every result in one place</li>
        </ul>
        <p className="welcome-sign">With gratitude,<br /><b>The ResQ Health team</b></p>
        <Button variant="primary" size="lg" full onClick={() => void start()} disabled={going}>Let&rsquo;s get started</Button>
        <InstallNudge moment="welcome" />
      </div>
      {going ? (
        <div className="welcome-go">
          <Loader size={72} delay={0} label="Opening RefByResQ" />
          <p>Setting up your space{first ? `, Dr ${first}` : ''}</p>
        </div>
      ) : null}
    </main>
  );
}

function PhotoSheet({ open, onClose, has }: { open: boolean; onClose: () => void; has: boolean }) {
  const { updateUser } = useSession();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => { if (preview) URL.revokeObjectURL(preview.url); setPreview(null); setErr(''); onClose(); };
  const pick = async (file: File) => {
    setErr('');
    const res = await preparePhoto(file);
    if ('problem' in res) return setErr(PHOTO_PROBLEM[res.problem]);
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(res);
  };
  const save = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('photo', preview.blob, 'photo.jpg');
      const res = await api('PUT /auth/profile/photo', { body: form });
      updateUser(res.user as never);
      toast({ tone: 'done', title: 'Photo saved' });
      close();
    } catch (e) { setErr(describeProblem(e).detail); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      const res = await api('DELETE /auth/profile/photo');
      updateUser(res.user as never);
      toast({ tone: 'neutral', title: 'Photo removed' });
      close();
    } catch (e) { setErr(describeProblem(e).detail); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={close} title="Profile photo">
      <div className="photo-sheet">
        {preview ? <img className="photo-preview" src={preview.url} alt="Your new photo" width={160} height={160} /> : <p className="muted">A clear photo of your face helps centres and patients know who referred them. It is cropped to a square.</p>}
        {err ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{err}</p> : null}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" aria-label="Choose a photo" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
        <div className="photo-actions">
          {preview ? (
            <>
              <Button variant="secondary" size="lg" onClick={() => input.current?.click()}>Choose another</Button>
              <Button variant="primary" size="lg" loading={busy} onClick={() => void save()}>Use this photo</Button>
            </>
          ) : (
            <>
              <Button variant="primary" size="lg" icon="camera" onClick={() => input.current?.click()}>{has ? 'Change photo' : 'Choose a photo'}</Button>
              {has ? <Button variant="danger" size="lg" loading={busy} onClick={() => void remove()}>Remove photo</Button> : null}
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}

export function ProfilePage() {
  const { user, state } = useSession();
  const [photoOpen, setPhotoOpen] = useState(false);
  if (!user) return null;
  const missing = missingProfile(user);
  const photo = safePhotoUrl((user as { photoUrl?: string; photoURL?: string }).photoUrl ?? (user as { photoURL?: string }).photoURL);
  const licStatus: LicenceStatus = (user as { licenceStatus?: LicenceStatus }).licenceStatus ?? 'none';
  const hasSig = Boolean((user as { signatureUrl?: string }).signatureUrl);
  const specialty = cleanSpecialty(user.specialty);
  const practice = cleanPractice(user.practiceName);
  const licence = cleanLicence(user.licenseNumber);
  // Only what the doctor can do on this server counts; the signature is optional (their name signs otherwise).
  const checks = [Boolean(user.fullname), Boolean(specialty), Boolean(practice), Boolean(licence), ...(features.phase3Api ? [licStatus === 'verified'] : []), ...(features.phase7Api ? [Boolean(photo)] : [])];
  const pct = Math.round((checks.filter(Boolean).length / checks.length) * 100);
  const nextUp = !licence ? { to: '/profile/edit', t: 'Add your licence number' } : features.phase3Api && (licStatus === 'none' || licStatus === 'rejected') ? { to: '/profile/licence', t: 'Upload your licence' } : features.phase7Api && !photo ? { to: '', t: 'Add a photo' } : !practice ? { to: '/profile/edit', t: 'Add your practice' } : null;
  return (
    <>
      <PageHeader title="Profile" actions={<ButtonLink to="/profile/edit" variant="secondary" icon="pen">Edit details</ButtonLink>} />
      <div className="prof-grid">
        <section className="card prof-hero" aria-label="You">
          <button type="button" className="prof-photo" onClick={() => setPhotoOpen(true)}>
            <span className="visually-hidden">{photo ? 'Change profile photo' : 'Add a profile photo'}</span>
            <Avatar name={user.fullname} tone="progress" size={96} src={photo} />
            {features.phase7Api ? <span className="prof-cam"><Icon name="camera" size={16} /></span> : null}
          </button>
          <h2 className="display">{user.fullname ? `Dr ${user.fullname.replace(/^dr\.?\s+/i, '')}` : 'Doctor'}</h2>
          <p className="muted">{[specialty, practice].filter(Boolean).join(' · ') || 'Add your specialty and practice'}</p>
          <div className="chip-row">
            <Chip tone={LICENCE_LABEL[licStatus].tone} size="sm">Licence {LICENCE_LABEL[licStatus].text.toLowerCase()}</Chip>
            {state.status === 'signed-in' && !state.confirmed ? <Chip size="sm">Saved details</Chip> : null}
          </div>
          <div className="prof-meter" aria-label={`Profile ${pct}% complete`}>
            <div className="prof-meter-row"><b>Profile {pct}% complete</b>{nextUp ? (nextUp.to ? <Link to={nextUp.to}>{nextUp.t}</Link> : <button type="button" className="link-btn" onClick={() => setPhotoOpen(true)}>{nextUp.t}</button>) : <span className="muted">All set</span>}</div>
            <span className="prof-bar"><i style={{ width: `${pct}%` }} /></span>
          </div>
        </section>
        <div className="prof-col">
          {missing.length ? <Banner tone="progress" icon="info" action={<Link className="btn btn-secondary btn-sm" to="/profile/edit">Add</Link>}>Add your {missing.map((m) => (m === 'practice' ? 'practice' : m === 'licence' ? 'licence number' : 'name')).join(' and ')} so they print on requisitions.</Banner> : null}
          <section aria-labelledby="pr-practice">
            <h2 id="pr-practice" className="list-head">Practice</h2>
            <List label="Practice">
              <ListRow to="/profile/edit" title={specialty || 'Add specialty'} subtitle="Specialty" />
              <ListRow to="/profile/edit" title={practice || 'Add practice or hospital'} subtitle="Practice" />
              <ListRow to="/profile/edit" title={user.practiceAddress || 'Add address'} subtitle="Practice address" />
            </List>
          </section>
          <section aria-labelledby="pr-contact">
            <h2 id="pr-contact" className="list-head">Contact</h2>
            <List label="Contact">
              <ListRow to={features.accountApi ? '/settings/phone' : undefined} title={user.phoneNumber ? formatPhone(user.phoneNumber) : 'Add phone number'} subtitle="Phone" chevron={features.accountApi} />
              <ListRow to={features.accountApi ? '/settings/email' : undefined} title={user.email} subtitle="Email" chevron={features.accountApi} />
            </List>
          </section>
          <section aria-labelledby="pr-cred">
            <h2 id="pr-cred" className="list-head">For your requisitions</h2>
            <List label="For your requisitions">
              <ListRow to={features.phase3Api ? '/profile/licence' : '/profile/edit'} leading={<Avatar icon="shield" tone={LICENCE_LABEL[licStatus].tone} size={38} />} title="Practising licence" subtitle={licence ? `${licence} · ${LICENCE_LABEL[licStatus].text}` : LICENCE_LABEL[licStatus].text} />
              <ListRow to="/profile/signature" leading={<Avatar icon="pen" tone="done" size={38} />} title="Signature" subtitle={hasSig ? 'Drawn signature' : 'Your name, in capitals'} />
            </List>
          </section>
          {features.phase7Api ? (
            <section aria-labelledby="pr-earn">
              <h2 id="pr-earn" className="list-head">Earnings</h2>
              <List label="Earnings">
                <ListRow to="/payments?tab=earnings" leading={<Avatar icon="wallet" tone="done" size={38} />} title="Commission and payouts" subtitle="What you have earned from referrals" />
                <ListRow to="/payments/bank" leading={<Avatar icon="bank" tone="neutral" size={38} />} title="Bank account" subtitle="Where payouts go" />
              </List>
            </section>
          ) : null}
        </div>
      </div>
      {features.phase7Api ? <PhotoSheet open={photoOpen} onClose={() => setPhotoOpen(false)} has={Boolean(photo)} /> : null}
    </>
  );
}

export function ProfileEditPage() {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="Edit profile" back={{ to: '/profile', label: 'Profile' }} />
      <ProfileForm onDone={() => navigate('/profile')} onCancel={() => navigate('/profile')} submitLabel="Save changes" />
    </>
  );
}
