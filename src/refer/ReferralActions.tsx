// What a doctor can do with a sent referral: follow its history, share the patient link, edit,
// cancel until the patient pays, refer again. Also the "sent" screen and the drafts list.
import { track } from '../lib/telemetry';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { LinkChannel, ReferralV3 } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { describeProblem, safeServerMessage } from '../api/errors';
import { upsertReferral, useReferrals, type Step } from '../data/referrals';
import { features } from '../lib/features';
import { formatDate, formatRelative, formatTime } from '../lib/format';
import { safeExternalUrl } from '../lib/safeUrl';
import { useSession } from '../session/session';
import { Avatar, Banner, Button, ButtonLink, EmptyState, IconButton, List, ListRow, Sheet, Skeleton, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { InstallNudge } from '../pwa/InstallCard';
import { deleteDraft, useDraftOwner, useDrafts } from './drafts';
import { awaitingCentre } from '../domain/status';
import { cancellable, draftTitle, editable, firstIncomplete, OPEN_REFERRAL, scanLabel, scanOf, type ReferDraft } from './model';
import { requireEmail } from '../lib/features';

const CH: Record<LinkChannel, string> = { sms: 'text message', whatsapp: 'WhatsApp', email: 'email' };
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');


/** "Sent by text message 2 hours ago · Opened yesterday · Expires in 6 days" */
export function linkSummary(r: ReferralV3, now = Date.now()): { line: string; opened: boolean; expired: boolean } | null {
  const l = r.link;
  if (!l?.sentAt) return null;
  const expired = Boolean(l.expiresAt && Date.parse(l.expiresAt) < now);
  const by = l.resendCount === 0 && l.channels.length > 1 ? l.channels.map((c) => CH[c]).join(' and ') : CH[l.lastChannel ?? l.channels[0] ?? 'sms'];
  const parts = [`Sent by ${by} ${formatRelative(l.sentAt, now)}`];
  if (l.openedAt) parts.push(`opened ${formatRelative(l.openedAt, now)}`);
  if (expired) parts.push('link expired');
  else if (l.expiresAt) {
    const days = Math.ceil((Date.parse(l.expiresAt) - now) / 86_400_000);
    parts.push(days <= 1 ? 'expires today' : `expires in ${days} days`);
  }
  return { line: parts.join(' · '), opened: Boolean(l.openedAt), expired };
}

/* ---------- patient link card on the detail page ---------- */
export function LinkCard({ r, onShare }: { r: ReferralV3; onShare: () => void }) {
  const link = safeExternalUrl(r.referralLink);
  const sum = linkSummary(r);
  const done = r.paymentStatus === 'Paid' || r.status === 'Cancelled';
  return (
    <section className="card detail-card link-card" aria-labelledby="link-h">
      <h2 id="link-h">Patient link</h2>
      <p className={cx('link-state', sum?.expired && 'warn')}>
        <Icon name={sum?.opened ? 'check' : sum?.expired ? 'alert' : 'share'} size={16} />
        {sum ? sum.line : r.patientEmail ? `Already sent to ${r.patientName.trim().split(/\s+/)[0]} by email.` : 'Not sent: no email on this referral. Share the link.'}
      </p>
      {!done ? (
        <div className="link-actions">
          <Button icon="share" onClick={onShare} disabled={!link}>Share link</Button>
        </div>
      ) : null}
    </section>
  );
}


/* ---------- actions row on the detail page ---------- */
export function ReferralActions({ r }: { r: ReferralV3 }) {
  const can = editable(r);
  return (
    <>
      <div className="detail-actions">
        <ButtonLink full icon="refresh" to={`/refer?again=${encodeURIComponent(r.referralId)}`}>Refer again</ButtonLink>
        {features.phase3Api && can ? <ButtonLink full icon="pen" to={`/refer?edit=${encodeURIComponent(r.referralId)}`}>Edit</ButtonLink> : null}
      </div>
      {features.accountApi ? <p className="help-line"><Link to={`/support/new?referral=${encodeURIComponent(r.referralId)}`}>Get help with this referral</Link></p> : null}
    </>
  );
}

/* ---------- referral history: each step with a plain line, and cancel until the patient pays ---------- */
export function ReferralHistory({ r, steps }: { r: ReferralV3; steps: Step[] }) {
  const [cancel, setCancel] = useState(false);
  const first = r.patientName.trim().split(/\s+/)[0] || 'the patient';
  const canCancel = features.phase3Api && cancellable(r);
  return (
    <section className="card detail-card dg-history" aria-labelledby="history-h">
      <h2 id="history-h">Referral history</h2>
      <ol className="history">
        {steps.map((s, i) => (
          <li key={s.label} className={cx('hstep', `hstep-${s.state}`)} aria-current={s.state === 'current' ? 'step' : undefined}>
            <span className="hstep-dot" aria-hidden="true">{s.state === 'done' ? <Icon name="check" size={14} /> : s.state === 'failed' ? <Icon name="close" size={14} /> : i + 1}</span>
            <div className="hstep-text">
              <b>{s.label}{s.note ? <span className="hstep-note"> · {s.note}</span> : null}</b>
              <p>{s.detail}</p>
              {s.at && s.state !== 'todo' ? <time dateTime={s.at}>{formatDate(s.at)}, {formatTime(s.at)}</time> : null}
              <span className="visually-hidden">{s.state === 'done' ? 'Done' : s.state === 'current' ? 'In progress' : s.state === 'failed' ? 'Needs attention' : 'Not yet'}</span>
            </div>
          </li>
        ))}
      </ol>
      {canCancel ? (
        <div className="history-cancel">
          <p className="muted small">You can cancel until {first} pays. {hasBooking(r) ? 'The booking is cancelled too.' : 'The link stops working.'}</p>
          <Button variant="quiet" className="danger-text" onClick={() => setCancel(true)}>Cancel referral</Button>
        </div>
      ) : null}
      {features.phase3Api ? <CancelSheet open={cancel} onClose={() => setCancel(false)} r={r} /> : null}
    </section>
  );
}
const hasBooking = (r: ReferralV3) => Boolean(r.facilityName && r.facilityName !== OPEN_REFERRAL && r.slot?.date);

const REASONS = ['Patient no longer needs it', 'Wrong details', 'Patient going elsewhere', 'Sent by mistake', 'Other'];

function CancelSheet({ open, onClose, r }: { open: boolean; onClose: () => void; r: ReferralV3 }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const text = reason === 'Other' ? other.trim() : reason;
  const go = async () => {
    if (!text) return setErr(reason === 'Other' ? 'Say why.' : 'Choose a reason.');
    setBusy(true);
    setErr('');
    try {
      const res = await api('POST /referrals/:id/cancel', { params: { id: r.referralId }, body: { reason: text.slice(0, 200) } });
      upsertReferral(res.referral);
      track('referral_cancelled');
      toast({ tone: 'neutral', title: 'Referral cancelled', body: hasBooking(r) ? 'The booking is cancelled and the link no longer works.' : 'The link no longer works for the patient.' });
      onClose();
    } catch (e) {
      setErr(e instanceof ApiFailure && e.body?.message ? safeServerMessage(e.body.message) : describeProblem(e).detail);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Cancel this referral?"
      footer={<><Button onClick={onClose}>Keep it</Button><Button variant="danger" loading={busy} onClick={() => void go()}>Cancel referral</Button></>}>
      <p className="muted">{hasBooking(r) ? `The booking at ${r.facilityName} is cancelled and ` : ''}{r.patientName} will not be able to {hasBooking(r) ? 'pay' : 'book'} with this link. We let {r.patientName.trim().split(/\s+/)[0]} know. This cannot be undone.</p>
      {err ? <Banner tone="danger" icon="alert">{err}</Banner> : null}
      <div className="reason-list" role="radiogroup" aria-label="Reason">
        {REASONS.map((x) => (
          <label key={x} className={cx('reason', reason === x && 'on')}>
            <input type="radio" name="cancel-reason" checked={reason === x} onChange={() => { setReason(x); setErr(''); }} />
            <span>{x}</span>
          </label>
        ))}
      </div>
      {reason === 'Other' ? <textarea className="plain-textarea" aria-label="Reason" rows={2} maxLength={200} value={other} onChange={(e) => setOther(e.target.value)} /> : null}
    </Sheet>
  );
}

/* ---------- sent ---------- */
export function SentPage() {
  const { id = '' } = useParams();
  const refs = useReferrals();
  const r = refs.data?.find((x) => x.referralId === id) as ReferralV3 | undefined;
  if (!r) return <div className="sent">{refs.loading ? <Skeleton h={200} /> : <EmptyState icon="search" title="Referral not found" action={<ButtonLink to="/referrals" variant="primary">See your referrals</ButtonLink>} />}</div>;
  const first = r.patientName.trim().split(/\s+/)[0] || 'Your patient';
  const ch = r.link?.channels?.length ? r.link.channels : r.patientEmail ? (['email'] as LinkChannel[]) : [];
  const booked = hasBooking(r);
  const waiting = awaitingCentre(r);
  return (
    <div className="sent">
      <div className="sent-mark" aria-hidden="true"><Icon name="check" size={40} /></div>
      <h1 tabIndex={-1}>Referral sent</h1>
      {waiting ? (
        <>
          <p className="sent-sub">Waiting for the centre to accept. {first} has been notified{ch.length ? '' : ': share the link too'}.</p>
          <p className="sent-note">{first} can pay once the centre accepts. We'll let you know.</p>
        </>
      ) : booked ? (
        <>
          <p className="sent-sub">Booking confirmed. {first} has been notified{ch.length ? '' : ': share the link too'}.</p>
          <p className="sent-note">{first} pays from the link. Each step shows on the referral.</p>
        </>
      ) : (
        <>
          <p className="sent-sub">{first} has been notified{ch.length ? '' : ': share the link too'}.</p>
          <p className="sent-note">{first} chooses a centre and pays from the link.</p>
        </>
      )}
      <div className="sent-card card">
        <b>{r.patientName}</b>
        <span>{scanLabel(scanOf(r))}</span>
        <span className="tnum muted">{r.referralId}</span>
      </div>
      <div className="sent-actions">
        <ButtonLink to={`/referrals/${encodeURIComponent(r.referralId)}`} variant="primary" size="lg" full>View referral</ButtonLink>
        <ButtonLink to={`/referrals/${encodeURIComponent(r.referralId)}/print`} size="lg" full icon="print">Requisition</ButtonLink>
        <ButtonLink to="/refer" variant="quiet" full icon="plus">Refer another patient</ButtonLink>
      </div>
      <InstallNudge moment="first-referral" />
    </div>
  );
}

/* ---------- drafts ---------- */
export function DraftsList() {
  const { user } = useSession();
  useDraftOwner(user?.email);
  const drafts = useDrafts().filter((d) => d.mode !== 'edit');
  const [confirm, setConfirm] = useState<ReferDraft | null>(null);
  if (!drafts.length) return <div className="card"><EmptyState icon="referrals" title="No drafts" body="Referrals you start and do not send stay here." /></div>;
  return (
    <>
      <List label="Drafts">
        {drafts.map((d) => {
          const t = draftTitle(d);
          return (
            <ListRow key={d.id} leading={<Avatar name={t.title === 'Unnamed patient' ? undefined : t.title} icon={t.title === 'Unnamed patient' ? 'referrals' : undefined} />}
              title={t.title} subtitle={`${t.sub} · ${formatRelative(d.updatedAt)}`}
              to={`/refer/${d.id}/${firstIncomplete(d, { requireEmail })}`}
              aside={<IconButton icon="close" label={`Delete draft for ${t.title}`} className="icon-btn-sm" onClick={() => setConfirm(d)} />} />
          );
        })}
      </List>
      <Sheet open={Boolean(confirm)} onClose={() => setConfirm(null)} title="Delete this draft?"
        footer={<><Button onClick={() => setConfirm(null)}>Keep</Button><Button variant="danger" onClick={() => { if (confirm) deleteDraft(confirm.id); setConfirm(null); }}>Delete</Button></>}>
        <p className="muted">{confirm ? draftTitle(confirm).title : ''}. This cannot be undone.</p>
      </Sheet>
    </>
  );
}

/** One line on Home when a referral was left unfinished. */
/** The unfinished-referral item for Home's "Things to do" card. */
export function useDraftTodo(): { key: string; title: string; to: string } | null {
  const { user } = useSession();
  useDraftOwner(user?.email);
  const drafts = useDrafts().filter((d) => d.mode !== 'edit');
  if (!drafts.length) return null;
  const d = drafts[0]!;
  return drafts.length === 1
    ? { key: `draft:${d.id}`, title: `Finish the referral for ${draftTitle(d).title}`, to: `/refer/${d.id}/${firstIncomplete(d, { requireEmail })}` }
    : { key: `drafts:${drafts.length}`, title: `${drafts.length} unfinished referrals`, to: '/referrals?tab=drafts' };
}

export function DraftNudge() {
  const { user } = useSession();
  useDraftOwner(user?.email);
  const drafts = useDrafts().filter((d) => d.mode !== 'edit');
  if (!drafts.length) return null;
  const d = drafts[0]!;
  return (
    <Link to={drafts.length === 1 ? `/refer/${d.id}/${firstIncomplete(d, { requireEmail })}` : '/referrals?tab=drafts'} className="nudge card">
      <Icon name="referrals" size={20} />
      <span><b>{drafts.length === 1 ? `Finish referral for ${draftTitle(d).title}` : `${drafts.length} unfinished referrals`}</b></span>
      <Icon name="chevronRight" size={18} />
    </Link>
  );
}
