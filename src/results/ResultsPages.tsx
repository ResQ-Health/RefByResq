// Results inbox, one result, the urgent-result gate, notifications and their settings.
import { track } from '../lib/telemetry';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Notice, NoticeChannel, NoticeKind, NoticePrefs, ResultReport } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { describeProblem, safeServerMessage } from '../api/errors';
import { peek, useResource } from '../data/store';
import { useReferrals } from '../data/referrals';
import { features } from '../lib/features';
import { formatDate, formatRelative } from '../lib/format';
import { safeExternalUrl } from '../lib/safeUrl';
import { Avatar, Banner, Button, ButtonLink, Chip, EmptyState, ErrorState, List, ListRow, PageHeader, Segmented, Sheet, Skeleton, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { markNoticesRead, pendingCritical, safeNoticePath, upsertResult, useNotices, useResults } from './data';
import { pushState, turnPushOff, turnPushOn, type PushState } from '../pwa/push';
import { examLabel } from '../domain/status';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
const errText = (e: unknown) => (e instanceof ApiFailure && e.body?.message ? safeServerMessage(e.body.message) : describeProblem(e).detail);

/* =========================== Results inbox =========================== */
type Tab = 'review' | 'urgent' | 'all';

export function ResultsPage() {
  if (!features.resultsApi) return <ResultsWaiting />;
  return <ResultsInbox />;
}

function ResultsInbox() {
  const res = useResults();
  const [tab, setTab] = useState<Tab>('review');
  const list = res.data?.results ?? [];
  const shown = useMemo(() => list.filter((r) => (tab === 'review' ? !r.reviewedAt : tab === 'urgent' ? r.critical : true)), [list, tab]);
  const pending = pendingCritical(list);
  return (
    <>
      <PageHeader title="Results" />
      {pending.length ? (
        <Banner tone="danger" icon="alert" action={<ButtonLink size="sm" to={`/results/${encodeURIComponent(pending[0]!.id)}`}>Review</ButtonLink>}>
          {pending.length === 1 ? `Urgent result for ${pending[0]!.patientName} needs your acknowledgement.` : `${pending.length} urgent results need your acknowledgement.`}
        </Banner>
      ) : null}
      <Segmented<Tab> label="Show" value={tab} onChange={setTab} options={[
        { value: 'review', label: `To review${list.filter((r) => !r.reviewedAt).length ? ` ${list.filter((r) => !r.reviewedAt).length}` : ''}` },
        { value: 'urgent', label: 'Urgent' },
        { value: 'all', label: 'All' },
      ]} />
      <div className="gap-12" />
      {res.loading ? <><Skeleton h={72} r={16} /><Skeleton h={72} r={16} /></>
        : res.error && !res.data ? <div className="card"><ErrorState problem={describeProblem(res.error)} onRetry={res.reload} /></div>
        : shown.length ? (
          <List label="Results">
            {shown.map((r) => (
              <ListRow key={r.id} to={`/results/${encodeURIComponent(r.id)}`}
                leading={<Avatar name={r.patientName} tone={r.critical && !r.acknowledgedAt ? 'stopped' : r.reviewedAt ? 'neutral' : 'done'} />}
                title={<>{r.patientName}{!r.readAt ? <span className="unread-dot" aria-label="Unread" /> : null}</>}
                subtitle={`${r.scanLabel} · ${r.facilityName} · ${formatRelative(r.receivedAt)}`}
                trailing={r.critical && !r.acknowledgedAt ? <Chip tone="stopped" size="sm">Urgent</Chip> : r.reviewedAt ? <Chip size="sm">Reviewed</Chip> : <Chip tone="done" size="sm">New</Chip>} />
            ))}
          </List>
        ) : (
          <div className="card"><EmptyState icon="results" title={tab === 'review' ? 'All caught up' : tab === 'urgent' ? 'No urgent results' : 'No results yet'} body={tab === 'review' ? 'New results from centres appear here.' : undefined} /></div>
        )}
    </>
  );
}

/** Today's server has no reports: show which referrals the centre has reported on, honestly. */
function ResultsWaiting() {
  const refs = useReferrals();
  const ready = (refs.data ?? []).filter((r) => r.status === 'Report Ready');
  return (
    <>
      <PageHeader title="Results" />
      <Banner tone="neutral" icon="info">Reports open here once the ResQ server is updated. For now, ask the centre for the report.</Banner>
      {ready.length ? (
        <List label="Report ready at the centre">
          {ready.map((r) => <ListRow key={r.referralId} to={`/referrals/${encodeURIComponent(r.referralId)}`} leading={<Avatar name={r.patientName} tone="done" />} title={r.patientName} subtitle={`${examLabel(r)} · ${r.facilityName}`} trailing={<Chip tone="done" size="sm">Report ready</Chip>} />)}
        </List>
      ) : <div className="card"><EmptyState icon="results" title="No reports yet" /></div>}
    </>
  );
}

/* =========================== One result =========================== */
export function ResultPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const detail = useResource(features.resultsApi ? `result:${id}` : null, async (signal) => {
    const r = await api('GET /results/:id', { params: { id }, signal });
    upsertResult({ ...r.result });
    track('result_opened', { critical: r.result.critical });
    return { result: r.result, pdfUrl: r.pdfUrl, fetchedAt: Date.now() };
  }, 9 * 60_000);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [local, setLocal] = useState<ResultReport | null>(null);
  const r = local ?? detail.data?.result;

  if (!features.resultsApi) return <ResultsWaiting />;
  if (detail.loading) return <><PageHeader title="Result" back={{ to: '/results', label: 'Results' }} /><Skeleton h={180} r={20} /></>;
  if (!r) return <><PageHeader title="Result" back={{ to: '/results', label: 'Results' }} /><div className="card">{detail.error ? <ErrorState problem={describeProblem(detail.error)} onRetry={detail.reload} /> : <EmptyState icon="search" title="Result not found" />}</div></>;

  const apply = (next: ResultReport) => { setLocal(next); upsertResult(next); };
  const pendingAck = r.critical && !r.acknowledgedAt;

  const openPdf = async () => {
    // Signed links last 10 minutes: fetch a fresh one when this copy is older than 9.
    let url = detail.data?.pdfUrl;
    if (!url || Date.now() - (detail.data?.fetchedAt ?? 0) > 9 * 60_000) {
      await detail.reload();
      url = peek<{ pdfUrl?: string }>(`result:${id}`)?.pdfUrl;
    }
    const safe = url && (url.startsWith('blob:') ? url : safeExternalUrl(url));
    if (!safe) return toast({ tone: 'danger', title: 'Report file not ready', body: 'Try again in a moment.' });
    window.open(safe, '_blank', 'noopener,noreferrer');
  };

  const review = async () => {
    setBusy(true); setErr('');
    try { apply((await api('POST /results/:id/review', { params: { id: r.id }, body: {} })).result); track('result_reviewed'); toast({ tone: 'done', title: 'Marked as reviewed' }); }
    catch (e) { setErr(errText(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader back={{ to: '/results', label: 'Results' }} eyebrow={<span>{r.scanLabel} · {formatDate(r.receivedAt)}</span>} title={r.patientName}
        actions={<Button icon="download" onClick={() => void openPdf()}>Full report</Button>} />
      <div className="chip-row">
        {r.critical ? <Chip tone="stopped">Urgent finding</Chip> : null}
        {r.reviewedAt ? <Chip>Reviewed {formatRelative(r.reviewedAt)}</Chip> : null}
      </div>
      {err ? <Banner tone="danger" icon="alert">{err}</Banner> : null}
      {r.critical ? (
        <section className={cx('card critical-card', !pendingAck && 'done')} aria-labelledby="crit-h">
          <h2 id="crit-h"><Icon name="alert" size={18} />{pendingAck ? 'Urgent finding: acknowledge now' : 'Urgent finding acknowledged'}</h2>
          {r.criticalNote ? <p>{r.criticalNote}</p> : null}
          {pendingAck
            ? <Button variant="primary" size="lg" full onClick={() => setAck(true)}>Acknowledge</Button>
            : <p className="muted small">{formatRelative(r.acknowledgedAt)}{r.acknowledgeNote ? `: ${r.acknowledgeNote}` : ''}</p>}
        </section>
      ) : null}
      <section className="card detail-card" aria-labelledby="imp-h">
        <h2 id="imp-h">Impression</h2>
        <p className="impression">{r.impression}</p>
        <dl className="kv">
          <div><dt>Centre</dt><dd>{r.facilityName}</dd></div>
          {r.radiologist ? <div><dt>Reported by</dt><dd>{r.radiologist}</dd></div> : null}
          {r.examDate ? <div><dt>Scan date</dt><dd>{formatDate(r.examDate)}</dd></div> : null}
          <div><dt>Received</dt><dd>{formatRelative(r.receivedAt)}</dd></div>
        </dl>
        <button type="button" className="text-link as-btn" onClick={() => void openPdf()}>Open the full report (PDF)</button>
      </section>
      <div className="detail-actions">
        {!r.reviewedAt ? <Button full variant="primary" loading={busy} disabled={pendingAck} onClick={() => void review()}>{pendingAck ? 'Acknowledge first' : 'Mark as reviewed'}</Button> : null}
        <ButtonLink full variant="quiet" to={`/referrals/${encodeURIComponent(r.referralId)}`}>Open referral</ButtonLink>
      </div>
      <AckSheet open={ack} onClose={() => setAck(false)} r={r} onDone={(x) => { apply(x); toast({ tone: 'done', title: 'Acknowledged', body: 'Recorded with the time and your note.' }); }} />
    </>
  );
}

function AckSheet({ open, onClose, r, onDone }: { open: boolean; onClose: () => void; r: ResultReport; onDone: (r: ResultReport) => void }) {
  const [note, setNote] = useState('');
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    if (!read) return setErr('Confirm you have read the finding.');
    if (note.trim().length < 5) return setErr('Say what you will do, for example "Called patient, sent to A&E".');
    setBusy(true); setErr('');
    try {
      onDone((await api('POST /results/:id/acknowledge', { params: { id: r.id }, body: { note: note.trim().slice(0, 500) } })).result);
      track('critical_acknowledged', { minutes: Math.round((Date.now() - Date.parse(r.receivedAt)) / 60_000) });
      onClose();
    }
    catch (e) { setErr(errText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Acknowledge urgent finding" footer={<><Button onClick={onClose}>Back</Button><Button variant="primary" loading={busy} onClick={() => void go()}>Acknowledge</Button></>}>
      {err ? <Banner tone="danger" icon="alert">{err}</Banner> : null}
      <label className={cx('check-card', read && 'on')} style={{ marginBottom: 14 }}>
        <input type="checkbox" checked={read} onChange={(e) => { setRead(e.target.checked); setErr(''); }} />
        <span>I have read the urgent finding for {r.patientName}.</span>
      </label>
      <div className="field">
        <label htmlFor="ack-note">What will you do?</label>
        <textarea id="ack-note" rows={3} maxLength={500} value={note} onChange={(e) => { setNote(e.target.value); setErr(''); }} placeholder="Called patient, sent to emergency department" />
      </div>
    </Sheet>
  );
}


/* =========================== Notifications =========================== */
const KIND_ICON: Record<NoticeKind, Parameters<typeof Icon>[0]['name']> = {
  critical_result: 'alert', result_ready: 'results', paid: 'payments', booked: 'calendar', booking_changed: 'calendar', link_opened: 'share', licence: 'shield', system: 'info',
};

export function NotificationsPage() {
  const res = useNotices();
  const navigate = useNavigate();
  if (!features.resultsApi) return <><PageHeader title="Notifications" /><div className="card"><EmptyState icon="bell" title="Notifications arrive with the server update" body="Payments, bookings and results will show here as they happen." /></div></>;
  const items = res.data?.items ?? [];
  const open = (n: Notice) => {
    if (!n.read) markNoticesRead([n.id]);
    const p = safeNoticePath(n.path);
    if (p) navigate(p);
  };
  const today = new Date().toDateString();
  const groups = [
    { label: 'Today', items: items.filter((n) => new Date(n.at).toDateString() === today) },
    { label: 'Earlier', items: items.filter((n) => new Date(n.at).toDateString() !== today) },
  ].filter((g) => g.items.length);
  return (
    <>
      <PageHeader title="Notifications" actions={<>{res.data?.unread ? <Button variant="quiet" onClick={() => markNoticesRead('all')}>Mark all read</Button> : null}<ButtonLink to="/settings/notifications" icon="settings" variant="secondary">Settings</ButtonLink></>} />
      {res.loading ? <Skeleton h={200} r={20} />
        : res.error && !res.data ? <div className="card"><ErrorState problem={describeProblem(res.error)} onRetry={res.reload} /></div>
        : !items.length ? <div className="card"><EmptyState icon="bell" title="Nothing yet" body="Payments, bookings and results show here as they happen." /></div>
        : groups.map((g) => (
          <section key={g.label} className="day-group" aria-label={g.label}>
            <h2 className="day-label">{g.label}</h2>
            <List label={g.label}>
              {g.items.map((n) => (
                <ListRow key={n.id} onClick={() => open(n)}
                  leading={<span className={cx('notice-icon', `k-${n.kind}`)}><Icon name={KIND_ICON[n.kind] ?? 'info'} size={18} /></span>}
                  title={<span className={cx(!n.read && 'notice-unread')}>{n.title}</span>}
                  subtitle={[n.body, formatRelative(n.at)].filter(Boolean).join(' · ')}
                  trailing={!n.read ? <span className="unread-dot" aria-label="Unread" /> : undefined} chevron={Boolean(safeNoticePath(n.path))} />
              ))}
            </List>
          </section>
        ))}
    </>
  );
}

/* =========================== Notification settings =========================== */
const ROWS: [Exclude<NoticeKind, 'system'>, string][] = [
  ['critical_result', 'Urgent results'],
  ['result_ready', 'New results'],
  ['booking_changed', 'Centre declined, moved or did not answer'],
  ['paid', 'Patient paid'],
  ['booked', 'Booking confirmed or accepted by the centre'],
  ['link_opened', 'Patient opened the link'],
  ['licence', 'Licence review'],
];
const CH: [NoticeChannel, string][] = [['push', 'Push'], ['sms', 'Text'], ['email', 'Email']];

export function NotificationSettingsPage() {
  const toast = useToast();
  const res = useResource(features.resultsApi ? 'notice-prefs' : null, async (signal) => (await api('GET /notifications/preferences', { signal })).prefs);
  const [prefs, setPrefs] = useState<NoticePrefs | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (res.data && !prefs) setPrefs(res.data); }, [res.data, prefs]);
  useEffect(() => { void pushState().then(setPush).catch(() => setPush('unsupported')); }, []);

  const save = (next: NoticePrefs) => {
    const before = prefs;
    setPrefs(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api('PUT /notifications/preferences', { body: next }).then((r) => setPrefs(r.prefs)).catch((e) => { setPrefs(before); toast({ tone: 'danger', title: 'Not saved', body: errText(e) }); });
    }, 600);
  };

  const togglePush = async () => {
    setPushBusy(true);
    try { setPush(push === 'on' ? await turnPushOff() : await turnPushOn()); }
    catch (e) { toast({ tone: 'danger', title: 'Could not change push', body: errText(e) }); }
    finally { setPushBusy(false); }
  };

  return (
    <>
      <PageHeader title="Notification settings" back={{ to: '/notifications', label: 'Notifications' }} />
      {!features.resultsApi ? <div className="card"><EmptyState icon="bell" title="Arrives with the server update" /></div> : (
        <div className="narrow">
          <section className="card push-card" aria-labelledby="push-h">
            <h2 id="push-h">Push on this device</h2>
            <p className="muted">{push === 'on' ? 'On. Alerts never show patient names on the lock screen.'
              : push === 'blocked' ? 'Blocked in your browser settings. Allow notifications for this site, then come back.'
              : push === 'needs-install' ? 'On iPhone, add RefByResQ to your Home Screen first, then turn push on from the app.'
              : push === 'unsupported' ? 'Not available here. Open the installed app on your phone to turn it on.'
              : 'Get urgent results and updates the moment they happen.'}</p>
            {push === 'on' || push === 'off' ? <Button variant={push === 'on' ? 'secondary' : 'primary'} loading={pushBusy} onClick={() => void togglePush()}>{push === 'on' ? 'Turn off on this device' : 'Turn on push'}</Button> : null}
          </section>
          {!prefs ? <Skeleton h={300} r={20} /> : (
            <>
              <section className="card prefs-card" aria-labelledby="prefs-h">
                <h2 id="prefs-h">What reaches you</h2>
                <div className="prefs-grid" role="table" aria-label="Notification channels">
                  <div className="prefs-row prefs-head" role="row"><span role="columnheader">Event</span>{CH.map(([, l]) => <span key={l} role="columnheader">{l}</span>)}</div>
                  {ROWS.map(([k, label]) => (
                    <div key={k} className="prefs-row" role="row">
                      <span role="rowheader">{label}{k === 'critical_result' ? <small>Push and text always on</small> : null}</span>
                      {CH.map(([c, cl]) => {
                        const locked = k === 'critical_result' && c !== 'email';
                        return (
                          <span key={c} role="cell">
                            <label className="switch sm"><input type="checkbox" role="switch" aria-label={`${label}: ${cl}`} checked={prefs[k][c]} disabled={locked}
                              onChange={(e) => save({ ...prefs, [k]: { ...prefs[k], [c]: e.target.checked } })} /><span aria-hidden="true" /></label>
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
          <p className="muted small"><Link to="/settings">Back to settings</Link></p>
        </div>
      )}
    </>
  );
}
