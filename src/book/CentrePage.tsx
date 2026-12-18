// A centre's page, laid out like the patient app's provider page: cover with rating and open status, availability,
// About / Practice information / Contact tabs, and ratings and reviews. Opened from a referral, it books the patient
// for the scan the doctor was choosing for, then goes straight back to the referral.
import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { CentreProfile } from '../contract/contract';
import { api } from '../api/client';
import { describeProblem } from '../api/errors';
import { useResource } from '../data/store';
import { formatDate, formatNaira, formatPhone } from '../lib/format';
import { safeExternalUrl } from '../lib/safeUrl';
import { Button, ButtonLink, EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/components';
import { Icon } from '../ui/Icon';
import { getDraft, saveDraft } from '../refer/drafts';
import { scanLabel } from '../refer/model';
import { mapsUrl, matchVisit, toMinutes, fmtTime, type VisitMatch } from './model';
import { lagosYmd } from '../data/referrals';
import { BookingBadge, SlotSheet, Stars, toVisitChoice, useSlots } from './CentrePicker';

type Day = CentreProfile['workingHours'][number]['day'];
type Service = CentreProfile['services'][number];
const DAYS: Day[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const TABS = ['About', 'Practice information', 'Contact'] as const;
const SORTS = { newest: 'Newest', oldest: 'Oldest', highest: 'Highest rated', lowest: 'Lowest rated', helpful: 'Most helpful' } as const;

function lagosNow() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { day: get('weekday') as Day, min: Number(get('hour')) * 60 + Number(get('minute')) };
}

function openStatus(c: CentreProfile): { open: boolean; text: string } {
  const now = lagosNow();
  const w = c.workingHours.find((x) => x.day === now.day);
  if (w?.isAvailable) {
    const s = toMinutes(w.startTime), e = toMinutes(w.endTime);
    if (now.min >= s && now.min < e) return { open: true, text: `Open now · closes ${fmtTime(e)}` };
    if (now.min < s) return { open: false, text: `Closed · opens ${fmtTime(s)} today` };
  }
  const i = DAYS.indexOf(now.day);
  for (let k = 1; k <= 7; k++) {
    const d = DAYS[(i + k) % 7]!;
    const n = c.workingHours.find((x) => x.day === d);
    if (n?.isAvailable) return { open: false, text: `Closed · opens ${k === 1 ? 'tomorrow' : d} ${fmtTime(toMinutes(n.startTime))}` };
  }
  return { open: false, text: 'Closed' };
}

export function CentrePage() {
  const { providerId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const draft = params.get('draft') ? getDraft(params.get('draft')!) : undefined;
  const res = useResource(`centre:${providerId}`, async (signal) => (await api('GET /centres/:providerId', { params: { providerId }, signal })).centre, 5 * 60_000);
  const c = res.data;
  const [serviceId, setServiceId] = useState<string | null>(params.get('service'));
  const [tab, setTab] = useState<(typeof TABS)[number]>('About');
  const [sheet, setSheet] = useState(false);
  const first = draft?.patient.name.trim().split(/\s+/)[0] || 'the patient';
  const back = draft ? { to: `/refer/${draft.id}/facility`, label: 'Back to the referral' } : { to: '/home', label: 'Home' };
  // From a referral: the whole visit (every body part) at this centre, or null if it cannot do them all.
  const ask = draft ? { scanType: draft.scan.scanType, bodyParts: draft.scan.bodyParts, contrastOption: draft.scan.contrastOption } : null;
  const visit = useMemo(() => (c && ask ? matchVisit(c as never, ask) : null), [c, ask?.scanType, ask?.bodyParts.join(','), ask?.contrastOption]); // eslint-disable-line react-hooks/exhaustive-deps
  const service = visit?.lines[0]!.service ?? c?.services.find((s) => s.serviceId === serviceId) ?? c?.services[0] ?? null;

  if (res.loading && !c) return <><PageHeader title="Centre" back={back} /><Skeleton h={200} r={24} /><Skeleton h={260} r={20} /></>;
  if (!c) return <><PageHeader title="Centre" back={back} /><div className="card"><ErrorState problem={describeProblem(res.error)} onRetry={res.reload} /></div></>;

  const addr = [c.address.street, c.address.city, c.address.state].filter(Boolean).join(', ');
  const status = openStatus(c);
  const cover = c.images?.[0] ? safeExternalUrl(c.images[0]) : null;
  const book = (slot: { date: string; time: string }) => {
    if (!draft || !visit || !ask) return;
    saveDraft({ ...draft, booking: { mode: 'now', choice: toVisitChoice({ ...c, address: c.address }, visit, ask, slot) }, updatedAt: Date.now() });
    navigate(`/refer/${draft.id}/facility`, { replace: true });
  };

  return (
    <>
      <PageHeader title={draft ? `Centre for ${first}` : "Centre"} back={back} />
      <section className="cp-cover-card" aria-label="Centre">
        <div className="cp-banner" aria-hidden="true">{cover ? <img src={cover} alt="" /> : <span className="cp-mono">{c.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('')}</span>}</div>
        <div className="cp-id">
          <h2 className="display">{c.name}</h2>
          <p className="cp-addr"><Icon name="pin" size={16} />{addr}</p>
          <div className="cp-meta">
            {c.rating ? <Stars value={c.rating.average} count={c.rating.count} /> : <span className="muted small">New on ResQ</span>}
            <span className={`cp-open ${status.open ? 'yes' : 'no'}`}><i aria-hidden="true" />{status.text}</span>
          </div>
        </div>
      </section>

      <div className="cp-layout">
        <aside className="cp-side">
          <Availability centre={c} service={service} visit={visit} visitLabel={draft ? scanLabel(draft.scan) : undefined} onService={setServiceId} draft={!!draft && !!visit} first={first} onPick={book} onAll={() => setSheet(true)} />
        </aside>

        <div className="cp-main">
          <div className="seg cp-tabs" role="tablist" aria-label="Centre details">
            {TABS.map((t) => <button key={t} type="button" role="tab" id={`cp-tab-${t}`} aria-selected={tab === t} aria-controls="cp-panel" className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}
          </div>
          <div id="cp-panel" role="tabpanel" aria-labelledby={`cp-tab-${tab}`} className="cp-panel">
            {tab === 'About' ? <About c={c} want={params.get('service')} first={first} /> : tab === 'Practice information' ? <Practice c={c} /> : <Contact c={c} addr={addr} />}
          </div>
          <Reviews c={c} />
        </div>
      </div>

      {!draft ? <div className="cp-foot"><ButtonLink to="/refer" variant="primary" icon="plus">Refer a patient</ButtonLink></div> : null}
      {sheet && service ? <SlotSheet centre={c} service={service} serviceIds={visit?.lines.map((l) => l.service.serviceId)} label={draft ? scanLabel(draft.scan) : undefined} price={visit?.total} current={null} patientFirst={draft ? first : undefined} onClose={() => setSheet(false)} onPick={(s) => { setSheet(false); book(s); }} /> : null}
    </>
  );
}

function Availability({ centre, service, visit, visitLabel, onService, draft, first, onPick, onAll }: {
  centre: CentreProfile; service: Service | null; visit: VisitMatch | null; visitLabel?: string; onService: (id: string) => void; draft: boolean; first: string;
  onPick: (slot: { date: string; time: string }) => void; onAll: () => void;
}) {
  const slots = useSlots(centre.providerId, service?.serviceId ?? null, visit?.lines.map((l) => l.service.serviceId));
  const today = lagosYmd(new Date());
  const tomorrow = lagosYmd(new Date(Date.now() + 864e5));
  const days = slots.data ?? [];
  const next = days.find((d) => d.times.length);
  const row = (label: string, date: string) => {
    const times = days.find((d) => d.date === date)?.times ?? [];
    return (
      <div className="av-day">
        <span className="av-label">{label}</span>
        {times.length ? (
          <div className="av-times">
            {times.slice(0, 6).map((t) => draft
              ? <button key={t} type="button" className="av-time" onClick={() => onPick({ date, time: t })} aria-label={`Book ${first} ${label.toLowerCase()} at ${t}`}>{t}</button>
              : <span key={t} className="av-time">{t}</span>)}
            {times.length > 6 ? <button type="button" className="av-more" onClick={onAll}>+{times.length - 6} more</button> : null}
          </div>
        ) : <span className="muted small">No free times</span>}
      </div>
    );
  };
  return (
    <section className="card av-card" aria-labelledby="av-h">
      <div className="av-h"><h2 id="av-h">Availability</h2><BookingBadge instant={centre.instantBooking} hours={centre.confirmWithinHours} /></div>
      {visitLabel && !visit ? <p className="muted small">This centre does not offer all of {visitLabel}. Go back to choose another centre.</p> : null}
      {visit ? (
        <div className="av-visit">
          <b>{visitLabel}</b>
          {visit.lines.length > 1 ? <ul className="price-lines">{visit.lines.map((l) => <li key={l.service.serviceId + (l.bodyPart ?? '')}><span>{l.bodyPart ?? l.service.name}</span><span className="tnum">{formatNaira(l.service.price)}</span></li>)}</ul> : null}
          <p className="av-svc"><span><Icon name="calendar" size={16} />{visit.duration} min</span><b className="tnum">{formatNaira(visit.total)}</b></p>
        </div>
      ) : centre.services.length > 1 ? (
        <label className="field">
          <span className="field-label">Service</span>
          <select className="select" value={service?.serviceId ?? ''} onChange={(e) => onService(e.target.value)}>
            {centre.services.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.name}</option>)}
          </select>
        </label>
      ) : null}
      {service && !visit ? <p className="av-svc"><span><Icon name="calendar" size={16} />{service.duration} min</span><b className="tnum">{formatNaira(service.price)}</b></p> : null}
      {slots.loading && !slots.data ? <Skeleton h={96} r={14} /> : slots.error && !slots.data ? <p className="muted small">Times could not load. <button type="button" className="text-link" onClick={slots.reload}>Try again</button></p> : (
        <>
          {row('Today', today)}
          {row('Tomorrow', tomorrow)}
          {next && next.date !== today && next.date !== tomorrow ? <p className="av-next">Next available: <b>{formatDate(next.date)}</b></p> : null}
          {!next ? <p className="muted small">No free times in the next two weeks.</p> : null}
        </>
      )}
      {service ? <Button variant={draft ? 'primary' : 'secondary'} onClick={onAll} disabled={!next}>{draft ? `View all slots for ${first}` : 'View all slots'}</Button> : null}
    </section>
  );
}

function About({ c, want, first }: { c: CentreProfile; want: string | null; first: string }) {
  const [more, setMore] = useState(false);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(want);
  const long = (c.about?.length ?? 0) > 220;
  const services = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? c.services.filter((x) => `${x.name} ${x.scanType} ${x.category ?? ''}`.toLowerCase().includes(s)) : c.services;
    return [...list].sort((a, b) => (a.serviceId === want ? -1 : b.serviceId === want ? 1 : a.name.localeCompare(b.name)));
  }, [c.services, q, want]);
  const gallery = (c.images ?? []).map((u) => safeExternalUrl(u)).filter((u): u is string => !!u);
  return (
    <div className="cp-stack">
      {c.about ? (
        <section aria-labelledby="cp-about-h">
          <h3 id="cp-about-h">About</h3>
          <p className={`cp-about${long && !more ? ' clamp' : ''}`}>{c.about}</p>
          {long ? <button type="button" className="text-link" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button> : null}
        </section>
      ) : null}
      {gallery.length ? (
        <section aria-labelledby="cp-gal-h">
          <h3 id="cp-gal-h">Practice gallery</h3>
          <div className="cp-gallery">{gallery.slice(0, 8).map((u, i) => <img key={u} src={u} alt={`${c.name}, photo ${i + 1}`} loading="lazy" />)}</div>
        </section>
      ) : null}
      <section aria-labelledby="cp-svc-h">
        <div className="cp-sec-head"><h3 id="cp-svc-h">Services</h3><span className="muted small">{c.services.length}</span></div>
        {c.services.length > 5 ? <div className="search"><Icon name="search" size={18} /><input type="search" placeholder="Search services" aria-label="Search services" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></div> : null}
        <ul className="cp-svc">
          {services.map((s) => {
            const isOpen = open === s.serviceId;
            const has = !!(s.description || s.uses);
            return (
              <li key={s.serviceId} className={`${s.serviceId === want ? 'on' : ''}${isOpen ? ' open' : ''}`}>
                <button type="button" className="cp-svc-row" aria-expanded={has ? isOpen : undefined} disabled={!has} onClick={() => setOpen(isOpen ? null : s.serviceId)}>
                  <span><b>{s.name}</b><small>{s.serviceId === want ? `Requested for ${first}` : `${s.duration} min${s.category ? ` · ${s.category}` : ''}`}</small></span>
                  <b className="tnum">{formatNaira(s.price)}</b>
                  {has ? <Icon name="chevronDown" size={18} /> : null}
                </button>
                {isOpen ? (
                  <dl className="cp-svc-more">
                    {s.description ? <div><dt>Description</dt><dd>{s.description}</dd></div> : null}
                    {s.uses ? <div><dt>Uses</dt><dd>{s.uses}</dd></div> : null}
                  </dl>
                ) : null}
              </li>
            );
          })}
          {!services.length ? <li className="muted cp-none">No service by that name.</li> : null}
        </ul>
      </section>
    </div>
  );
}

function Practice({ c }: { c: CentreProfile }) {
  const doc = c.bookingPolicy?.documentUrl ? safeExternalUrl(c.bookingPolicy.documentUrl) : null;
  return (
    <div className="cp-stack">
      <section aria-labelledby="cp-acc-h">
        <h3 id="cp-acc-h">Accreditations</h3>
        {c.accreditations?.length ? (
          <ul className="cp-acc">{c.accreditations.map((a, i) => <li key={i}><Icon name="check" size={18} /><span><b>{a.name}</b><small>{[a.issuer, a.year].filter(Boolean).join(' · ')}</small></span></li>)}</ul>
        ) : <p className="muted">No accreditations listed yet.</p>}
      </section>
      <section aria-labelledby="cp-pol-h">
        <h3 id="cp-pol-h">Booking policy</h3>
        {c.bookingPolicy?.text ? <p className="cp-about">{c.bookingPolicy.text}</p> : <p className="muted">No booking policy listed.</p>}
        {doc ? <a className="btn btn-secondary btn-md" href={doc} target="_blank" rel="noopener noreferrer"><Icon name="report" size={18} />Policy document</a> : null}
      </section>
    </div>
  );
}

function Contact({ c, addr }: { c: CentreProfile; addr: string }) {
  const today = lagosNow().day;
  const socials = Object.entries(c.socialMedia ?? {}).map(([k, v]) => [k, v ? safeExternalUrl(v) : null] as const).filter((x): x is readonly [string, string] => !!x[1]);
  return (
    <div className="cp-stack">
      <section aria-labelledby="cp-con-h">
        <h3 id="cp-con-h">Contact details</h3>
        <ul className="pt-contacts">
          <li><Icon name="pin" size={18} /><span><small>Address</small><b>{addr}</b></span><a className="btn btn-secondary btn-sm" href={mapsUrl(c.address, c.name)} target="_blank" rel="noopener noreferrer">Directions</a></li>
          {c.phone ? <li><Icon name="phone" size={18} /><span><small>Phone</small><b className="tnum">{formatPhone(c.phone)}</b></span><a className="btn btn-secondary btn-sm" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>Call</a></li> : null}
          {c.email ? <li><Icon name="mail" size={18} /><span><small>Email</small><b className="break">{c.email}</b></span><a className="btn btn-secondary btn-sm" href={`mailto:${c.email}`}>Email</a></li> : null}
        </ul>
        {socials.length ? <div className="cp-social">{socials.map(([k, u]) => <a key={k} className="pill cp-pill" href={u} target="_blank" rel="noopener noreferrer">{k[0]!.toUpperCase() + k.slice(1)}</a>)}</div> : null}
      </section>
      <section aria-labelledby="cp-hours-h">
        <h3 id="cp-hours-h">Opening hours</h3>
        <ul className="cp-hours">
          {DAYS.map((d) => {
            const w = c.workingHours.find((x) => x.day === d);
            return <li key={d} className={d === today ? 'today' : ''}><span>{d}{d === today ? ' (today)' : ''}</span><span className="tnum">{w?.isAvailable ? `${fmtTime(toMinutes(w.startTime))} – ${fmtTime(toMinutes(w.endTime))}` : 'Closed'}</span></li>;
          })}
        </ul>
      </section>
    </div>
  );
}

function Reviews({ c }: { c: CentreProfile }) {
  const [sort, setSort] = useState<keyof typeof SORTS>('newest');
  const [all, setAll] = useState(false);
  const list = useMemo(() => {
    const r = [...(c.reviews ?? [])];
    const t = (x: { at: string }) => Date.parse(x.at) || 0;
    r.sort((a, b) => sort === 'newest' ? t(b) - t(a) : sort === 'oldest' ? t(a) - t(b) : sort === 'highest' ? b.rating - a.rating : sort === 'lowest' ? a.rating - b.rating : (b.likes ?? 0) - (a.likes ?? 0));
    return r;
  }, [c.reviews, sort]);
  const counts = c.ratingBreakdown ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  return (
    <section className="card cp-reviews-card" aria-labelledby="cp-rev-h">
      <h2 id="cp-rev-h">Ratings and reviews</h2>
      {c.rating ? (
        <div className="rv-summary">
          <div className="rv-score"><b className="tnum">{c.rating.average.toFixed(1)}</b><Stars value={c.rating.average} /><small>{c.rating.count} {c.rating.count === 1 ? 'rating' : 'ratings'}</small></div>
          {total ? (
            <ul className="rv-bars" aria-label="Ratings by stars">
              {(['5', '4', '3', '2', '1'] as const).map((k) => {
                const n = counts[k] ?? 0;
                return <li key={k}><span>{k}</span><span className="rv-bar" aria-hidden="true"><i style={{ width: `${Math.round((n / total) * 100)}%` }} /></span><span className="tnum">{n}</span><span className="visually-hidden">{n} with {k} stars</span></li>;
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
      {list.length ? (
        <>
          <label className="rv-sort"><span>Sort by</span><select className="select" value={sort} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <ul className="cp-reviews">
            {(all ? list : list.slice(0, 3)).map((r, i) => (
              <li key={r.id ?? i}>
                <div className="cp-rev-top"><span className="rv-av" aria-hidden="true">{r.author[0]}</span><span><b>{r.author}</b><small>{formatDate(r.at)}</small></span><Stars value={r.rating} /></div>
                <p>{r.text}</p>
              </li>
            ))}
          </ul>
          {list.length > 3 ? <Button variant="secondary" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length} reviews`}</Button> : null}
        </>
      ) : <EmptyState icon="star" title="No reviews yet" body="Reviews come from patients after their scan." />}
    </section>
  );
}
