// Support: answers first, then ways to reach ResQ, then a problem report tied to a referral.
import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { SupportTicket, TicketCategory } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { describeProblem, safeServerMessage } from '../api/errors';
import { peek, setData, useResource } from '../data/store';
import { useReferrals } from '../data/referrals';
import { env } from '../lib/env';
import { features } from '../lib/features';
import { formatRelative } from '../lib/format';
import { routeOf, track } from '../lib/telemetry';
import { Banner, Button, ButtonLink, Chip, List, ListRow, PageHeader, TextField, useToast } from '../ui/components';
import { FormActions } from '../ui/forms';
import { Icon } from '../ui/Icon';

/** Answers that match what the app does today. Keep them in step with the screens. */
const FAQ: { q: string; a: string; tags: string }[] = [
  { q: 'How does my patient book and pay?', a: 'They get a link by text, WhatsApp or email. It opens the ResQ patient app, where they choose a centre and time (unless you booked one) and pay with Paystack. You see the payment here as soon as it clears.', tags: 'link pay paystack book patient' },
  { q: 'My patient did not get the link.', a: 'We send the link by text and email automatically. Open the referral and use Share link to send it from your own WhatsApp or messages. Check the phone number on the referral. A new send renews the link for 7 days.', tags: 'link resend whatsapp sms not received' },
  { q: 'Can I change a referral after sending it?', a: 'Yes, until the patient books or pays: open the referral and choose Edit. After that, cancel it and refer again, or contact us.', tags: 'edit change cancel mistake' },
  { q: 'A centre declined or moved the booking.', a: 'You see it on the referral and in Needs you. Choose Book another to pick a new centre and time; the patient keeps the same link.', tags: 'declined moved rescheduled centre' },
  { q: 'What happens with an urgent result?', a: 'It covers the screen until you open it. Acknowledge it and note what you will do. ResQ is told if it waits too long.', tags: 'urgent critical result acknowledge' },
  { q: 'Why is my licence "in review"?', a: 'ResQ checks every licence before it shows as verified on your requisitions. Upload a clear photo or PDF from Profile.', tags: 'licence mdcn verify review' },
  { q: 'I lost my phone or used a shared computer.', a: 'Go to Settings, Devices and sign it out. Anyone using it would need a new code to get back in.', tags: 'lost phone security devices sign out' },
  { q: 'Is patient information safe on this device?', a: 'Patient details hide after a few minutes idle, and signing out wipes drafts and saved details from the device. Notifications on the lock screen never name a patient.', tags: 'privacy safe data lock' },
];

const CATS: { value: TicketCategory; label: string }[] = [
  { value: 'referral', label: 'A referral' }, { value: 'booking', label: 'Booking or centre' }, { value: 'payment', label: 'Payment' },
  { value: 'result', label: 'A result' }, { value: 'account', label: 'My account' }, { value: 'app', label: 'The app' }, { value: 'other', label: 'Something else' },
];
const STATUS: Record<SupportTicket['status'], { label: string; tone: 'progress' | 'stopped' | 'done' }> = {
  open: { label: 'Open', tone: 'progress' }, waiting_on_you: { label: 'Needs your reply', tone: 'stopped' }, resolved: { label: 'Resolved', tone: 'done' },
};

export function SupportPage() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const tickets = useResource(features.accountApi ? 'tickets' : null, async (signal) => (await api('GET /support/tickets', { signal })).tickets);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return FAQ.map((f, i) => ({ f, i })).filter(({ f }) => !s || `${f.q} ${f.a} ${f.tags}`.toLowerCase().includes(s));
  }, [q]);
  const wa = env.supportWhatsApp.replace(/[^\d]/g, '');
  const contacts = [
    wa ? { href: `https://wa.me/${wa}`, label: 'WhatsApp', icon: 'share' as const, ext: true } : null,
    env.supportPhone ? { href: `tel:${env.supportPhone.replace(/[^\d+]/g, '')}`, label: `Call ${env.supportPhone}`, icon: 'bell' as const, ext: false } : null,
    env.supportEmail ? { href: `mailto:${env.supportEmail}`, label: env.supportEmail, icon: 'help' as const, ext: false } : null,
  ].filter(Boolean) as { href: string; label: string; icon: 'share' | 'bell' | 'help'; ext: boolean }[];

  return (
    <>
      <PageHeader title="Support" actions={features.accountApi ? <ButtonLink to="/support/new" variant="primary" icon="plus" className="hide-phone">Report a problem</ButtonLink> : undefined} />
      <div className="search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Search answers" aria-label="Search answers" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>
      <section className="faq card" aria-label="Answers">
        {shown.map(({ f, i }) => (
          <details key={i} open={open === i} onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setOpen(i); else if (open === i) setOpen(null); }}>
            <summary>{f.q}<Icon name="chevronRight" size={18} /></summary>
            <p>{f.a}</p>
          </details>
        ))}
        {!shown.length ? <p className="muted pick-empty">No answer matches. Report the problem below and the team will help.</p> : null}
      </section>
      <section className="settings-group" aria-labelledby="contact-h">
        <h2 id="contact-h" className="section-title">Talk to ResQ</h2>
        <div className="contact-grid">
          {contacts.map((c) => <a key={c.label} className="share-btn" href={c.href} {...(c.ext ? { target: '_blank', rel: 'noopener noreferrer' } : {})}><Icon name={c.icon} />{c.label}</a>)}
          {features.accountApi ? <ButtonLink to="/support/new" variant="primary" icon="plus">Report a problem</ButtonLink> : null}
        </div>
        {!contacts.length && !features.accountApi ? <Banner tone="neutral" icon="info">Support contacts are being set up. Ask your ResQ contact for now.</Banner> : null}
      </section>
      {features.accountApi && tickets.data?.length ? (
        <section className="settings-group" aria-labelledby="t-h">
          <h2 id="t-h" className="section-title">Your requests</h2>
          <List label="Your requests">
            {tickets.data.map((t) => (
              <ListRow key={t.id} title={t.subject} subtitle={`${t.id} · ${CATS.find((c) => c.value === t.category)?.label ?? t.category} · ${formatRelative(t.updatedAt)}`} trailing={<Chip tone={STATUS[t.status].tone} size="sm">{STATUS[t.status].label}</Chip>} />
            ))}
          </List>
        </section>
      ) : null}
    </>
  );
}

export function NewTicketPage() {
  const [params] = useSearchParams();
  const refs = useReferrals();
  const navigate = useNavigate();
  const toast = useToast();
  const fromRef = params.get('referral') ?? '';
  const [category, setCategory] = useState<TicketCategory>(fromRef ? 'referral' : 'app');
  const [referralId, setReferralId] = useState(fromRef);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const needsRef = ['referral', 'booking', 'payment', 'result'].includes(category);
  const recent = (refs.data ?? []).slice(0, 30);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (subject.trim().length < 4) errs.subject = 'Give it a short title.';
    if (message.trim().length < 10) errs.message = 'Tell us what happened and what you expected.';
    if (message.length > 2000) errs.message = 'Keep it under 2,000 characters.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const r = await api('POST /support/tickets', { body: {
        category, subject: subject.trim().slice(0, 120), message: message.trim(),
        ...(needsRef && referralId ? { referralId } : {}),
        app: { version: env.version, device: navigator.userAgent.slice(0, 160), route: routeOf(location.pathname) },
      } });
      track('support_ticket', { category });
      setData('tickets', [r.ticket, ...(peek<SupportTicket[]>('tickets') ?? [])]);
      toast({ tone: 'done', title: `Sent: ${r.ticket.id}`, body: 'The team replies by email, usually the same working day.' });
      navigate('/support');
    } catch (e2) {
      setErrors({ form: e2 instanceof ApiFailure && e2.body?.message ? safeServerMessage(e2.body.message) : describeProblem(e2).detail });
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Report a problem" back={{ to: '/support', label: 'Support' }} />
      <form className="narrow stack-form" onSubmit={(e) => void submit(e)} noValidate>
        {!features.accountApi ? <Banner tone="neutral" icon="info">This arrives when the ResQ server is updated.</Banner> : null}
        {errors.form ? <Banner tone="danger" icon="alert">{errors.form}</Banner> : null}
        <div className="field">
          <label htmlFor="t-cat">What is it about?</label>
          <select id="t-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value as TicketCategory)}>{CATS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
        </div>
        {needsRef ? (
          <div className="field">
            <label htmlFor="t-ref">Which referral? <span className="optional">(optional)</span></label>
            <select id="t-ref" className="select" value={referralId} onChange={(e) => setReferralId(e.target.value)}>
              <option value="">None</option>
              {recent.map((r) => <option key={r.referralId} value={r.referralId}>{r.patientName} · {r.referralId}</option>)}
            </select>
          </div>
        ) : null}
        <TextField label="Title" value={subject} maxLength={120} onChange={(e) => { setSubject(e.target.value); setErrors((x) => ({ ...x, subject: '' })); }} error={errors.subject} />
        <div className={`field${errors.message ? ' field-error' : ''}`}>
          <label htmlFor="t-msg">What happened?</label>
          <textarea id="t-msg" rows={6} maxLength={2000} value={message} onChange={(e) => { setMessage(e.target.value); setErrors((x) => ({ ...x, message: '' })); }} aria-invalid={errors.message ? true : undefined} />
          {errors.message ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errors.message}</p> : <p className="field-hint">Avoid clinical details here; we can see the referral you pick.</p>}
        </div>
        <p className="muted small">We also send the app version and your device type, to help us find the problem.</p>
        <FormActions>
          <Button variant="secondary" onClick={() => navigate('/support')}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!features.accountApi}>Send to ResQ</Button>
        </FormActions>
      </form>
    </>
  );
}

