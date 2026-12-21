// New referral, edit and refer again: one page per step, autosaved as a draft.
import { track } from '../lib/telemetry';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ContrastOption, Priority, ReferralV3, SafetyAnswer } from '../contract/contract';
import { TERMS_VERSION } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { CatalogSchema } from '../api/schemas';
import { describeProblem, safeServerMessage } from '../api/errors';
import { useResource } from '../data/store';
import { upsertReferral, usePatients, useReferrals } from '../data/referrals';
import { useSession } from '../session/session';
import { features, requireEmail } from '../lib/features';
import { formatPhone, formatRelative as formatRelativeDay } from '../lib/format';
import { Banner, Button, ButtonLink, Chip, EmptyState, IconButton, Segmented, Sheet, Skeleton, TextField, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { cleanLicence, signatureName } from '../domain/profile';
import './review.css';
import '../ui/signature.css';
import { safeImage } from '../lib/safeUrl';
import { DateField, PhoneField } from '../ui/forms';
import {
  STEPS, ageOn, draftFrom, joinName, nameParts, emptyDraft, firstIncomplete, isMinor, safetyQuestions,
  bodyPartLimit, canBookNow, findRepeats, partsFor, scanLabel, setBodyPartLimits, shortScan, stepsFor, takesContrast, toBody, validateStep, type DraftScan, type Errors,
  type ReferDraft, type StepId,
} from './model';
import { deleteDraft, getDraft, hasContent, saveDraft, useDraftOwner } from './drafts';
import { CentrePicker, slotLabel } from '../book/CentrePicker';
import { slotDisplay } from '../book/model';
import { invalidate } from '../data/store';
import { formatNaira as naira } from '../lib/format';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- catalog ---------- */
const FALLBACK = {
  scanTypes: ['CT Scan (Computed Tomography)', 'MRI Scan (Magnetic Resonance Imaging)', 'Ultrasound (US)', 'X-Ray', 'Mammography', 'Fluoroscopy', 'Nuclear Medicine', 'PET/CT Scan'],
  bodyParts: ['Abdomen', 'Ankle', 'Brain', 'Breast', 'Cervical Spine', 'Chest', 'Elbow', 'Foot', 'Hand', 'Hip', 'Knee', 'Lumbar Spine', 'Neck', 'Pelvis', 'Shoulder', 'Thoracic Spine', 'Thyroid', 'Wrist'],
};
function useCatalog() {
  const res = useResource('catalog', async (signal) => {
    const raw = await api('GET /clinical/catalog', { signal });
    const lim = (raw as { bodyPartLimits?: unknown }).bodyPartLimits;
    setBodyPartLimits(lim && typeof lim === 'object' ? Object.fromEntries(Object.entries(lim).filter(([, v]) => typeof v === 'number')) as Record<string, number> : undefined);
    const ok = CatalogSchema.safeParse(raw);
    return ok.success ? { scanTypes: ok.data.scanTypes, bodyParts: ok.data.bodyParts } : FALLBACK;
  }, 6 * 60 * 60 * 1000);
  return res.data ?? (res.loading ? null : FALLBACK);
}

/* ---------- start: /refer, /refer?again=ID, /refer?edit=ID ---------- */
export function ReferStart() {
  const { user } = useSession();
  useDraftOwner(user?.email);
  const [params] = useSearchParams();
  const refs = useReferrals();
  const again = params.get('again');
  const edit = params.get('edit');
  const rebook = params.get('rebook');
  const forPatient = params.get('patient');
  const { patients } = usePatients();
  const started = useRef(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (started.current) return;
    let d: ReferDraft | null = null;
    if (edit && !features.phase3Api) { started.current = true; navigate(`/referrals/${encodeURIComponent(edit)}`, { replace: true }); return; }
    if (rebook && !features.bookingApi) { started.current = true; navigate(`/referrals/${encodeURIComponent(rebook)}`, { replace: true }); return; }
    if (again || edit || rebook) {
      if (!refs.data) return; // wait for the list
      const r = refs.data.find((x) => x.referralId === (again ?? edit ?? rebook)) as ReferralV3 | undefined;
      if (!r) { started.current = true; navigate('/referrals', { replace: true }); return; }
      d = draftFrom(r, rebook ? 'rebook' : edit ? 'edit' : 'again');
    } else if (forPatient) {
      // "Refer again" or "Refer patient" from a patient's page: wait until patient list loads.
      if (!patients.length && !refs.data) return;
      const hit = patients.find((x) => x.key === forPatient);
      d = emptyDraft('new');
      if (hit) d = { ...d, patient: { ...patientFields(hit), fromKey: hit.key } };
      track('referral_started', { from: 'patient' });
    } else {
      d = emptyDraft('new');
      track('referral_started');
    }
    started.current = true;
    if (d.mode !== 'new' || forPatient) saveDraft(d);
    navigate(`/refer/${d.id}/${d.step}`, { replace: true, state: { fresh: d } });
  }, [again, edit, rebook, forPatient, patients, refs.data, navigate]);

  if (refs.error && !refs.data && (again || edit || rebook)) {
    return <FlowFrame title="Referral" onClose={() => navigate('/referrals')}><EmptyState icon="wifiOff" title="Could not open the referral" body={describeProblem(refs.error).detail} action={<Button onClick={() => void refs.reload()}>Try again</Button>} /></FlowFrame>;
  }
  return <FlowFrame title="Referral" onClose={() => navigate('/referrals')}><Skeleton h={220} r={20} /></FlowFrame>;
}

/* ---------- pages: four screens over the model's steps ---------- */
// The model keeps its seven steps (drafts, validation and tests use them). The doctor sees four pages.
// "Who books" and "Choose a centre" are two pages over the one centre step: the list of centres
// loads only after the doctor says they will choose (Mo, Dec 16).
type PageId = 'patient' | 'request' | 'centre' | 'facility' | 'review';
const PAGES: PageId[] = ['patient', 'request', 'centre', 'facility', 'review'];
const PAGE_STEPS: Record<PageId, StepId[]> = { patient: ['patient'], request: ['scans', 'clinical', 'safety'], centre: ['centre'], facility: ['centre'], review: ['send', 'review'] };
const PAGE_TITLES: Record<PageId, string> = { patient: 'Patient', request: 'Request', centre: 'Booking', facility: 'Centre', review: 'Review' };
const HEADINGS: Record<PageId, string> = { patient: 'Who is the patient?', request: 'What do you need?', centre: 'Who chooses the centre?', facility: 'Where and when?', review: 'Review' };
const doctorBooks = (d: ReferDraft) => d.mode !== 'rebook' && d.booking?.mode === 'now' && canBookNow(d);
const pagesFor = (d: ReferDraft): PageId[] => {
  const st = stepsFor(d);
  return PAGES.filter((pg) => (pg !== 'facility' || doctorBooks(d)) && PAGE_STEPS[pg].some((x) => st.includes(x)));
};
const pageOf = (st: StepId): PageId => PAGES.find((pg) => PAGE_STEPS[pg].includes(st)) ?? 'patient';
function validatePage(pg: PageId, d: ReferDraft, opts: { requireEmail?: boolean }): Errors {
  // The "who books" page only records a choice; the centre and time are checked on the next page.
  if (pg === 'centre' && d.mode !== 'rebook') return {};
  const st = stepsFor(d);
  return PAGE_STEPS[pg].filter((x) => x !== 'review' && st.includes(x)).reduce<Errors>((acc, x) => ({ ...acc, ...validateStep(x, d, opts) }), {});
}

/* ---------- frame ---------- */
function FlowFrame({ title, step, total, onClose, children, footer, rail, summary }: { title: string; step?: number; total?: number; onClose: () => void; children: ReactNode; footer?: ReactNode; rail?: ReactNode; summary?: ReactNode }) {
  return (
    <div className="flow">
      <header className="flow-top">
        <IconButton icon="close" label="Close" onClick={onClose} />
        <div className="flow-title">
          <b>{title}</b>
          {step && total ? <span className="tnum">Step {step} of {total}</span> : null}
        </div>
        <span className="flow-top-pad" aria-hidden="true" />
        {step && total ? <div className="flow-progress" role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step}><i style={{ width: `${(step / total) * 100}%` }} /></div> : null}
      </header>
      <div className={rail ? "flow-body" : "flow-body no-rail"}>
        {rail ? <nav className="flow-rail" aria-label="Steps">{rail}</nav> : null}
        <main className="flow-main" id="main">{children}</main>
        {summary ? <aside className="flow-summary" aria-label="Referral so far">{summary}</aside> : null}
      </div>
      {footer ? <footer className="flow-foot">{footer}</footer> : null}
    </div>
  );
}

/* ---------- step page: /refer/:draftId/:step ---------- */
export function ReferStepPage() {
  const { draftId = '', step: stepParam = 'patient' } = useParams();
  const { user, updateUser } = useSession();
  useDraftOwner(user?.email);
  const navigate = useNavigate();
  const location = useLocation();
  const fresh = (location.state as { fresh?: ReferDraft } | null)?.fresh;
  const toast = useToast();
  const [draft, setDraft] = useState<ReferDraft | null>(() => getDraft(draftId) ?? (fresh?.id === draftId ? fresh : null));
  const [errors, setErrors] = useState<Errors>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [terms, setTerms] = useState(false);
  const [takenNotice, setTakenNotice] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sentRef = useRef(false);

  // A brand-new draft is only stored once something is typed in it.
  useEffect(() => {
    if (!draft) {
      const fromStore = getDraft(draftId);
      if (fromStore) setDraft(fromStore);
      else if (fresh?.id === draftId) setDraft(fresh);
    }
  }, [draftId, draft, fresh]);

  const pages = useMemo(() => (draft ? pagesFor(draft) : []), [draft]);
  const total = pages.length;
  const page = (pages.includes(stepParam as PageId) ? stepParam : null) as PageId | null;
  const opts = { requireEmail };

  useEffect(() => {
    setErrors({});
    setSendError('');
    headingRef.current?.focus();
    window.scrollTo(0, 0);
  }, [page]);

  if (!draft) {
    return (
      <FlowFrame title="Referral" onClose={() => navigate('/referrals')}>
        <EmptyState icon="referrals" title="This draft is no longer here" body="It was sent, deleted, or saved on another device." action={<ButtonLink to="/refer" variant="primary" icon="plus">Start a referral</ButtonLink>} />
      </FlowFrame>
    );
  }
  // Old addresses (/refer/:id/scans and the like) and resumed drafts land on the page that holds the step.
  if (!page) {
    const st = (STEPS as readonly string[]).includes(stepParam) ? (stepParam as StepId) : firstIncomplete(draft, opts);
    return <Navigate to={`/refer/${draft.id}/${pageOf(st)}`} replace />;
  }
  const step: StepId = PAGE_STEPS[page][0]!;
  const index = pages.indexOf(page);
  const editing = draft.mode === 'edit';
  const rebooking = draft.mode === 'rebook';
  const title = rebooking ? 'Book a centre' : editing ? 'Edit referral' : 'New referral';

  const update = (fn: (d: ReferDraft) => ReferDraft) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = { ...fn(prev), step };
      if (hasContent(next) && !sentRef.current) saveDraft(next);
      return next;
    });
    if (Object.keys(errors).length) setErrors({});
  };

  const close = () => {
    if (editing || rebooking) {
      deleteDraft(draft.id);
      navigate(`/referrals/${encodeURIComponent(draft.editOf ?? '')}`);
      return;
    }
    if (hasContent(draft)) toast({ tone: 'neutral', title: 'Saved as a draft', body: 'Find it under Referrals, Drafts.' });
    navigate(-1);
  };

  const go = (to: StepId | PageId) => navigate(`/refer/${draft.id}/${(PAGES as string[]).includes(to) ? to : pageOf(to as StepId)}`);

  const next = (e?: FormEvent) => {
    e?.preventDefault();
    const errs = validatePage(page, draft, opts);
    if (Object.keys(errs).length) {
      setErrors(errs);
      requestAnimationFrame(() => (document.querySelector('.flow-main [aria-invalid="true"], .flow-main .field-err') as HTMLElement | null)?.closest('.field, .scan-card, .q-row, .check-card, .field-block')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      return;
    }
    const nextPage = pages[index + 1];
    if (nextPage) go(nextPage);
  };

  const needsTerms = features.phase3Api && !editing && !rebooking && (user as { termsAcceptedVersion?: string } | null)?.termsAcceptedVersion !== TERMS_VERSION;

  /** Re-book: one centre and time for the existing referral. */
  const submitRebook = async () => {
    const errs = validatePage('centre', draft, opts);
    if (Object.keys(errs).length) { setErrors(errs); return; }
    setSending(true);
    setSendError('');
    try {
      const c = draft.booking?.choice;
      if (!c?.slot) return;
      const res = await api('POST /referrals/:id/book', { params: { id: draft.editOf! }, body: { providerId: c.providerId, serviceId: c.serviceId, ...(c.services?.length ? { serviceIds: c.services.map((x) => x.serviceId) } : {}), slot: { ...c.slot, display: slotDisplay(c.slot.date, c.slot.time) } } });
      upsertReferral(res.referral);
      invalidate('appointments');
      sentRef.current = true;
      deleteDraft(draft.id);
      track('booking_made', { rebook: true, parts: draft.scan.bodyParts.length });
      toast({ tone: 'done', title: `Booked at ${c.name}`, body: slotDisplay(c.slot.date, c.slot.time) });
      navigate(`/referrals/${encodeURIComponent(draft.editOf!)}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiFailure && err.status === 409 && (err.body as { error?: string } | null)?.error === 'slot_taken') {
        invalidate('slots:');
        update((x) => ({ ...x, booking: { mode: 'now', choice: x.booking?.choice ? { ...x.booking.choice, slot: null } : null } }));
        setTakenNotice('That time was just taken. Choose another.');
      } else {
        setSendError(err instanceof ApiFailure && err.body?.message ? safeServerMessage(err.body.message) : describeProblem(err).detail);
      }
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    if (rebooking) return submitRebook();
    if (sending) return;
    const check = validateStep('review', draft, opts);
    if (check.step && pageOf(check.step as StepId) !== 'review') { go(check.step === 'centre' && doctorBooks(draft) ? 'facility' : (check.step as StepId)); return; }
    const own = validatePage('review', draft, opts);
    if (Object.keys(own).length) {
      setErrors(own);
      requestAnimationFrame(() => (document.querySelector('.flow-main [aria-invalid="true"], .flow-main .field-err') as HTMLElement | null)?.closest('.field, .check-card-wrap, .sub-section')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      return;
    }
    if (needsTerms && !terms) { setErrors({ terms: 'Accept the terms to send referrals.' }); return; }
    setSending(true);
    setSendError('');
    try {
      if (needsTerms) {
        const t = await api('POST /clinician/terms', { body: { version: TERMS_VERSION } });
        updateUser?.(t.user as never);
      }
      const body = toBody(draft);
      if (editing && draft.editOf) {
        const { linkChannels: _l, draftId: _d, ...changes } = body;
        void _l; void _d;
        const res = await api('PATCH /referrals/:id', { params: { id: draft.editOf }, body: changes });
        upsertReferral(res.referral);
        sentRef.current = true;
        deleteDraft(draft.id);
        track('referral_edited');
        toast({ tone: 'done', title: 'Changes saved', body: 'The centre sees the updated referral.' });
        navigate(`/referrals/${encodeURIComponent(res.referral.referralId)}`, { replace: true });
        return;
      }
      const res = await api('POST /referrals/v3', { body: features.phase3Api ? body : stripPhase3(body), headers: { 'Idempotency-Key': draft.id } });
      upsertReferral(res.referral);
      sentRef.current = true;
      deleteDraft(draft.id);
      track('referral_sent', { parts: draft.scan.bodyParts.length, booked: draft.booking?.mode === 'now', priority: draft.clinical.priority });
      navigate(`/referrals/${encodeURIComponent(res.referral.referralId)}/sent`, { replace: true });
    } catch (err) {
      if (err instanceof ApiFailure && err.status === 409 && (err.body as { error?: string } | null)?.error === 'slot_taken') {
        // The time went while the doctor was filling in. Keep the centre, ask for another time.
        invalidate('slots:');
        update((x) => ({ ...x, booking: { mode: 'now', choice: x.booking?.choice ? { ...x.booking.choice, slot: null } : null } }));
        setTakenNotice('That time was just taken. Choose another.');
        go('facility');
      } else if (err instanceof ApiFailure && err.status === 409 && editing) {
        setSendError(safeServerMessage(err.body?.message) || 'This referral can no longer be changed.');
      } else {
        const p = describeProblem(err);
        setSendError(err instanceof ApiFailure && err.network ? 'Not sent: you are offline. Your referral is saved here; send it when you are back online.' : `${p.title}. ${p.detail}`);
      }
    } finally {
      setSending(false);
    }
  };

  const isLast = page === 'review' || (rebooking && !pages[index + 1]);
  const nextPage = pages[index + 1];
  const footer = (
    <div className="flow-actions">
      {index > 0 ? <Button variant="secondary" size="lg" icon="chevronLeft" onClick={() => go(pages[index - 1]!)} aria-label={`Back to ${PAGE_TITLES[pages[index - 1]!].toLowerCase()}`}>Back</Button> : null}
      {isLast
        ? <Button variant="primary" size="lg" loading={sending} onClick={() => void submit()}>{rebooking ? rebookLabel(draft) : editing ? 'Save changes' : 'Send referral'}</Button>
        : <Button variant="primary" size="lg" type="submit" form="flow-form">{nextPage ? `Next: ${PAGE_TITLES[nextPage]}` : 'Continue'}</Button>}
    </div>
  );
  const done = (pg: PageId) => pages.indexOf(pg) < index && !Object.keys(validatePage(pg, draft, opts)).length;
  const rail = (
    <ol>
      {pages.map((pg, i) => (
        <li key={pg} className={cx(pg === page && 'on', done(pg) && 'done')}>
          <button type="button" onClick={() => (i < index ? go(pg) : undefined)} disabled={i >= index} aria-current={pg === page ? 'step' : undefined}>
            <span className="rail-n">{done(pg) ? <Icon name="check" size={14} /> : i + 1}</span>{PAGE_TITLES[pg]}
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <FlowFrame title={title} step={total > 1 ? index + 1 : undefined} total={total > 1 ? total : undefined} onClose={close} footer={footer} rail={total > 1 ? rail : undefined} summary={<SoFar d={draft} page={page} />}>
      {rebooking && sendError ? <Banner tone="danger" icon="alert">{sendError}</Banner> : null}
      <form id="flow-form" className="flow-form" onSubmit={next} noValidate>
        <h1 ref={headingRef} tabIndex={-1} className="flow-h1">{HEADINGS[page]}</h1>
        {page === 'patient' ? <PatientStep d={draft} update={update} errors={errors} /> : null}
        {page === 'request' ? (
          <>
            <ScansStep d={draft} update={update} errors={errors} />
            <h2 className="flow-h2">Reason</h2>
            <ClinicalStep d={draft} update={update} errors={errors} />
            {safetyQuestions(draft).length ? (<><h2 className="flow-h2">Safety checks <span className="optional">(optional)</span></h2><p className="muted small flow-sub">Answer any you know. The centre checks again before the scan.</p><SafetyStep d={draft} update={update} errors={errors} /></>) : null}
          </>
        ) : null}
        {page === 'centre' ? <CentreStep d={draft} update={update} errors={errors} notice={takenNotice} list={rebooking} /> : null}
        {page === 'facility' ? <CentreStep d={draft} update={update} errors={errors} notice={takenNotice} list /> : null}
        {page === 'review' ? (
          <CheckAndSend d={draft} update={update} pages={pages} go={go} errors={errors} sendError={sendError} needsTerms={needsTerms} terms={terms} setTerms={(v) => { setTerms(v); setErrors({}); }} />
        ) : null}
      </form>
    </FlowFrame>
  );
}

function rebookLabel(d: ReferDraft): string {
  const c = d.booking?.choice;
  return c?.slot ? `Book · ${naira(c.price)}` : 'Book';
}

/** Desktop side panel: the referral as it stands. */
function SoFar({ d, page }: { d: ReferDraft; page: PageId }) {
  const p = d.patient;
  const age = ageOn(p.dob);
  const c = d.booking?.mode === 'now' && d.booking.choice?.slot ? d.booking.choice : null;
  return (
    <div className="sofar card">
      <p className="sofar-k">Referral so far</p>
      <div className="sofar-row"><span>Patient</span><b>{p.name.trim() || '—'}</b>{p.name.trim() ? <small>{[p.sex, age !== null && age >= 0 ? `${age} y` : ''].filter(Boolean).join(', ')}</small> : null}</div>
      <div className="sofar-row"><span>Scan</span><b>{d.scan.scanType ? scanLabel(d.scan) : '—'}</b></div>
      {d.clinical.priority !== 'Routine' ? <div className="sofar-row"><span>Priority</span><b><Chip tone="stopped" size="sm">{d.clinical.priority}</Chip></b></div> : null}
      <div className="sofar-row"><span>Centre</span>
        {c ? <span className="sofar-c"><b>{c.name}</b><small className="tnum">{slotLabel(c.slot!)} · {naira(c.price)}</small></span>
          : <b>{d.booking?.mode === 'now' ? 'Choosing…' : page === 'patient' || page === 'request' ? '—' : 'Patient chooses'}</b>}
      </div>
      <p className="sofar-note"><Icon name="check" size={14} />Saved as you go</p>
    </div>
  );
}


/** The live server keeps only the fields it knows; send only those until Phase 3 ships there. */
function stripPhase3(b: ReturnType<typeof toBody>) {
  const { bodyParts: _s, services: _sv, serviceIds: _si, clinicalQuestion: _q, relevantHistory: _h, safety, safetyNote, caregiver, linkChannels: _l, attachments: _a, draftId: _d, ...live } = b;
  void _s; void _sv; void _si; void _q; void _h; void _l; void _a; void _d;
  // Safety flags and the carer still reach the centre, inside the clinical note.
  const flags = Object.entries(safety ?? {}).filter(([, v]) => v !== 'no').map(([k, v]) => `${k}: ${v}`);
  const extra = [
    flags.length ? `Safety: ${flags.join(', ')}${safetyNote ? ` (${safetyNote})` : ''}` : '',
    caregiver ? `Contact: ${caregiver.name}, ${caregiver.relationship}, ${caregiver.phone}` : '',
  ].filter(Boolean);
  return { ...live, clinicalNote: [live.clinicalNote, ...extra].filter(Boolean).join('\n') };
}

/* ---------- shared form bits ---------- */
type StepProps = { d: ReferDraft; update: (fn: (d: ReferDraft) => ReferDraft) => void; errors: Errors };

function TextArea({ label, hint, error, optional, max, value, ...rest }: { label: string; hint?: string; error?: string; optional?: boolean; max?: number; value: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className={cx('field', error && 'field-error')}>
      <label htmlFor={id}>{label}{optional ? <span className="optional"> (optional)</span> : null}</label>
      <textarea id={id} value={value} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...rest} />
      <div className="field-row-meta">
        {error ? <p id={`${id}-e`} className="field-err" role="alert"><Icon name="alert" size={14} />{error}</p> : hint ? <p id={`${id}-h`} className="field-hint">{hint}</p> : <span />}
        {max ? <span className={cx('counter tnum', value.length > max && 'over')} aria-hidden="true">{value.length}/{max}</span> : null}
      </div>
    </div>
  );
}

function FieldBlock({ label, error, children, optional }: { label: string; error?: string; children: ReactNode; optional?: boolean }) {
  return (
    <div className={cx('field-block', error && 'field-error')}>
      <span className="field-label">{label}{optional ? <span className="optional"> (optional)</span> : null}</span>
      {children}
      {error ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{error}</p> : null}
    </div>
  );
}

function Check({ checked, onChange, children, error }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; error?: string }) {
  return (
    <div className="check-card-wrap">
      <label className={cx('check-card', checked && 'on', error && 'check-error')}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={error ? true : undefined} />
        <span>{children}</span>
      </label>
      {error ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{error}</p> : null}
    </div>
  );
}

/* ---------- 1. patient ---------- */
function PatientStep({ d, update, errors }: StepProps) {
  const p = d.patient;
  const { patients } = usePatients();
  const [picking, setPicking] = useState(false);
  const lastLookup = useRef('');
  const age = ageOn(p.dob);
  const set = <K extends keyof ReferDraft['patient']>(k: K, v: ReferDraft['patient'][K]) => update((x) => ({ ...x, patient: { ...x.patient, [k]: v } }));
  const parts = nameParts(p);
  const setName = (firstName: string, lastName: string) => update((x) => ({ ...x, patient: { ...x.patient, firstName, lastName, name: joinName(firstName, lastName) } }));
  const from = p.fromKey ? patients.find((x) => x.key === p.fromKey) : null;

  const lookupByEmail = async (raw: string) => {
    const email = raw.trim().toLowerCase();
    if (!email.includes('@') || !email.includes('.') || lastLookup.current === email) return;
    lastLookup.current = email;
    try {
      const res = await api('GET /patients/lookup', { query: { email } });
      if (res.found && res.patient) {
        const hit = res.patient;
        update((x) => ({
          ...x,
          patient: {
            ...patientFields({ name: hit.fullName, gender: hit.gender, dob: hit.dob, phone: hit.phone, email: hit.email || email, address: hit.address }),
            fromKey: x.patient.fromKey,
          },
        }));
      }
    } catch { /* ignore background lookup error */ }
  };

  return (
    <>
      {d.mode === 'new' && patients.length > 0 ? (
        from
          ? <div className="picked"><Icon name="patients" size={18} /><span>From existing patients</span><button type="button" className="link-btn" onClick={() => update((x) => ({ ...x, patient: { ...emptyDraft().patient } }))}>Clear</button></div>
          : <Button full icon="search" onClick={() => setPicking(true)}>Choose an existing patient</Button>
      ) : null}
      <div className="name-pair">
        <TextField label="First name" autoComplete="off" autoCapitalize="words" spellCheck={false} value={parts.first} onChange={(e) => setName(e.target.value, parts.last)} error={errors.firstName} />
        <TextField label="Last name" autoComplete="off" autoCapitalize="words" spellCheck={false} value={parts.last} onChange={(e) => setName(parts.first, e.target.value)} error={errors.lastName} />
      </div>
      <p className="field-hint name-hint">As on their ID.</p>
      <FieldBlock label="Sex" error={errors.sex}>
        <Segmented label="Sex" full value={p.sex || ('' as never)} onChange={(v) => set('sex', v)} options={[{ value: 'Female', label: 'Female' }, { value: 'Male', label: 'Male' }]} />
      </FieldBlock>
      <DateField label="Date of birth" value={p.dob} onChange={(v) => set('dob', v)} error={errors.dob} hint={age !== null && age >= 0 ? `${age} ${age === 1 ? 'year' : 'years'} old` : 'Day, month, year'} />
      <PhoneField label="Phone" dial={p.dial} onDial={(v) => set('dial', v)} value={p.phone} onChange={(v) => set('phone', v)} error={errors.phone} hint="The booking link goes here." />
      <TextField label="Email" optional={!requireEmail} hint={requireEmail ? 'The booking link is sent here.' : undefined} type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={p.email} onChange={(e) => set('email', e.target.value)} onBlur={(e) => void lookupByEmail(e.target.value)} error={errors.email} />
      <TextField label="Address" optional autoComplete="off" value={p.address} onChange={(e) => set('address', e.target.value)} error={errors.address} />

      <Sheet open={picking} onClose={() => setPicking(false)} title="Existing patients">
        <PatientPicker onPick={(key) => {
          const hit = patients.find((x) => x.key === key);
          if (hit) {
            update((x) => ({ ...x, patient: { ...patientFields(hit), fromKey: key } }));
          }
          setPicking(false);
        }} />
      </Sheet>
    </>
  );
}

function patientFields(h: { name: string; gender: string; dob: string; phone: string; email: string; address: string }): ReferDraft['patient'] {
  const r = draftFrom({ patientName: h.name, patientGender: h.gender, patientDob: h.dob, patientPhone: h.phone, patientEmail: h.email, patientAddress: h.address, scanType: '', bodyPart: '', contrastOption: 'Not Specified', clinicalNote: '', priority: 'Routine', status: 'Submitted' } as unknown as ReferralV3, 'again');
  return r.patient;
}

function PatientPicker({ onPick }: { onPick: (key: string) => void }) {
  const { patients } = usePatients();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, '');
    return patients.filter((p) => !s || p.name.toLowerCase().includes(s) || (digits.length >= 4 && p.phone.replace(/\D/g, '').includes(digits))).slice(0, 50);
  }, [patients, q]);
  return (
    <>
      <div className="search sheet-search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Name or phone" aria-label="Search patients" value={q} onChange={(e) => setQ(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
      </div>
      {shown.length ? (
        <ul className="pick-list">
          {shown.map((p) => (
            <li key={p.key}><button type="button" onClick={() => onPick(p.key)}><b>{p.name}</b><span>{[p.gender, p.phone ? formatPhone(p.phone) : ''].filter(Boolean).join(' · ')}</span></button></li>
          ))}
        </ul>
      ) : <p className="muted pick-empty">No match. Close this and type their details.</p>}
    </>
  );
}

/* ---------- 2. scans ---------- */
function ScansStep({ d, update, errors }: StepProps) {
  const catalog = useCatalog();
  const [partOpen, setPartOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const scan = d.scan;
  const limit = bodyPartLimit(scan.scanType);
  const set = (patch: Partial<DraftScan>) => update((x) => ({ ...x, scan: { ...x.scan, ...patch } }));
  if (!catalog) return <><Skeleton h={160} r={20} /></>;
  const kind = shortScan(scan.scanType);
  return (
    <section className={cx('scan-card card', (errors.scanType || errors.bodyParts) && 'has-error')} aria-label="Scan">
      <FieldBlock label="Scan type" error={errors.scanType}>
        <button type="button" id="scan-type" className={cx('select-btn', !scan.scanType && 'is-empty')} onClick={() => setTypeOpen(true)} aria-haspopup="dialog" aria-invalid={errors.scanType ? true : undefined}>
          <span>{scan.scanType || 'Choose'}</span><Icon name="chevronRight" size={18} />
        </button>
      </FieldBlock>
      <FieldBlock label={limit > 1 ? 'Body parts' : 'Body part'} error={errors.bodyParts}>
        <button type="button" className={cx('select-btn', !scan.bodyParts.length && 'is-empty')} disabled={!scan.scanType} onClick={() => setPartOpen(true)} aria-haspopup="dialog" aria-invalid={errors.bodyParts ? true : undefined}>
          {scan.bodyParts.length > 1 ? <span className="count-badge" aria-hidden="true">{scan.bodyParts.length}</span> : null}
          <span>{scan.bodyParts.length ? scan.bodyParts.join(', ') : scan.scanType ? 'Choose' : 'Choose the scan type first'}</span><Icon name="chevronRight" size={18} />
        </button>
        {scan.scanType && limit > 1 ? <p className="hint">You can choose up to {limit} body parts for {kind}. Another scan type needs its own referral.</p> : null}
        {scan.bodyParts.length > 1 ? (
          <ul className="part-chips" aria-label="Chosen body parts">
            {scan.bodyParts.map((p) => (
              <li key={p}><span>{p}</span><button type="button" aria-label={`Remove ${p}`} onClick={() => set({ bodyParts: scan.bodyParts.filter((x) => x !== p) })}><Icon name="close" size={14} /></button></li>
            ))}
          </ul>
        ) : null}
      </FieldBlock>
      {scan.scanType && takesContrast(scan.scanType) ? (
        <FieldBlock label="Contrast">
          <Segmented<ContrastOption> label="Contrast" full value={scan.contrastOption} onChange={(v) => set({ contrastOption: v })} options={[{ value: 'Without Contrast', label: 'Without' }, { value: 'With Contrast', label: 'With' }, { value: 'Not Specified', label: 'Centre decides' }]} />
        </FieldBlock>
      ) : null}
      <Sheet open={typeOpen} onClose={() => setTypeOpen(false)} title="Scan type">
        <ul className="pick-list" role="listbox" aria-label="Scan types">
          {catalog.scanTypes.map((t) => (
            <li key={t}><button type="button" role="option" aria-selected={t === scan.scanType} className={cx(t === scan.scanType && 'on')}
              onClick={() => {
                // Body parts stay when the new type allows them; extra ones beyond its limit are dropped.
                const keep = partsFor(t, catalog.bodyParts).shown;
                set({ scanType: t, contrastOption: takesContrast(t) ? scan.contrastOption : 'Not Specified', bodyParts: scan.bodyParts.filter((p) => keep.includes(p)).slice(0, bodyPartLimit(t)) });
                setTypeOpen(false);
              }}>
              <b>{t}</b>{t === scan.scanType ? <Icon name="check" size={18} /> : null}</button></li>
          ))}
        </ul>
      </Sheet>
      <Sheet open={partOpen} onClose={() => setPartOpen(false)} title={limit > 1 ? 'Body parts' : 'Body part'}>
        <PartPicker parts={catalog.bodyParts} scanType={scan.scanType} value={scan.bodyParts} limit={limit}
          onChange={(v) => { set({ bodyParts: v }); if (limit === 1 && v.length) setPartOpen(false); }} onDone={() => setPartOpen(false)} />
      </Sheet>
    </section>
  );
}

/** Body parts for one scan: tick up to the scan type's limit (one: picking closes the list). */
function PartPicker({ parts, scanType, value, limit, onChange, onDone }: { parts: string[]; scanType: string; value: string[]; limit: number; onChange: (v: string[]) => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const fit = partsFor(scanType, parts);
  const base = all ? parts : fit.shown;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? base.filter((p) => p.toLowerCase().includes(s)) : base;
  }, [base, q]);
  const full = value.length >= limit;
  const toggle = (p: string) => {
    if (limit === 1) return onChange([p]);
    if (value.includes(p)) return onChange(value.filter((x) => x !== p));
    if (!full) onChange([...value, p]);
  };
  return (
    <>
      <div className="search sheet-search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Search body parts" aria-label="Search body parts" value={q} onChange={(e) => setQ(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
      </div>
      {limit > 1 ? <p className={cx('pick-limit', full && 'is-full')} aria-live="polite">{value.length} of {limit} chosen{full ? '. Remove one to choose another.' : ''}</p> : null}
      <ul className="pick-list" role={limit > 1 ? 'group' : 'listbox'} aria-label="Body parts">
        {shown.map((p) => {
          const on = value.includes(p);
          return limit > 1 ? (
            <li key={p}><label className={cx('pick-check', on && 'on', !on && full && 'is-off')}>
              <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(p)} />
              <span className="pick-box" aria-hidden="true">{on ? <Icon name="check" size={14} /> : null}</span><b>{p}</b>
            </label></li>
          ) : (
            <li key={p}><button type="button" role="option" aria-selected={on} className={cx(on && 'on')} onClick={() => toggle(p)}><b>{p}</b>{on ? <Icon name="check" size={18} /> : null}</button></li>
          );
        })}
      </ul>
      {!shown.length ? <p className="muted pick-empty">Not in the list. Choose the closest and add detail in the reason.</p> : null}
      {fit.filtered && !all ? <button type="button" className="link-btn pick-all" onClick={() => setAll(true)}>Show all body parts</button> : null}
      {limit > 1 ? <div className="pick-done"><Button variant="primary" size="lg" full onClick={onDone}>{value.length ? `Done (${value.length})` : 'Done'}</Button></div> : null}
    </>
  );
}

/* ---------- 3. clinical ---------- */
function ClinicalStep({ d, update, errors }: StepProps) {
  const c = d.clinical;
  const set = <K extends keyof ReferDraft['clinical']>(k: K, v: ReferDraft['clinical'][K]) => update((x) => ({ ...x, clinical: { ...x.clinical, [k]: v } }));
  const [more, setMore] = useState(Boolean(c.question || c.history));
  return (
    <>
      <FieldBlock label="Priority">
        <Segmented<Priority> label="Priority" full value={c.priority} onChange={(v) => update((x) => ({ ...x, clinical: { ...x.clinical, priority: v, emergencyAck: v === 'Emergency' ? x.clinical.emergencyAck : false } }))} options={[{ value: 'Routine', label: 'Routine' }, { value: 'Urgent', label: 'Urgent' }, { value: 'Emergency', label: 'Emergency' }]} />
      </FieldBlock>
      {c.priority === 'Urgent' ? <p className="hint-line">Centres see urgent referrals first. The patient is asked to book within 48 hours.</p> : null}
      {c.priority === 'Emergency' ? (
        <>
          <Banner tone="danger" icon="alert">If the patient is unstable, send them to the nearest emergency department now. Do not wait for a booking.</Banner>
          <Check checked={c.emergencyAck} onChange={(v) => set('emergencyAck', v)} error={errors.emergencyAck}>I have told the patient where to go if they get worse.</Check>
        </>
      ) : null}
      <TextArea label="Reason for the scan" rows={4} max={1000} value={c.indication} onChange={(e) => set('indication', e.target.value)} error={errors.indication} hint="Symptoms, how long, key findings." />
      {more ? (
        <>
          <TextField label="What should the scan answer?" optional value={c.question} onChange={(e) => set('question', e.target.value)} error={errors.question} placeholder="For example: rule out a fracture" />
          <TextArea label="Relevant history" optional rows={3} max={1000} value={c.history} onChange={(e) => set('history', e.target.value)} error={errors.history} />
        </>
      ) : <button type="button" className="link-btn add-more" onClick={() => setMore(true)}><Icon name="plus" size={16} />Add question or history</button>}
      {features.phase3Api ? <Attachments d={d} update={update} /> : null}
    </>
  );
}

const ACCEPT = ['application/pdf', 'image/jpeg', 'image/png'];
/** Checks the first bytes, not only the name: a renamed file is refused before upload. */
async function sniff(file: File): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return null;
}
export { sniff as sniffFileType };

function Attachments({ d, update }: Pick<StepProps, 'd' | 'update'>) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const add = async (file: File) => {
    setErr('');
    if (d.attachments.length >= 3) return setErr('Up to 3 files.');
    if (file.size > 10 * 1024 * 1024) return setErr('That file is larger than 10 MB.');
    const type = await sniff(file);
    if (!type || !ACCEPT.includes(type)) return setErr('Use a PDF, JPG or PNG.');
    const form = new FormData();
    form.append('file', file, file.name.slice(0, 120));
    setBusy(true);
    try {
      const res = await api('POST /attachments', { body: form });
      update((x) => ({ ...x, attachments: [...x.attachments, res.attachment] }));
    } catch (e) {
      setErr(describeProblem(e).detail);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <FieldBlock label="Earlier results or letter" optional error={err}>
      {d.attachments.length ? (
        <ul className="files">
          {d.attachments.map((a) => (
            <li key={a.id}><Icon name="referrals" size={18} /><span className="file-name">{a.name}</span><span className="muted small tnum">{Math.max(1, Math.round(a.size / 1024))} KB</span>
              <IconButton icon="close" label={`Remove ${a.name}`} className="icon-btn-sm" onClick={() => update((x) => ({ ...x, attachments: x.attachments.filter((y) => y.id !== a.id) }))} /></li>
          ))}
        </ul>
      ) : null}
      <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-label="Attach earlier results or letter" className="visually-hidden" id="att-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void add(f); }} />
      <Button icon="plus" loading={busy} onClick={() => input.current?.click()} disabled={d.attachments.length >= 3}>Attach a file</Button>
    </FieldBlock>
  );
}

/* ---------- 4. safety ---------- */
function SafetyStep({ d, update, errors }: StepProps) {
  const qs = safetyQuestions(d);
  const needsNote = d.safety.contrastAllergy === 'yes';
  return (
    <>
      <div className="q-list card">
        {qs.map((q) => {
          const a = d.safety[q.id];
          return (
            <div key={q.id} className={cx('q-row', errors[q.id] && 'has-error')}>
              <span className="q-text" id={`q-${q.id}`}>{q.text}</span>
              <Segmented<SafetyAnswer> label={q.text} value={(a ?? '') as SafetyAnswer} onChange={(v) => update((x) => ({ ...x, safety: { ...x.safety, [q.id]: v } }))} options={[{ value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure' }, { value: 'yes', label: 'Yes' }]} />
              {errors[q.id] ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errors[q.id]}</p> : null}
              {a === 'yes' || a === 'unsure' ? <p className="q-caution"><Icon name="info" size={16} />{q.caution}</p> : null}
            </div>
          );
        })}
      </div>
      <TextArea label={needsNote ? 'Describe the reaction' : 'Anything else the centre should know?'} optional rows={3} max={500} value={d.safetyNote} onChange={(e) => update((x) => ({ ...x, safetyNote: e.target.value }))} error={errors.safetyNote} />
    </>
  );
}

/* ---------- 4b. centre and time ---------- */
function CentreStep({ d, update, errors, notice, list }: StepProps & { notice?: string; list?: boolean }) {
  const b = d.booking ?? { mode: 'patient' as const, choice: null };
  const first = d.patient.name.trim().split(/\s+/)[0] || 'The patient';
  const rebook = d.mode === 'rebook';
  const doctor = rebook || b.mode === 'now';
  const ready = canBookNow(d);
  return (
    <>
      {!rebook && !list ? (
        <div className="who-choose" role="radiogroup" aria-label="Who chooses the centre">
          <button type="button" role="radio" aria-checked={!doctor} className={cx('choose-card', !doctor && 'on')}
            onClick={() => update((x) => ({ ...x, booking: { ...(x.booking ?? { choice: null }), mode: 'patient' } }))}>
            <span className="radio-dot" aria-hidden="true" />
            <span className="choose-ic" aria-hidden="true"><Icon name="user" size={20} /></span>
            <span><b>Let {first} choose</b><small>{first} picks a centre and time from the link we send.</small></span>
          </button>
          <button type="button" role="radio" aria-checked={doctor} className={cx('choose-card', doctor && 'on')} disabled={!ready}
            onClick={() => update((x) => ({ ...x, booking: { ...(x.booking ?? { choice: null }), mode: 'now' } }))}>
            <span className="radio-dot" aria-hidden="true" />
            <span className="choose-ic" aria-hidden="true"><Icon name="pin" size={20} /></span>
            <span><b>I&rsquo;ll choose the centre</b><small>{ready ? `Pick a centre and time now. ${first} pays with the same link.` : 'Choose the scan first.'}</small></span>
          </button>
        </div>
      ) : rebook ? <p className="flow-lede">Choose a new centre and time for {first}. {first} keeps the same link and pays there.</p> : null}

      {list && doctor && ready ? (
        <CentrePicker visit={{ scanType: d.scan.scanType, bodyParts: d.scan.bodyParts, contrastOption: d.scan.contrastOption }} value={b.choice}
          title={scanLabel(d.scan)} patientFirst={first} patientAge={ageOn(d.patient.dob)}
          centreLink={(pid) => `/centres/${encodeURIComponent(pid)}?draft=${encodeURIComponent(d.id)}`}
          onChange={(c) => update((x) => ({ ...x, booking: { mode: 'now', choice: c } }))}
          onLetPatientChoose={rebook ? undefined : () => update((x) => ({ ...x, booking: { mode: 'patient', choice: null } }))}
          errors={{ centre: errors.centre, slot: errors.slot }} notice={notice} />
      ) : null}
    </>
  );
}

/* ---------- review and send ---------- */
const RELATIONS = ['Parent', 'Guardian', 'Spouse or partner', 'Child', 'Sibling', 'Relative', 'Friend', 'Carer'];


function CheckAndSend({ d, update, pages, go, errors, sendError, needsTerms, terms, setTerms }: StepProps & { pages: PageId[]; go: (s: PageId) => void; sendError: string; needsTerms: boolean; terms: boolean; setTerms: (v: boolean) => void }) {
  const { user } = useSession();
  const refsAll = useReferrals();
  const p = d.patient;
  const age = ageOn(p.dob);
  const qs = safetyQuestions(d);
  const flagged = qs.filter((q) => d.safety[q.id] && d.safety[q.id] !== 'no');
  const clear = qs.filter((q) => d.safety[q.id] === 'no');
  const licence = (user as { licenceStatus?: string } | null)?.licenceStatus;
  const lic = cleanLicence(user?.licenseNumber);
  const repeats = findRepeats(d, refsAll.data as ReferralV3[] | undefined);
  const s = d.send;
  const minor = isMinor(d);
  const first = p.name.trim().split(/\s+/)[0] || 'The patient';
  const set = (patch: Partial<ReferDraft['send']>) => update((x) => ({ ...x, send: { ...x.send, ...patch } }));
  const setCg = (patch: Partial<ReferDraft['send']['caregiver']>) => update((x) => ({ ...x, send: { ...x.send, caregiver: { ...x.send.caregiver, ...patch } } }));
  const booked = d.booking?.mode === 'now' && canBookNow(d) && d.booking.choice?.slot ? d.booking.choice : null;
  const sig = signatureName(user?.fullname);
  const drawnSig = safeImage((user as { signatureUrl?: string } | null)?.signatureUrl);
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const Edit = ({ to, what }: { to: PageId; what: string }) => <button type="button" className="link-btn rqv-edit" onClick={() => go(to)} aria-label={`Edit ${what}`}><Icon name="pen" size={14} />Edit</button>;

  return (
    <>
      {sendError ? <Banner tone="danger" icon="alert">{sendError}</Banner> : null}
      {repeats.length ? (
        <Banner tone="progress" icon="info">
          {first} had {repeats[0]!.label} referred {formatRelativeDay(repeats[0]!.createdAt)} (<Link to={`/referrals/${encodeURIComponent(repeats[0]!.referralId)}`}>{repeats[0]!.referralId}</Link>). Check this is not a repeat.
        </Banner>
      ) : null}

      <article className="rqv-doc" aria-label="Requisition preview">
        <header className="rqv-top">
          <span className="rqv-k">Diagnostic requisition</span>
          {d.clinical.priority !== 'Routine' ? <Chip tone="stopped" size="sm">{d.clinical.priority}</Chip> : <span className="rqv-date">{today}</span>}
        </header>

        <section className="rqv-sec">
          <div className="rqv-sec-h"><h2>Patient</h2><Edit to="patient" what="patient" /></div>
          <p className="rqv-name">{p.name}</p>
          <p className="rqv-line">{[p.sex, age !== null && age >= 0 ? `${age} years` : ''].filter(Boolean).join(' · ')}</p>
          <p className="rqv-line tnum">{formatPhone(toBody(d).patientPhone)}{p.email ? ` · ${p.email}` : ''}</p>
        </section>

        <section className="rqv-sec">
          <div className="rqv-sec-h"><h2>Examination</h2><Edit to="request" what="examination" /></div>
          <p className="rqv-strong">{shortScan(d.scan.scanType)}{d.scan.contrastOption === 'With Contrast' ? ', with contrast' : d.scan.contrastOption === 'Without Contrast' ? ', without contrast' : ''}</p>
          <ul className="rqv-scans">{d.scan.bodyParts.map((p) => <li key={p}><Icon name="check" size={16} /><b>{p}</b></li>)}</ul>
          <dl className="rqv-dl">
            <div><dt>Reason</dt><dd className="rv-pre">{d.clinical.indication.trim()}</dd></div>
            {d.clinical.question.trim() ? <div><dt>Question</dt><dd>{d.clinical.question.trim()}</dd></div> : null}
            {d.attachments.length ? <div><dt>Attached</dt><dd>{d.attachments.length} {d.attachments.length === 1 ? 'file' : 'files'}</dd></div> : null}
          </dl>
          {qs.length ? (
            <div className="rqv-safety" aria-label="Safety screening">
              {flagged.map((q) => <span key={q.id} className="flag"><Icon name="alert" size={14} />{q.text.replace(/\?$/, '')}: <b>{d.safety[q.id] === 'yes' ? 'yes' : 'not sure'}</b></span>)}
              {clear.map((q) => <span key={q.id}><Icon name="check" size={14} />{q.text.replace(/\?$/, '')}: no</span>)}
            </div>
          ) : null}
          {d.safetyNote.trim() ? <p className="rqv-line">{d.safetyNote.trim()}</p> : null}
        </section>

        {pages.includes('centre') ? (
          <section className="rqv-sec">
            <div className="rqv-sec-h"><h2>Centre</h2><Edit to={booked ? 'facility' : 'centre'} what="centre" /></div>
            {booked ? (
              <div className="rqv-centre">
                <p className="rqv-strong">{booked.name}</p>
                <p className="rqv-line tnum">{slotLabel(booked.slot!)} · {naira(booked.price)}, paid by {first}</p>
                {booked.services && booked.services.length > 1 ? (
                  <ul className="price-lines">{booked.services.map((x) => <li key={`${x.serviceId}${x.bodyPart}`}><span>{x.bodyPart ?? x.name}</span><span className="tnum">{naira(x.price)}</span></li>)}</ul>
                ) : null}
                {booked.instantBooking === false ? <p className="rqv-line muted">The centre confirms the booking, usually within a day. {first} pays once it does.</p> : null}
              </div>
            ) : <p className="rqv-line">{first} chooses a centre and time from the link.</p>}
          </section>
        ) : null}

        <footer className="rqv-sign">
          <span className="rqv-k">Referring doctor</span>
          {drawnSig ? <><img className="rqv-sig-img" src={drawnSig} alt={`Signature of ${sig}`} /><p className="rqv-line"><b>{sig}</b></p></>
            : sig ? <p className="rqv-sig">{sig}</p> : <p className="rqv-line">Add your name in Profile to sign.</p>}
          <p className="rqv-line">Signed electronically when you send · {today}{lic ? ` · Licence ${lic}` : ''}</p>
          {licence !== 'verified' && features.phase3Api ? <p className="rqv-line rqv-warn"><Icon name="shield" size={14} />Licence not verified yet. <Link to="/profile/licence">Add it</Link></p> : null}
        </footer>
      </article>

      {s.caregiverOn ? (
        <section className="sub-section" aria-labelledby="cg-h">
          <div className="sub-head">
            <h2 id="cg-h">{minor ? 'Parent or guardian' : 'Family member or carer'}</h2>
            <button type="button" className="link-btn" onClick={() => set({ caregiverOn: false })}>Remove</button>
          </div>
          <div className="sub-body">
            <TextField label="Name" value={s.caregiver.name} onChange={(e) => setCg({ name: e.target.value })} error={errors['caregiver.name']} autoComplete="off" />
            <PhoneField label="Phone" dial="+234" value={s.caregiver.phone} onChange={(v) => setCg({ phone: v })} error={errors['caregiver.phone']} />
            <div className={cx('field', errors['caregiver.relationship'] && 'field-error')}>
              <label htmlFor="cg-rel">Relationship</label>
              <select id="cg-rel" className="select" value={s.caregiver.relationship} onChange={(e) => setCg({ relationship: e.target.value })} aria-invalid={errors['caregiver.relationship'] ? true : undefined}>
                <option value="">Choose</option>
                {(minor ? ['Parent', 'Guardian', 'Relative'] : RELATIONS).map((r) => <option key={r}>{r}</option>)}
              </select>
              {errors['caregiver.relationship'] ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errors['caregiver.relationship']}</p> : null}
            </div>
          </div>
        </section>
      ) : (
        <button type="button" className="link-btn add-cg" onClick={() => set({ caregiverOn: true })}><Icon name="plus" size={16} />{minor ? 'Add a parent or guardian' : 'Add a family member or carer'}</button>
      )}

      {needsTerms ? (
        <Check checked={terms} onChange={setTerms} error={errors.terms}>
          I agree to the RefByResQ clinician terms and confirm I am the referring doctor.
        </Check>
      ) : null}
    </>
  );
}
