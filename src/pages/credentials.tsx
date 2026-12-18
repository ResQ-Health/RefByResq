// Licence upload and status, and the signature for the requisition.
import { signatureName } from '../domain/profile';
import '../ui/signature.css';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LicenceStatus } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { describeProblem, safeServerMessage } from '../api/errors';
import { validateLicence } from '../auth/validation';
import { features } from '../lib/features';
import { safeImage } from '../lib/safeUrl';
import { useSession } from '../session/session';
import { cleanLicence } from '../domain/profile';
import { Banner, Button, Chip, PageHeader, TextField, useToast } from '../ui/components';
import { FormActions } from '../ui/forms';
import { Icon } from '../ui/Icon';
import { sniffFileType } from '../refer/ReferFlow';
import type { ParsedClinician } from '../api/schemas';

type Creds = { licenceStatus?: LicenceStatus; licenceNote?: string; licenceIssuingBody?: string; signatureUrl?: string };
const creds = (u: ParsedClinician | null) => (u ?? {}) as Creds;

export const LICENCE_LABEL: Record<LicenceStatus, { text: string; tone: 'neutral' | 'progress' | 'done' | 'stopped' }> = {
  none: { text: 'Not added', tone: 'neutral' },
  in_review: { text: 'In review', tone: 'progress' },
  verified: { text: 'Verified', tone: 'done' },
  rejected: { text: 'Needs attention', tone: 'stopped' },
};

const BODIES = ['Medical and Dental Council of Nigeria (MDCN)', 'Medical and Dental Council of Ghana', 'Health Professions Council of South Africa', 'General Medical Council (UK)', 'Other'];
const BODY_SHORT: Record<string, string> = { 'Medical and Dental Council of Nigeria (MDCN)': 'MDCN (Nigeria)', 'Medical and Dental Council of Ghana': 'MDC (Ghana)', 'Health Professions Council of South Africa': 'HPCSA (South Africa)', 'General Medical Council (UK)': 'GMC (UK)', Other: 'Other' };

function Unavailable() {
  return <Banner tone="neutral" icon="info">This arrives when the ResQ server is updated.</Banner>;
}

/* ---------- licence ---------- */
export function LicencePage() {
  const { user, updateUser } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const c = creds(user);
  const status: LicenceStatus = c.licenceStatus ?? 'none';
  const [number, setNumber] = useState(cleanLicence(user?.licenseNumber));
  const [body, setBody] = useState(c.licenceIssuingBody || BODIES[0]!);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const label = LICENCE_LABEL[status];

  const pick = async (f: File | undefined) => {
    if (!f) return;
    const e: Record<string, string> = {};
    if (f.size > 5 * 1024 * 1024) e.file = 'That file is larger than 5 MB.';
    else if (!(await sniffFileType(f))) e.file = 'Use a PDF, JPG or PNG.';
    setErrors(e);
    setFile(e.file ? null : f);
  };

  const submit = async () => {
    const e: Record<string, string> = {};
    const lic = validateLicence(number);
    if (!number.trim()) e.number = 'Enter your licence number.';
    else if (lic.err) e.number = lic.err;
    if (!file) e.file = 'Add a photo or PDF of your current licence.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const form = new FormData();
    form.append('licenceNumber', lic.value ?? number.trim());
    form.append('issuingBody', body);
    form.append('file', file!, file!.name.slice(0, 120));
    setBusy(true);
    try {
      const res = await api('POST /clinician/licence', { body: form });
      updateUser(res.user as unknown as ParsedClinician);
      toast({ tone: 'done', title: 'Licence sent for review', body: 'ResQ usually checks within one working day.' });
      navigate('/profile');
    } catch (err) {
      setErrors({ form: err instanceof ApiFailure && err.body?.message ? safeServerMessage(err.body.message) : describeProblem(err).detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Practising licence" back={{ to: '/profile', label: 'Profile' }} />
      <div className="narrow">
        <div className="status-line card">
          <Icon name="shield" size={20} />
          <span>Status</span>
          <Chip tone={label.tone}>{label.text}</Chip>
        </div>
        {status === 'rejected' && c.licenceNote ? <Banner tone="danger" icon="alert">{c.licenceNote}</Banner> : null}
        {status === 'verified' ? <p className="muted">Centres see “Licence verified by ResQ” on your requisitions. Upload again only when you renew.</p> : null}
        {!features.phase3Api ? <Unavailable /> : (
          <form className="stack-form" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
            {errors.form ? <Banner tone="danger" icon="alert">{errors.form}</Banner> : null}
            <TextField label="Licence number" value={number} onChange={(e) => setNumber(e.target.value)} error={errors.number} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
            <div className="field">
              <label htmlFor="lic-body">Issued by</label>
              <select id="lic-body" className="select" value={body} onChange={(e) => setBody(e.target.value)}>{BODIES.map((b) => <option key={b} value={b}>{BODY_SHORT[b] ?? b}</option>)}</select>
            </div>
            <div className={`field-block${errors.file ? ' field-error' : ''}`}>
              <span className="field-label">Licence document</span>
              <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-label="Licence document" className="visually-hidden" onChange={(e) => void pick(e.target.files?.[0])} />
              <button type="button" className="drop" onClick={() => input.current?.click()} aria-invalid={errors.file ? true : undefined}>
                <Icon name={file ? 'check' : 'download'} size={22} />
                <span><b>{file ? file.name : 'Choose a photo or PDF'}</b><small>{file ? `${Math.max(1, Math.round(file.size / 1024))} KB` : 'Current year, all four corners visible. Up to 5 MB.'}</small></span>
              </button>
              {errors.file ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errors.file}</p> : null}
            </div>
            <FormActions note="Only ResQ's verification team sees the document.">
              <Button variant="secondary" onClick={() => navigate('/profile')}>Cancel</Button>
              <Button type="submit" variant="primary" loading={busy}>Send for review</Button>
            </FormActions>
          </form>
        )}
      </div>
    </>
  );
}

/* ---------- signature ---------- */
// Optional. With no drawn signature, requisitions are signed with the doctor's full name in capitals.
export function SignaturePage() {
  const { user, updateUser } = useSession();
  const toast = useToast();
  const current = safeImage(creds(user).signatureUrl);
  const name = signatureName(user?.fullname);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pad = useRef<SignaturePadApi>(null);

  const save = async (form: FormData, done: string) => {
    setBusy(true);
    setErr('');
    try {
      const res = await api('PUT /clinician/signature', { body: form });
      updateUser(res.user as unknown as ParsedClinician);
      toast({ tone: 'done', title: done });
      return true;
    } catch (e) {
      setErr(e instanceof ApiFailure && e.body?.message ? safeServerMessage(e.body.message) : describeProblem(e).detail);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveSignature = async () => {
    const blob = await pad.current?.toBlob();
    if (!blob) return setErr('Sign in the box first.');
    const form = new FormData();
    form.append('signature', blob, 'signature.png');
    if (await save(form, 'Signature saved')) setDrawing(false);
  };
  const useName = async () => {
    const form = new FormData();
    form.append('remove', 'signature');
    await save(form, 'Your name will sign requisitions');
  };

  return (
    <>
      <PageHeader title="Signature" back={{ to: '/profile', label: 'Profile' }} />
      <div className="narrow">
        <p className="muted">How your requisitions are signed. Drawing one is optional: without it we use your full name in capitals.</p>
        {!features.phase3Api ? (
          <section className="card sig-card" aria-labelledby="sig-h">
            <h2 id="sig-h">Signed with your name</h2>
            <div className="sig-preview">{name ? <span className="req-esign-name">{name}</span> : <span className="muted small">Add your name to your profile first.</span>}</div>
          </section>
        ) : (
          <>
            {err ? <Banner tone="danger" icon="alert">{err}</Banner> : null}
            <section className="card sig-card" aria-labelledby="sig-h">
              <h2 id="sig-h">{drawing ? 'Draw your signature' : current ? 'Your drawn signature' : 'Signed with your name'}</h2>
              {drawing ? (
                <>
                  <SignaturePad ref={pad} />
                  <div className="sig-actions">
                    <Button onClick={() => pad.current?.clear()}>Clear</Button>
                    <Button variant="quiet" onClick={() => setDrawing(false)}>Cancel</Button>
                    <Button variant="primary" loading={busy} onClick={() => void saveSignature()}>Save signature</Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="sig-preview">{current ? <img src={current} alt="Your signature" /> : name ? <span className="req-esign-name">{name}</span> : <span className="muted small">Add your name to your profile first.</span>}</div>
                  <div className="sig-actions">
                    {current ? <Button variant="quiet" onClick={() => void useName()} disabled={busy}>Use my name instead</Button> : null}
                    <Button onClick={() => setDrawing(true)}>{current ? 'Sign again' : 'Draw a signature'}</Button>
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </div>
    </>
  );
}

export { safeImage } from '../lib/safeUrl';

/* ---------- drawing pad ---------- */
interface SignaturePadApi { clear: () => void; toBlob: () => Promise<Blob | null> }

const SignaturePad = forwardRef<SignaturePadApi>(function SignaturePad(_, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef(0);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      const ctx = c.getContext('2d')!;
      ctx.scale(dpr, dpr);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#181962';
      strokes.current = 0;
      setEmpty(true);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  useImperativeHandle(ref, () => ({
    clear: () => {
      const c = canvas.current;
      if (!c) return;
      c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
      strokes.current = 0;
      setEmpty(true);
    },
    toBlob: () => new Promise((resolve) => {
      const c = canvas.current;
      if (!c || strokes.current < 8) return resolve(null); // a dot or a slip is not a signature
      c.toBlob((b) => resolve(b), 'image/png');
    }),
  }), []);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = point(e);
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return;
    const p = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    strokes.current += 1;
    if (empty) setEmpty(false);
  };
  const up = () => { last.current = null; };

  return (
    <div className="sig-pad">
      <canvas ref={canvas} aria-label="Sign here with your finger, pen or mouse" role="img" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
      {empty ? <span className="sig-hint" aria-hidden="true">Sign here</span> : null}
      <span className="sig-line" aria-hidden="true" />
    </div>
  );
});
