import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ClinicianAppointment, Referral } from '../contract/contract';
import { useSession } from '../session/session';
import { useAppointments, useReferrals, usePatients, attentionList, groupAppointments, liveAppointments, journey, lagosYmd, dayLabel, time, type PatientSummary, type DayGroup } from '../data/referrals';
import { bookingState, paymentState, deliveryState, examLabel, hasCentre, type Tone } from '../domain/status';
import { cleanLicence, missingProfile } from '../domain/profile';
import { describeProblem } from '../api/errors';
import { Avatar, Banner, Button, ButtonLink, Chip, EmptyState, ErrorState, IconButton, List, ListRow, PageHeader, Segmented, Sheet, Skeleton, StateChip, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { InstallCard } from '../pwa/InstallCard';
import { doctorShortName, formatDate, formatLongDay, formatNaira, formatPhone, formatRelative, greeting } from '../lib/format';
import { safeExternalUrl } from '../lib/safeUrl';
import type { ReferralV3 } from '../contract/contract';
import { useDraftTodo, DraftsList, LinkCard, ReferralActions, ReferralHistory } from '../refer/ReferralActions';
import { useNotices, useResults } from '../results/data';
import { eventView, lastEvent, mapsUrl } from '../book/model';
import { features } from '../lib/features';
import { safePhotoUrl } from '../lib/photo';
import { signatureName } from '../domain/profile';
import { useDraftOwner, useDrafts } from '../refer/drafts';
import { SAFETY, scanOf } from '../refer/model';
import type { SafetyQuestionId } from '../contract/contract';
import { LICENCE_LABEL, safeImage } from './credentials';
import type { LicenceStatus } from '../contract/contract';
import './appointments.css';
import './requisition.css';
import '../ui/signature.css';

const toneOf = (r: Referral): Tone => {
  const b = bookingState(r);
  if (b.tone === 'stopped') return 'stopped';
  const p = paymentState(r);
  if (p.tone === 'done') return 'done';
  return b.tone === 'neutral' ? 'neutral' : 'progress';
};

/* ---------- shared bits ---------- */
function LoadingList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="list" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="row" style={{ cursor: 'default' }}>
          <Skeleton w={42} h={42} r={42} />
          <span className="row-text" style={{ gap: 8 }}><Skeleton w="55%" h={14} /><Skeleton w="35%" h={12} /></span>
        </div>
      ))}
    </div>
  );
}

function SectionHead({ title, to, link }: { title: string; to?: string; link?: string }) {
  return (
    <div className="sec-head">
      <h2>{title}</h2>
      {to ? <Link to={to}>{link ?? 'See all'}</Link> : null}
    </div>
  );
}

function ageFrom(dob: string): number | null {
  const s = (dob ?? '').trim();
  let d: Date | null = null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) d = new Date(s.slice(0, 10) + 'T12:00:00');
  else if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) {
    const [a, b, y] = s.split('/').map(Number) as [number, number, number];
    // The old app stored DD/MM/YYYY and the server sometimes MM/DD/YYYY; only trust unambiguous dates.
    d = a > 12 ? new Date(y, b - 1, a) : b > 12 ? new Date(y, a - 1, b) : null;
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  if (now < new Date(now.getFullYear(), d.getMonth(), d.getDate())) age--;
  return age >= 0 && age < 130 ? age : null;
}

function ReferralRow({ r, trailing }: { r: Referral; trailing?: ReactNode }) {
  const centre = hasCentre(r) ? r.facilityName : 'Patient will choose';
  return (
    <ListRow
      to={`/referrals/${encodeURIComponent(r.referralId)}`}
      leading={<Avatar name={r.patientName} tone={toneOf(r)} />}
      title={r.patientName}
      subtitle={`${examLabel(r)} · ${centre}`}
      trailing={trailing ?? <StateChip state={paymentState(r).tone === 'done' ? paymentState(r) : bookingState(r)} size="sm" />}
      aside={<Link to={`/referrals/${encodeURIComponent(r.referralId)}/print`} className="row-act" aria-label={`Requisition for ${r.patientName}`} title="Requisition"><Icon name="report" size={18} /></Link>}
    />
  );
}

/* =================================== HOME =================================== */
type Todo = { key: string; icon: 'referrals' | 'results' | 'shield' | 'payments'; title: string; sub?: string; to: string };
const TODO_HIDDEN = 'rq_todo_hidden';
function hiddenTodos(): string[] {
  try { return JSON.parse(localStorage.getItem(TODO_HIDDEN) ?? '[]') as string[]; } catch { return []; }
}
/** Home's "Things to do": one item at a time, each can be closed. A closed item comes back only if it changes. */
function TodoCard({ items }: { items: Todo[] }) {
  const [hidden, setHidden] = useState<string[]>(hiddenTodos);
  const [i, setI] = useState(0);
  const open = items.filter((t) => !hidden.includes(t.key));
  if (!open.length) return null;
  const at = Math.min(i, open.length - 1);
  const t = open[at]!;
  const close = () => {
    const next = [...hidden, t.key].slice(-40);
    setHidden(next);
    try { localStorage.setItem(TODO_HIDDEN, JSON.stringify(next)); } catch { /* private mode: closes for this visit */ }
  };
  return (
    <section className="todo card" aria-label="Things to do" aria-live="polite">
      <Link to={t.to} className="todo-main">
        <span className="todo-ic"><Icon name={t.icon} size={20} /></span>
        <span className="todo-text"><b>{t.title}</b>{t.sub ? <span>{t.sub}</span> : null}</span>
        <Icon name="chevronRight" size={18} />
      </Link>
      <div className="todo-side">
        {open.length > 1 ? (
          <button type="button" className="todo-count" onClick={() => setI((at + 1) % open.length)} aria-label={`${at + 1} of ${open.length}, show the next thing to do`}>
            {at + 1} of {open.length}<Icon name="chevronRight" size={14} />
          </button>
        ) : null}
        <IconButton icon="close" label="Close this" className="icon-btn-sm" onClick={close} />
      </div>
    </section>
  );
}

export function HomePage() {
  const { user } = useSession();
  const refs = useReferrals();
  const appts = useAppointments();
  const navigate = useNavigate();
  const unreadNotices = useNotices().data?.unread ?? 0;
  const resultsRes = useResults();
  const toReview = (resultsRes.data?.results ?? []).filter((x) => !x.reviewedAt);
  const now = Date.now();

  const att = useMemo(() => attentionList(refs.data, now), [refs.data, now]);
  const monthStart = useMemo(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }, []);
  const list = refs.data ?? [];
  const thisMonth = list.filter((r) => time(r.createdAt) >= monthStart).length;
  const unpaid = list.filter((r) => hasCentre(r) && r.paymentStatus !== 'Paid' && r.status !== 'Expired').length;
  const booked = list.filter((r) => bookingState(r).tone === 'done').length;
  const reports = list.filter((r) => r.status === 'Report Ready');
  const patients = new Set(list.map((r) => (r.patientEmail || r.patientPhone || r.patientName).toLowerCase())).size;
  const groups = useMemo(() => groupAppointments(liveAppointments(appts.data, refs.data)), [appts.data, refs.data]);
  const index = useReferralIndex(refs.data);
  const next = groups.upcoming.flatMap((g) => g.items.map((a) => ({ a }))).slice(0, 3);
  const missing = missingProfile(user);
  const licence = cleanLicence(user?.licenseNumber);
  const licStatus: LicenceStatus = (user as { licenceStatus?: LicenceStatus } | null)?.licenceStatus ?? 'none';

  const breakdown = [
    { n: att.filter((a) => a.tone === 'progress').length, label: 'unpaid', plural: 'unpaid', c: '#42A8F7' },
    { n: att.filter((a) => a.tone === 'stopped').length, label: 'booking failed', plural: 'bookings failed', c: '#F998FF' },
    { n: att.filter((a) => a.tone === 'done').length, label: 'report ready', plural: 'reports ready', c: '#59EBE9' },
  ].filter((b) => b.n > 0);

  const firstTime = refs.data && refs.data.length === 0;
  const draftTodo = useDraftTodo();
  const todos: Todo[] = [];
  if (draftTodo) todos.push({ ...draftTodo, icon: 'referrals' });
  if (toReview.length) {
    todos.push({
      key: `results:${toReview.map((r) => r.id).sort().join(',')}`,
      icon: 'results',
      title: toReview.length === 1 ? `New result for ${toReview[0]!.patientName}` : `${toReview.length} results to review`,
      to: toReview.length === 1 ? `/results/${encodeURIComponent(toReview[0]!.id)}` : '/results',
    });
  }
  if (missing.length) {
    todos.push({ key: `profile:${missing.join(',')}`, icon: 'shield', title: missing.includes('licence') ? 'Add your licence number' : 'Finish your profile', sub: 'Centres need it on every requisition.', to: missing.includes('licence') && missing.length === 1 ? '/profile/licence' : '/profile/edit' });
  } else if (licence && licStatus !== 'verified') {
    todos.push({ key: `licence:${licStatus}`, icon: 'shield', title: `Licence ${LICENCE_LABEL[licStatus].text.toLowerCase()}`, to: '/profile/licence' });
  }

  return (
    <>
      {/* Phone header */}
      <header className="home-head show-phone">
        <Link to="/profile"><span aria-hidden="true"><Avatar name={user?.fullname} tone="progress" size={46} src={safePhotoUrl((user as { photoUrl?: string } | null)?.photoUrl)} /></span><span className="visually-hidden">Your profile</span></Link>
        <div className="home-hi"><span>{greeting()}</span><b className="display">{doctorShortName(user?.fullname)}</b></div>
        <IconButton icon="bell" label="Notifications" badge={unreadNotices || undefined} onClick={() => navigate('/notifications')} />
      </header>
      {/* Tablet and desktop header */}
      <PageHeader eyebrow={formatLongDay(new Date())} title={`${greeting()}, ${doctorShortName(user?.fullname)}`} actions={<><ButtonLink to="/referrals" variant="secondary">All referrals</ButtonLink><ButtonLink to="/refer" variant="primary" icon="plus">Refer a patient</ButtonLink></>} />

      <div className="home-top">
        <TodoCard items={todos} />
        <ButtonLink to="/refer" variant="primary" icon="plus" size="lg" full className="show-phone home-refer">Refer a patient</ButtonLink>
      </div>
      {refs.error && !refs.data ? <div className="card"><ErrorState problem={describeProblem(refs.error)} onRetry={refs.reload} /></div> : null}

      {firstTime ? (
        <section className="hero">
          <p className="hero-top">Get started</p>
          <p className="hero-title display">Refer your first patient</p>
          <p className="hero-sub">Choose the scan, pick a centre or let the patient choose, and send the link. About a minute.</p>
          <Link className="hero-btn" to="/refer">Refer a patient</Link>
          <div className="hero-strip" aria-hidden="true" />
        </section>
      ) : null}
      {firstTime ? <FirstUseGuide /> : null}
      {firstTime ? null : (
        <section className="hero" aria-label="Needs you today">
          <p className="hero-top">Needs you today</p>
          {refs.loading ? <Skeleton w={80} h={56} r={12} /> : (
            <div className="hero-row">
              <b className="hero-big tnum">{att.length}</b>
              {breakdown.length ? (
                <ul className="hero-mini">{breakdown.map((b) => <li key={b.label}><i style={{ background: b.c }} />{b.n} {b.n === 1 ? b.label : b.plural}</li>)}</ul>
              ) : <p className="hero-sub" style={{ margin: 0 }}>All clear. Nothing is waiting on you.</p>}
            </div>
          )}
          {att.length ? <Link className="hero-btn" to="/referrals?tab=attention">Review now</Link> : null}
          <div className="hero-strip" aria-hidden="true" />
        </section>
      )}

      <div className="stats" role="list" aria-label="This month">
        <Stat to="/referrals" icon="referrals" tone="neutral" n={thisMonth} label="This month" loading={refs.loading} />
        <Stat to="/referrals?tab=unpaid" icon="payments" tone="progress" n={unpaid} label="Unpaid" loading={refs.loading} />
        <Stat to="/appointments" icon="calendar" tone="done" n={booked} label="Booked" loading={refs.loading} />
        <Stat to="/patients" icon="patients" tone="stopped" n={patients} label="Patients" loading={refs.loading} />
      </div>

      <div className="home-grid">
        <div className="home-col">
          {att.length ? (
            <section aria-labelledby="needs">
              <SectionHead title="Needs you" to="/referrals?tab=attention" />
              <List label="Needs you">
                {att.slice(0, 5).map((a) => (
                  <ListRow key={a.referral.referralId} to={`/referrals/${encodeURIComponent(a.referral.referralId)}`}
                    leading={<Avatar name={a.referral.patientName} tone={a.tone} />}
                    title={a.referral.patientName} subtitle={examLabel(a.referral)}
                    trailing={<Chip tone={a.tone} size="sm">{a.reason}</Chip>} />
                ))}
              </List>
            </section>
          ) : null}
          {!firstTime ? (
            <section className="hide-phone" aria-labelledby="recent">
              <SectionHead title="Recent referrals" to="/referrals" link="View all" />
              {refs.loading ? <LoadingList rows={4} /> : <RecentTable refs={list.slice(0, 6)} />}
            </section>
          ) : null}
        </div>
        <div className="home-col">
          <section aria-labelledby="next">
            <SectionHead title="Up next" to="/appointments" />
            {appts.loading ? <LoadingList rows={2} /> : next.length ? (
              <List label="Up next">
                {next.map(({ a }) => <ApptRow key={a.id} a={a} referral={a.referralId ? index.get(a.referralId) : undefined} />)}
              </List>
            ) : <div className="card soft-empty"><Icon name="calendar" /><span>No scans booked yet.</span></div>}
          </section>
          {reports.length ? (
            <List label="Reports">
              <ListRow to="/referrals?tab=reports" leading={<Avatar icon="results" tone="done" />} title={`${reports.length} ${reports.length === 1 ? 'report' : 'reports'} ready`} subtitle={[...new Set(reports.map((r) => r.facilityName))].slice(0, 2).join(', ')} />
            </List>
          ) : null}
          <InstallCard />
        </div>
      </div>
    </>
  );
}

function Stat({ to, icon, tone, n, label, loading }: { to: string; icon: 'referrals' | 'payments' | 'calendar' | 'patients'; tone: Tone; n: number; label: string; loading: boolean }) {
  return (
    <Link to={to} className="stat" role="listitem">
      <Avatar icon={icon} tone={tone} size={36} />
      {loading ? <Skeleton w={36} h={28} /> : <b className="stat-n tnum">{n}</b>}
      <span>{label}</span>
    </Link>
  );
}

function RecentTable({ refs }: { refs: Referral[] }) {
  return (
    <div className="card table-card">
      <table className="t">
        <thead><tr><th scope="col" style={{ width: '32%' }}>Patient</th><th scope="col" style={{ width: '36%' }}>Examination</th><th scope="col" style={{ width: '16%' }}>Booking</th><th scope="col" style={{ width: '14%' }}>Payment</th><th scope="col" style={{ width: '2%' }}><span className="visually-hidden">Requisition</span></th></tr></thead>
        <tbody>
          {refs.map((r) => (
            <tr key={r.referralId}>
              <th scope="row"><Link to={`/referrals/${encodeURIComponent(r.referralId)}`} className="t-link">{r.patientName}</Link><span className="sub">{formatDate(r.createdAt)}</span></th>
              <td>{examLabel(r)}<span className="sub">{hasCentre(r) ? r.facilityName : 'Patient will choose'}</span></td>
              <td><StateChip state={bookingState(r)} prefix="Booking" size="sm" /></td>
              <td><StateChip state={paymentState(r)} prefix="Payment" size="sm" /></td>
              <td><Link to={`/referrals/${encodeURIComponent(r.referralId)}/print`} className="row-act" aria-label={`Requisition for ${r.patientName}`} title="Requisition"><Icon name="report" size={18} /></Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ApptRow({ a, referral }: { a: ClinicianAppointment; referral?: Referral }) {
  const t = (a.slot?.time || a.start_time || '').replace(/\s*([AP]M)$/i, ' $1');
  const [hm, ap] = t.split(' ');
  const ymd = (a.slot?.date || a.date || '').slice(0, 10);
  const today = lagosYmd(new Date());
  const sub = ymd && ymd !== today ? shortWeekday(ymd) : (ap ?? '');
  // The server lists any referral with a time, even when the booking never reached the centre.
  const failed = referral ? bookingState(referral).label === 'Booking failed' : false;
  const paid = String(referral?.paymentStatus ?? a.paymentStatus) === 'Paid';
  const scan = examLabel({ scanType: a.scanType, bodyPart: a.bodyPart ?? '', contrastOption: referral?.contrastOption ?? '' });
  return (
    <ListRow
      to={a.referralId ? `/referrals/${encodeURIComponent(a.referralId)}` : undefined}
      leading={<span className="time-block"><b>{hm || '—'}</b><span>{sub}</span></span>}
      title={a.patientName}
      subtitle={`${scan} · ${a.facilityName}`}
      trailing={failed ? <Chip tone="stopped" size="sm">Booking failed</Chip> : <Chip tone={paid ? 'done' : 'progress'} size="sm">{paid ? 'Paid' : 'Unpaid'}</Chip>}
    />
  );
}

function shortWeekday(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00+01:00`);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short' }).format(d);
}

function useReferralIndex(refs: Referral[] | undefined) {
  return useMemo(() => new Map((refs ?? []).map((r) => [r.referralId, r])), [refs]);
}

/** For a doctor with no referrals yet: how it works in three steps, and what to set up. */
function FirstUseGuide() {
  const { user } = useSession();
  const missing = missingProfile(user);
  const lic = (user as { licenceStatus?: LicenceStatus } | null)?.licenceStatus ?? 'none';
  const setup: [string, string, boolean][] = [
    ['Practice details', '/profile/edit', !missing.includes('practice') && !missing.includes('name')],
    ...(features.phase3Api ? [['Licence', '/profile/licence', lic === 'in_review' || lic === 'verified'] as [string, string, boolean]] : []),
  ];
  return (
    <section className="guide card" aria-labelledby="guide-h">
      <h2 id="guide-h">How it works</h2>
      <ol className="guide-steps">
        <li><b>Refer</b><span>Patient, scan and reason. Book a centre or let the patient choose.</span></li>
        <li><b>The patient books and pays</b><span>They get a link by text, WhatsApp or email. You see when they pay.</span></li>
        <li><b>You get the result here</b><span>Urgent findings come first and need your acknowledgement.</span></li>
      </ol>
      {setup.some(([, , done]) => !done) ? (
        <div className="guide-setup">
          <span className="kv-label">Before your first referral</span>
          <ul>
            {setup.map(([label, to, done]) => (
              <li key={label} className={done ? 'done' : ''}>
                <Icon name={done ? 'check' : 'chevronRight'} size={16} />
                {done ? <span>{label}</span> : <Link to={to}>{label}</Link>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/* =================================== REFERRALS =================================== */
type Tab = 'all' | 'attention' | 'unpaid' | 'booked' | 'reports' | 'drafts';
const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'attention', label: 'Needs you' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'booked', label: 'Booked' },
  { value: 'reports', label: 'Reports' },
  { value: 'drafts', label: 'Drafts' },
];


export function ReferralsPage() {
  const { user } = useSession();
  const refs = useReferrals();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.value === params.get('tab'))?.value ?? 'all') as Tab;
  // Search text stays in memory, not the address bar: it is often a patient's name.
  const [q, setQ] = useState('');
  useDraftOwner(user?.email);
  const drafts = useDrafts().filter((d) => d.mode !== 'edit');

  const filtered = useMemo(() => {
    const list = refs.data ?? [];
    const attIds = new Set(attentionList(list).map((a) => a.referral.referralId));
    const byTab = list.filter((r) => {
      switch (tab) {
        case 'attention': return attIds.has(r.referralId);
        case 'unpaid': return hasCentre(r) && r.paymentStatus !== 'Paid';
        case 'booked': return bookingState(r).tone === 'done';
        case 'reports': return r.status === 'Report Ready' || r.status === 'Completed';
        default: return true;
      }
    });
    const s = q.trim().toLowerCase();
    return s ? byTab.filter((r) => [r.patientName, r.referralId, r.scanType, r.bodyPart, r.facilityName].some((v) => (v ?? '').toLowerCase().includes(s))) : byTab;
  }, [refs.data, tab, q]);

  const grouped = useMemo(() => {
    const m = new Map<string, Referral[]>();
    for (const r of filtered) {
      const ymd = r.createdAt ? lagosYmd(new Date(r.createdAt)) : 'unknown';
      m.set(ymd, [...(m.get(ymd) ?? []), r]);
    }
    return [...m.entries()].map(([ymd, items]) => ({ ymd, label: ymd === 'unknown' ? 'Date unknown' : dayLabel(ymd), items }));
  }, [filtered]);

  return (
    <>
      <PageHeader title="Referrals" actions={<ButtonLink to="/refer" variant="primary" icon="plus">Refer a patient</ButtonLink>} />
      <div className="toolbar">
        <div className="search">
          <Icon name="search" size={18} />
          <input type="search" placeholder="Search name, scan, centre or ID" aria-label="Search referrals" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="search" />
        </div>
        <div className="tabs-scroll" role="tablist" aria-label="Filter referrals">
          {TABS.map((t) => (
            <button key={t.value} role="tab" aria-selected={tab === t.value} className={`pill${tab === t.value ? ' on' : ''}`} onClick={() => setParams(t.value === 'all' ? {} : { tab: t.value }, { replace: true })}>
              {t.label}{t.value === 'drafts' && drafts.length ? ` ${drafts.length}` : ''}
            </button>
          ))}
        </div>
      </div>
      {refs.refreshing ? <span className="visually-hidden" role="status">Updating</span> : null}

      {tab === 'drafts' ? (
        <DraftsList />
      ) : refs.loading ? <LoadingList rows={6} />
        : refs.error && !refs.data ? <div className="card"><ErrorState problem={describeProblem(refs.error)} onRetry={refs.reload} /></div>
        : (refs.data ?? []).length === 0 ? <div className="card"><EmptyState icon="referrals" title="No referrals yet" body="Refer your first patient. It takes about a minute." action={<ButtonLink to="/refer" variant="primary" icon="plus">Refer a patient</ButtonLink>} /></div>
        : filtered.length === 0 ? <div className="card"><EmptyState icon="search" title={q ? 'No matches' : 'Nothing here'} body={q ? 'Try a different name, scan or ID.' : 'No referrals in this list right now.'} action={q ? <Button onClick={() => setQ('')}>Clear search</Button> : undefined} /></div>
        : grouped.map((g) => (
          <section key={g.ymd} className="day-group" aria-label={g.label}>
            <h2 className="day-label">{g.label}</h2>
            <List label={g.label}>{g.items.map((r) => <ReferralRow key={r.referralId} r={r} />)}</List>
          </section>
        ))}
    </>
  );
}

/* =================================== REFERRAL DETAIL =================================== */
export function ReferralDetailPage() {
  const { id = '' } = useParams();
  const refs = useReferrals();
  const { user } = useSession();
  const [share, setShare] = useState(false);
  const navigate = useNavigate();
  const r = refs.data?.find((x) => x.referralId === id) as ReferralV3 | undefined;
  // Booking another centre goes through the referral flow, straight to Where and when.
  const rebook = () => navigate(`/refer?rebook=${encodeURIComponent(id)}`);

  if (refs.loading) return <><PageHeader title="Referral" back={{ to: '/referrals', label: 'Referrals' }} /><LoadingList rows={3} /></>;
  if (refs.error && !refs.data) return <><PageHeader title="Referral" back={{ to: '/referrals', label: 'Referrals' }} /><div className="card"><ErrorState problem={describeProblem(refs.error)} onRetry={refs.reload} /></div></>;
  if (!r) return <><PageHeader title="Referral not found" back={{ to: '/referrals', label: 'Referrals' }} /><div className="card"><EmptyState icon="search" title="We could not find this referral" body="It may belong to another account, or the link is wrong." action={<ButtonLink to="/referrals" variant="primary">See your referrals</ButtonLink>} /></div></>;

  const steps = journey(r);
  const booking = bookingState(r);
  const payment = paymentState(r);
  const delivery = deliveryState(r);
  const link = safeExternalUrl(r.referralLink);
  const age = ageFrom(r.patientDob);
  const failed = booking.label === 'Booking failed';
  const priority = r.priority && r.priority !== 'Routine' ? r.priority : null;
  const ev = lastEvent(r);
  const evView = eventView(ev);
  const canRebook = features.bookingApi && r.paymentStatus !== 'Paid' && r.status !== 'Cancelled';
  const cancelled = r.status === 'Cancelled';
  const parts = scanOf(r).bodyParts;
  const flags = Object.entries(r.safety ?? {}).filter(([, v]) => v && v !== 'no') as [SafetyQuestionId, string][];

  return (
    <>
      <PageHeader back={{ to: '/referrals', label: 'Referrals' }} eyebrow={<span className="tnum">{r.referralId} · {formatDate(r.createdAt)}</span>} title={r.patientName}
        actions={<><Button icon="share" className="hide-phone" onClick={() => setShare(true)} disabled={!link}>Share link</Button><ButtonLink to={`/referrals/${encodeURIComponent(r.referralId)}/print`} icon="report" variant={r.status === 'Completed' ? 'primary' : 'secondary'}>Requisition</ButtonLink></>} />
      <div className="chip-row">
        <StateChip state={booking} prefix="Booking" />
        <StateChip state={payment} prefix="Payment" />
        {delivery ? <StateChip state={delivery} prefix="Delivery" /> : null}
        {priority ? <Chip tone="stopped">{priority}</Chip> : null}
      </div>

      {cancelled ? <Banner tone="neutral" icon="info">Cancelled{r.cancelledAt ? ` ${formatRelative(r.cancelledAt)}` : ''}{r.cancelReason ? `: ${r.cancelReason}` : ''}. The patient link no longer works.</Banner> : null}
      {failed ? <Banner tone="danger" icon="alert" action={canRebook ? <Button size="sm" onClick={rebook}>Book again</Button> : undefined}>The booking did not reach {r.facilityName}. Your patient is not booked yet.{canRebook ? '' : ' Share the link so they can book directly, or contact support.'}</Banner> : null}
      {ev && evView && !cancelled && ev.type !== 'accepted' ? (
        <Banner tone={evView.tone === 'stopped' ? 'danger' : 'progress'} icon={evView.tone === 'stopped' ? 'alert' : 'calendar'}
          action={evView.needsRebook && canRebook ? <Button size="sm" onClick={rebook}>Book another</Button> : undefined}>
          {ev.type === 'rescheduled' ? `${r.facilityName} moved the appointment${ev.newSlot?.display ? ` to ${ev.newSlot.display}` : ''}.` : `${evView.label} ${formatRelative(ev.at)}.`}
          {ev.note ? ` ${ev.note}` : ''}
        </Banner>
      ) : null}



      <div className="detail-grid detail-arranged">
        <div className="dg-col">
        <section className="card detail-card dg-patient" aria-labelledby="patient">
          <div className="pt-head">
            <Avatar name={r.patientName} tone="progress" size={52} />
            <div>
              <h2 id="patient">{r.patientName}</h2>
              <p className="muted">{[r.patientGender, age !== null ? `${age} years` : '', r.patientDob ? `born ${formatDate(r.patientDob)}` : ''].filter(Boolean).join(' · ') || 'Patient'}</p>
            </div>
          </div>
          <ul className="pt-contacts">
            {r.patientPhone ? <li><Icon name="phone" size={18} /><span><small>Phone</small><b className="tnum">{formatPhone(r.patientPhone)}</b></span><a className="btn btn-secondary btn-sm" href={`tel:${r.patientPhone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${r.patientName}`}>Call</a></li> : null}
            {r.patientEmail ? <li><Icon name="mail" size={18} /><span><small>Email</small><b className="break">{r.patientEmail}</b></span></li> : null}
            {r.patientAddress ? <li><Icon name="pin" size={18} /><span><small>Address</small><b>{r.patientAddress}</b></span></li> : null}
            {r.caregiver ? <li><Icon name="user" size={18} /><span><small>{r.caregiver.relationship || 'Contact'}</small><b>{r.caregiver.name}{r.caregiver.phone ? ` · ${formatPhone(r.caregiver.phone)}` : ''}</b></span>{r.caregiver.phone ? <a className="btn btn-secondary btn-sm" href={`tel:${r.caregiver.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${r.caregiver.name}`}>Call</a> : null}</li> : null}
          </ul>
          {!r.patientPhone && !r.patientEmail ? <p className="muted small">No phone or email on file. Print the requisition and hand it to the patient.</p> : null}
        </section>

        <section className="card detail-card dg-exam" aria-labelledby="exam">
          <h2 id="exam">Examination</h2>
          <dl className="kv">
            <div><dt>Scan</dt><dd>{r.scanType}</dd></div>
            <div><dt>{parts.length > 1 ? 'Body parts' : 'Body part'}</dt><dd>{parts.length > 1 ? <ul className="scan-list">{parts.map((p) => <li key={p}>{p}</li>)}</ul> : parts[0] ?? r.bodyPart}</dd></div>
            <div><dt>Contrast</dt><dd>{r.contrastOption && r.contrastOption !== 'Not Specified' ? r.contrastOption : 'Not specified'}</dd></div>
            <div><dt>Priority</dt><dd>{r.priority || 'Routine'}</dd></div>
          </dl>
          {r.clinicalNote ? <div className="note"><span className="kv-label">Clinical information</span><p>{r.clinicalNote}</p></div> : null}
          {flags.length ? (
            <div className="note note-warn"><span className="kv-label">Safety</span>
              <ul>{flags.map(([k, v]) => <li key={k}>{SAFETY[k]?.text.replace(/\?$/, '') ?? k}: <b>{v === 'yes' ? 'yes' : 'not sure'}</b></li>)}</ul>
              {r.safetyNote ? <p>{r.safetyNote}</p> : null}
            </div>
          ) : null}
          {r.attachments?.length ? <p className="muted small">{r.attachments.length} {r.attachments.length === 1 ? 'file' : 'files'} attached</p> : null}
        </section>

        </div>
        <div className="dg-col">
        <ReferralHistory r={r} steps={steps} />
        <section className="card detail-card dg-centre" aria-labelledby="centre">
          <h2 id="centre">Centre and time</h2>
          {hasCentre(r) ? (
            <dl className="kv">
              <div><dt>Centre</dt><dd>{r.facilityName}</dd></div>
              {r.facilityAddress ? <div><dt>Address</dt><dd>{r.facilityAddress}</dd></div> : null}
              <div><dt>Time</dt><dd>{r.slot?.display || (r.slot?.date ? `${dayLabel(r.slot.date)}${r.slot.time ? ' at ' + r.slot.time : ''}` : 'To be confirmed')}</dd></div>
              <div><dt>Price</dt><dd>{formatNaira(r.facilityPrice)}</dd></div>
            </dl>
          ) : <p className="muted">The patient will choose a centre and time when they open the link.</p>}
          {hasCentre(r) && r.facilityAddress ? <a className="text-link" href={mapsUrl(r.facilityAddress, r.facilityName)} target="_blank" rel="noopener noreferrer">Directions</a> : null}
          {!hasCentre(r) && canRebook && !cancelled ? <Button icon="calendar" onClick={rebook}>Book a centre for the patient</Button> : null}
        </section>

        <section className="card detail-card dg-pay" aria-labelledby="pay">
          <h2 id="pay">Payment</h2>
          {payment.tone === 'done' ? (
            <dl className="kv">
              <div><dt>Status</dt><dd>Paid{r.paymentDetails?.paidAt ? ` on ${formatDate(r.paymentDetails.paidAt)}` : ''}</dd></div>
              {r.paymentDetails?.method ? <div><dt>Method</dt><dd>{r.paymentDetails.method}</dd></div> : null}
              {r.paymentDetails?.reference ? <div><dt>Reference</dt><dd className="tnum break">{r.paymentDetails.reference}</dd></div> : null}
            </dl>
          ) : <p className="muted">{failed || booking.tone === 'stopped' ? 'Payment starts once a centre booking is confirmed.' : hasCentre(r) ? `Waiting for the patient to pay ${formatNaira(r.facilityPrice)}. You will see it here once they do.` : 'Payment starts once the patient books a centre.'}</p>}
        </section>
        </div>
      </div>

      {!cancelled ? <div className="detail-grid detail-grid-one"><LinkCard r={r} onShare={() => setShare(true)} /></div> : null}
      <ReferralActions r={r} />

      <ShareSheet open={share} onClose={() => setShare(false)} referral={r} link={link} doctor={doctorShortName(user?.fullname)} />
    </>
  );
}

/** Share the patient link. The message never includes clinical details: it may be read on a shared phone. */
export function ShareSheet({ open, onClose, referral, link, doctor }: { open: boolean; onClose: () => void; referral: Referral; link: string | null; doctor: string }) {
  const toast = useToast();
  if (!link) return null;
  const first = referral.patientName.split(' ')[0] ?? '';
  const text = `Hello ${first}, ${doctor} has referred you for a scan with ResQ. Book${hasCentre(referral) ? ' and pay' : ', choose a centre and pay'} here: ${link}`;
  const enc = encodeURIComponent(text);
  // wa.me needs the full international number without +; Nigerian 0803… becomes 234803…
  const digits = referral.patientPhone.replace(/[^\d]/g, '');
  const phone = digits.startsWith('0') && digits.length === 11 ? '234' + digits.slice(1) : digits;
  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast({ tone: 'done', title: 'Link copied' });
    } catch {
      toast({ tone: 'danger', title: 'Could not copy', body: 'Press and hold the link to copy it.' });
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Share with patient">
      <p className="share-preview">{text}</p>
      <div className="share-grid">
        {canShare ? <button type="button" className="share-btn" onClick={() => { void navigator.share({ text }).catch(() => {}); }}><Icon name="share" />More options</button> : null}
        <a className="share-btn" href={`https://wa.me/${phone}?text=${enc}`} target="_blank" rel="noopener noreferrer"><Icon name="share" />WhatsApp</a>
        {referral.patientPhone ? <a className="share-btn" href={`sms:${referral.patientPhone.replace(/[^\d+]/g, '')}?&body=${enc}`}><Icon name="bell" />Text message</a> : null}
        {referral.patientEmail ? <a className="share-btn" href={`mailto:${referral.patientEmail}?subject=${encodeURIComponent('Your scan referral')}&body=${enc}`}><Icon name="help" />Email</a> : null}
        <button type="button" className="share-btn" onClick={() => void copy()}><Icon name="referrals" />Copy link</button>
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>The link opens the patient's booking page. Clinical details are not included in the message.</p>
    </Sheet>
  );
}

/* =================================== REQUEST FORM (print) =================================== */
export function RequisitionPage() {
  const { id = '' } = useParams();
  const refs = useReferrals();
  const { user } = useSession();
  const r = refs.data?.find((x) => x.referralId === id) as ReferralV3 | undefined;
  if (refs.loading) return <div className="solo"><Skeleton w={300} h={400} /></div>;
  if (!r) return <div className="solo"><EmptyState icon="search" title="Referral not found" action={<ButtonLink to="/referrals" variant="primary">See your referrals</ButtonLink>} /></div>;
  const age = ageFrom(r.patientDob);
  const creds = (user ?? {}) as { licenceStatus?: LicenceStatus; signatureUrl?: string };
  const sig = safeImage(creds.signatureUrl);
  const parts = scanOf(r).bodyParts;
  const cancelled = r.status === 'Cancelled';
  const answered = Object.entries(r.safety ?? {}).filter(([, v]) => v) as [SafetyQuestionId, string][];
  const sigName = signatureName(user?.fullname);
  const signedAt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(r.createdAt));
  return (
    <div className="req-page">
      <div className="req-tools no-print">
        <ButtonLink to={`/referrals/${encodeURIComponent(r.referralId)}`} variant="quiet" icon="chevronLeft">Back</ButtonLink>
        <span className="req-tools-r">
          <Button icon="print" onClick={() => window.print()}>Print</Button>
          <DownloadRequisition r={r} />
        </span>
      </div>
      {cancelled ? <div className="no-print req-cancel"><Banner tone="neutral" icon="info">This referral was cancelled. The form is marked as cancelled when printed.</Banner></div> : null}
      <article className={`req${cancelled ? ' req-cancelled' : ''}`} aria-label="Diagnostic request form">
        <header className="req-head">
          <div className="req-brand"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={36} height={36} /><div><b>Diagnostic request</b><span>RefByResQ · ResQ Health</span></div></div>
          <div className="req-id"><span>Referral</span><b className="tnum">{r.referralId}</b><span>{formatDate(r.createdAt)}</span></div>
        </header>
        <section><h2>Patient</h2><dl className="req-kv">
          <div><dt>Name</dt><dd>{r.patientName}</dd></div>
          <div><dt>Sex</dt><dd>{r.patientGender || '—'}</dd></div>
          <div><dt>Age</dt><dd>{age !== null ? `${age} years` : '—'}</dd></div>
          <div><dt>Phone</dt><dd>{r.patientPhone ? formatPhone(r.patientPhone) : '—'}</dd></div>
          {r.caregiver ? <div><dt>{r.caregiver.relationship || 'Contact'}</dt><dd>{r.caregiver.name}, {formatPhone(r.caregiver.phone)}</dd></div> : null}
        </dl></section>
        <section><h2>Examination requested</h2>
        {(
          <dl className="req-kv">
            <div><dt>Scan</dt><dd>{r.scanType}</dd></div>
            <div><dt>{parts.length > 1 ? 'Body parts' : 'Body part'}</dt><dd>{parts.length > 1 ? parts.join(', ') : parts[0] ?? r.bodyPart}</dd></div>
            <div><dt>Contrast</dt><dd>{r.contrastOption && r.contrastOption !== 'Not Specified' ? r.contrastOption : 'Not specified'}</dd></div>
          </dl>
        )}
        <dl className="req-kv"><div><dt>Priority</dt><dd>{r.priority || 'Routine'}</dd></div></dl>
        <dl className="req-note"><dt>Clinical information</dt><dd>{r.clinicalNote || '—'}</dd></dl>
        </section>
        {answered.length ? (
          <section><h2>Pre-examination safety screening</h2>
            <ul className="req-checks">
              {answered.map(([k, v]) => <li key={k} className={v === 'no' ? '' : 'flag'}><span aria-hidden="true">{v === 'no' ? '✓' : '!'}</span>{SAFETY[k]?.text.replace(/\?$/, '') ?? k}: <b>{v === 'yes' ? 'Yes' : v === 'unsure' ? 'Not sure' : 'No'}</b></li>)}
            </ul>
            {r.safetyNote ? <p className="req-small">{r.safetyNote}</p> : null}
          </section>
        ) : null}
        <section><h2>Centre</h2><dl className="req-kv">
          <div><dt>Centre</dt><dd>{hasCentre(r) ? r.facilityName : 'Patient to choose'}</dd></div>
          <div><dt>Appointment</dt><dd>{r.slot?.display || '—'}</dd></div>
        </dl></section>
        <section><h2>Referring doctor</h2><dl className="req-kv">
          <div><dt>Name</dt><dd>{user?.fullname ? `Dr ${user.fullname}` : '—'}</dd></div>
          <div><dt>Specialty</dt><dd>{user?.specialty || '—'}</dd></div>
          <div><dt>Practice</dt><dd>{user?.practiceName || '—'}</dd></div>
          <div><dt>Licence no.</dt><dd>{cleanLicence(user?.licenseNumber) || 'Not provided'}{cleanLicence(user?.licenseNumber) ? (creds.licenceStatus === 'verified' ? ' · verified by ResQ' : ' · not yet verified') : ''}</dd></div>
          <div><dt>Phone</dt><dd>{user?.phoneNumber ? formatPhone(user.phoneNumber) : '—'}</dd></div>
          <div><dt>Email</dt><dd>{user?.email}</dd></div>
        </dl>
        <div className="req-esign">
          <span className="req-esign-k">Authorised clinician signature</span>
          {sig ? <><img className="req-esign-img" src={sig} alt={`Signature of ${sigName}`} /><p className="req-small"><b>{sigName}</b></p></>
            : sigName ? <p className="req-esign-name">{sigName}</p> : <p className="req-small">No name on the profile</p>}
          <p className="req-esign-ok">Electronically signed</p>
          <p className="req-small tnum">{signedAt} WAT{cleanLicence(user?.licenseNumber) ? ` · Licence ${cleanLicence(user?.licenseNumber)}` : ''}</p>
        </div></section>
        <footer className="req-foot">Present this form at the centre with a photo ID. The patient can also book and pay with the link sent to them.</footer>
      </article>
    </div>
  );
}

/** Builds and downloads the requisition PDF (the PDF code loads only on tap). */
/** The drawn signature as a PNG data URL for the PDF; null (the name is used) if there is none or it cannot be read. */
async function imageAsDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!/^image\/(png|jpeg)$/.test(blob.type) || blob.size > 512 * 1024) return null;
    return await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(typeof fr.result === 'string' ? fr.result : null); fr.onerror = () => ok(null); fr.readAsDataURL(blob); });
  } catch { return null; }
}

export function DownloadRequisition({ r, label = 'Download PDF', variant = 'primary', full }: { r: ReferralV3; label?: string; variant?: 'primary' | 'secondary'; full?: boolean }) {
  const { user } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const { downloadRequisitionPdf } = await import('../lib/requisitionPdf');
      const creds = (user ?? {}) as { licenceStatus?: LicenceStatus; signatureUrl?: string };
      await downloadRequisitionPdf({
        r,
        signatureImage: await imageAsDataUrl(safeImage(creds.signatureUrl)),
        doctor: { fullname: user?.fullname, specialty: user?.specialty, practiceName: user?.practiceName, licence: cleanLicence(user?.licenseNumber), licenceVerified: creds.licenceStatus === 'verified', phone: user?.phoneNumber ? formatPhone(user.phoneNumber) : undefined, email: user?.email },
        safetyText: Object.fromEntries(Object.entries(SAFETY).map(([k, q]) => [k, q.text])),
        age: ageFrom(r.patientDob),
        centre: hasCentre(r) ? r.facilityName ?? null : null,
        appointment: r.slot?.display ?? null,
      });
      toast({ tone: 'done', title: 'Requisition downloaded', body: `Requisition ${r.referralId}.pdf` });
    } catch {
      toast({ tone: 'stopped', title: 'Could not make the PDF', body: 'Try again, or use Print.' });
    } finally {
      setBusy(false);
    }
  };
  return <Button variant={variant} icon="download" loading={busy} full={full} onClick={() => void go()}>{label}</Button>;
}

/* =================================== PATIENTS =================================== */
export function PatientsPage() {
  const { patients, loading, error, reload, data } = usePatients();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | 'referred'>('all');
  const shown = useMemo(() => {
    const base = tab === 'referred' ? patients.filter((p) => p.referred) : patients;
    const s = q.trim().toLowerCase();
    return s ? base.filter((p) => [p.name, p.phone, p.email].some((v) => (v ?? '').toLowerCase().includes(s))) : base;
  }, [patients, q, tab]);
  return (
    <>
      <PageHeader title="Patients" actions={<ButtonLink to="/refer" variant="primary" icon="plus">Refer a patient</ButtonLink>} />
      <div className="toolbar">
        <div className="search"><Icon name="search" size={18} /><input type="search" placeholder="Search name, phone or email" aria-label="Search patients" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false} /></div>
        <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'all', label: 'All patients' }, { value: 'referred', label: 'Referred' }]} />
      </div>
      {loading ? <LoadingList rows={6} />
        : error && !data && patients.length === 0 ? <div className="card"><ErrorState problem={describeProblem(error)} onRetry={reload} /></div>
        : patients.length === 0 ? <div className="card"><EmptyState icon="patients" title="No patients yet" body="Patients you refer and registered ResQ patients appear here." /></div>
        : shown.length === 0 ? <div className="card"><EmptyState icon="search" title={q ? 'No matches' : 'No referred patients yet'} action={q ? <Button onClick={() => setQ('')}>Clear search</Button> : undefined} /></div>
        : <List label="Patients">{shown.map((p) => <PatientRow key={p.key} p={p} />)}</List>}
    </>
  );
}

function PatientRow({ p }: { p: PatientSummary }) {
  const n = p.referrals.length;
  const sub = p.last
    ? `${n} ${n === 1 ? 'referral' : 'referrals'} · last ${formatRelative(p.last.createdAt)}`
    : [p.phone ? formatPhone(p.phone) : '', p.email].filter(Boolean).join(' · ') || 'Registered patient';
  return <ListRow to={`/patients/${p.key}`} leading={<Avatar name={p.name} tone={n ? 'done' : 'neutral'} />} title={p.name} subtitle={sub} />;
}

export function PatientDetailPage() {
  const { key = '' } = useParams();
  const { patients, loading, error, reload, data } = usePatients();
  const p = patients.find((x) => x.key === key);
  if (loading) return <><PageHeader title="Patient" back={{ to: '/patients', label: 'Patients' }} /><LoadingList rows={3} /></>;
  if (error && !data && !p) return <><PageHeader title="Patient" back={{ to: '/patients', label: 'Patients' }} /><div className="card"><ErrorState problem={describeProblem(error)} onRetry={reload} /></div></>;
  if (!p) return <><PageHeader title="Patient not found" back={{ to: '/patients', label: 'Patients' }} /><div className="card"><EmptyState icon="search" title="We could not find this patient" action={<ButtonLink to="/patients" variant="primary">See your patients</ButtonLink>} /></div></>;
  const age = ageFrom(p.dob);
  return (
    <>
      <PageHeader title={p.name} back={{ to: '/patients', label: 'Patients' }} eyebrow={[p.gender, age !== null ? `${age} years` : ''].filter(Boolean).join(', ') || undefined} />
      <section className="card detail-card" aria-label="Contact">
        <dl className="kv">
          <div><dt>Phone</dt><dd>{p.phone ? <a href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}>{formatPhone(p.phone)}</a> : 'Not on file'}</dd></div>
          <div><dt>Email</dt><dd className="break">{p.email || 'Not on file'}</dd></div>
          {p.address ? <div><dt>Address</dt><dd>{p.address}</dd></div> : null}
        </dl>
      </section>
      {p.referrals.length ? (
        <>
          <SectionHead title="Referrals" />
          <List label="Referrals">{p.referrals.map((r) => <ReferralRow key={r.referralId} r={r} trailing={<span className="muted small">{formatDate(r.createdAt)}</span>} />)}</List>
        </>
      ) : null}
      <ButtonLink full variant="primary" icon="plus" to={`/refer?patient=${encodeURIComponent(p.key)}`}>{p.referrals.length ? 'Refer again' : 'Refer patient'}</ButtonLink>
    </>
  );
}

/* =================================== APPOINTMENTS =================================== */
function useWide(min = 700) {
  const q = `(min-width: ${min}px)`;
  const [wide, setWide] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const m = matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return wide;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ymdOf = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Month grid (weeks start Monday), Lagos dates. Each day shows how many scans; tap a day for its list. */
function ApptCalendar({ all, index }: { all: DayGroup<ClinicianAppointment>[]; index: Map<string, Referral> }) {
  const today = lagosYmd(new Date());
  const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  const [month, setMonth] = useState({ y: ty, m: tm });
  const [picked, setPicked] = useState(today);
  const byDay = useMemo(() => new Map(all.map((g) => [g.ymd, g.items])), [all]);
  const first = new Date(Date.UTC(month.y, month.m, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(month.y, month.m + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => ymdOf(month.y, month.m, i + 1))];
  while (cells.length % 7) cells.push(null);
  const label = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  const shift = (n: number) => setMonth(({ y, m }) => { const d = new Date(Date.UTC(y, m + n, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() }; });
  const items = byDay.get(picked) ?? [];
  const monthCount = cells.reduce((n, c) => n + (c ? (byDay.get(c)?.length ?? 0) : 0), 0);
  const move = (e: KeyboardEvent, ymd: string) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + step);
    const next = d.toISOString().slice(0, 10);
    setPicked(next);
    if (Number(next.slice(5, 7)) - 1 !== month.m) setMonth({ y: d.getUTCFullYear(), m: d.getUTCMonth() });
    setTimeout(() => document.querySelector<HTMLElement>(`[data-ymd="${next}"]`)?.focus(), 0);
  };
  return (
    <div className="cal-wrap">
      <section className="card cal" aria-label="Calendar">
        <div className="cal-head">
          <h2 className="cal-title">{label}<span className="muted"> · {monthCount} {monthCount === 1 ? 'scan' : 'scans'}</span></h2>
          <div className="cal-nav">
            <IconButton icon="chevronLeft" label="Previous month" className="icon-btn-sm" onClick={() => shift(-1)} />
            <Button size="sm" onClick={() => { setMonth({ y: ty, m: tm }); setPicked(today); }}>Today</Button>
            <IconButton icon="chevronRight" label="Next month" className="icon-btn-sm" onClick={() => shift(1)} />
          </div>
        </div>
        <div className="cal-grid" role="grid" aria-label={label}>
          <div role="row" className="cal-row">{WEEKDAYS.map((d) => <span key={d} role="columnheader" className="cal-wd">{d}</span>)}</div>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <div role="row" className="cal-row" key={w}>
              {cells.slice(w * 7, w * 7 + 7).map((c, i) => {
                if (!c) return <span key={i} role="gridcell" className="cal-cell cal-empty" />;
                const n = byDay.get(c)?.length ?? 0;
                const sel = c === picked;
                return (
                  <span key={c} role="gridcell" aria-selected={sel}>
                    <button type="button" data-ymd={c} tabIndex={sel ? 0 : -1} className={`cal-cell${sel ? ' on' : ''}${c === today ? ' today' : ''}${c < today ? ' past' : ''}`}
                      onClick={() => setPicked(c)} onKeyDown={(e) => move(e, c)}
                      aria-label={`${dayLabel(c)}${n ? `, ${n} ${n === 1 ? 'scan' : 'scans'}` : ', no scans'}`}>
                      <span className="cal-d">{Number(c.slice(8))}</span>
                      {n ? <span className="cal-n">{n}</span> : null}
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </section>
      <section className="cal-day" aria-live="polite" aria-label={dayLabel(picked)}>
        <h2 className="day-label">{dayLabel(picked)}<span className="muted"> · {items.length} {items.length === 1 ? 'scan' : 'scans'}</span></h2>
        {items.length ? <List label={dayLabel(picked)}>{items.map((a) => <ApptRow key={a.id} a={a} referral={a.referralId ? index.get(a.referralId) : undefined} />)}</List>
          : <div className="card"><EmptyState icon="calendar" title="No scans this day" body="Pick a day with a number to see its scans." /></div>}
      </section>
    </div>
  );
}

export function AppointmentsPage() {
  const appts = useAppointments();
  const refs = useReferrals();
  const index = useReferralIndex(refs.data);
  const wide = useWide();
  const [view, setView] = useState<'calendar' | 'upcoming' | 'past'>(() => (typeof matchMedia === 'function' && matchMedia('(min-width: 700px)').matches ? 'calendar' : 'upcoming'));
  const groups = useMemo(() => groupAppointments(liveAppointments(appts.data, refs.data)), [appts.data, refs.data]);
  const shown = view === 'calendar' && !wide ? 'upcoming' : view;
  const list = shown === 'past' ? groups.past : groups.upcoming;
  const options = [...(wide ? [{ value: 'calendar' as const, label: 'Calendar' }] : []), { value: 'upcoming' as const, label: 'Upcoming' }, { value: 'past' as const, label: 'Past' }];
  return (
    <>
      <PageHeader title="Appointments" eyebrow={formatLongDay(new Date())} />
      <Segmented label="Show" value={shown} onChange={setView} options={options} />
      {appts.loading ? <LoadingList rows={4} />
        : appts.error && !appts.data ? <div className="card"><ErrorState problem={describeProblem(appts.error)} onRetry={appts.reload} /></div>
        : shown === 'calendar' ? <ApptCalendar all={[...groups.past, ...groups.upcoming]} index={index} />
        : list.length === 0 ? <div className="card"><EmptyState icon="calendar" title={shown === 'upcoming' ? 'No upcoming scans' : 'No past scans'} body={shown === 'upcoming' ? 'Booked scans for your patients appear here by day.' : undefined} /></div>
        : list.map((g) => (
          <section key={g.ymd} className="day-group" aria-label={g.label}>
            <h2 className="day-label">{g.label}<span className="muted"> · {g.items.length}</span></h2>
            <List label={g.label}>{g.items.map((a) => <ApptRow key={a.id} a={a} referral={a.referralId ? index.get(a.referralId) : undefined} />)}</List>
          </section>
        ))}
    </>
  );
}
