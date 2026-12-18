// Choose one centre and one time for the whole visit (one scan type, its body parts): cards like the ResQ marketplace (scan, centre, address, rating, price,
// Book now). "Book now" opens the free times; "View all slots" shows every day at once. The centre's name opens
// its page. Used in the referral flow and to re-book.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CentreOption, CentreService, SlotDay } from '../contract/contract';
import { api } from '../api/client';
import { describeProblem } from '../api/errors';
import { useResource } from '../data/store';
import { lagosYmd } from '../data/referrals';
import { formatNaira } from '../lib/format';
import { Banner, Button, Sheet, Skeleton } from '../ui/components';
import { Icon } from '../ui/Icon';
import { matchVisit, weekday, type VisitAsk, type VisitMatch } from './model';
import { visitKey, type CentreChoice } from '../refer/model';
import './market.css';
import '../ui/choose.css';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
const DAYS_AHEAD = 14;
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export type { VisitAsk } from './model';
const PAGE = 10;
type Sort = 'recommended' | 'soonest' | 'price' | 'price-desc' | 'rating';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'recommended', label: 'Recommended' }, { value: 'soonest', label: 'Soonest' },
  { value: 'price', label: 'Price: low to high' }, { value: 'price-desc', label: 'Price: high to low' }, { value: 'rating', label: 'Rating' },
];

const contrastQ = (v: VisitAsk) => (v.contrastOption && v.contrastOption !== 'Not Specified' ? v.contrastOption : undefined);

/** The first page comes from the shared store (cached, refreshed); "Show more centres" adds the next pages here. */
function useCentres(v: VisitAsk, q: string, instant: boolean, sort: Sort) {
  const parts = v.bodyParts.join(',');
  const key = `centres:${v.scanType}|${parts}|${v.contrastOption ?? ''}|${q}|${instant ? 1 : 0}|${sort}`;
  const query = useCallback((page: number) => ({
    scanType: v.scanType, bodyParts: parts, bodyPart: v.bodyParts[0], contrast: contrastQ(v),
    q: q || undefined, instant: instant ? ('1' as const) : undefined, sort, page, limit: PAGE,
  }), [v, parts, q, instant, sort]);
  const first = useResource(key, async (signal) => {
    const res = await api('GET /centres', { query: query(1), signal });
    const centres = Array.isArray(res.centres) ? res.centres : [];
    return { centres, total: typeof res.total === 'number' ? res.total : centres.length, hasMore: Boolean(res.hasMore) };
  }, 5 * 60_000);
  const [more, setMore] = useState<{ key: string; centres: CentreOption[]; page: number; hasMore: boolean; loading: boolean; error: boolean }>({ key, centres: [], page: 1, hasMore: true, loading: false, error: false });
  const cur = more.key === key ? more : { key, centres: [], page: 1, hasMore: true, loading: false, error: false };
  const loadMore = async () => {
    if (cur.loading) return;
    setMore({ ...cur, loading: true, error: false });
    try {
      const res = await api('GET /centres', { query: query(cur.page + 1) });
      const got = Array.isArray(res.centres) ? res.centres : [];
      setMore((m) => (m.key !== key ? m : { key, centres: [...cur.centres, ...got], page: cur.page + 1, hasMore: Boolean(res.hasMore) && got.length > 0, loading: false, error: false }));
    } catch {
      setMore((m) => (m.key !== key ? m : { ...cur, loading: false, error: true }));
    }
  };
  const seen = new Set<string>();
  const centres = [...(first.data?.centres ?? []), ...cur.centres].filter((c) => !seen.has(c.providerId) && seen.add(c.providerId));
  const hasMore = cur.page === 1 ? Boolean(first.data?.hasMore) : cur.hasMore;
  return { first, centres, total: first.data?.total ?? 0, hasMore, loadMore, loadingMore: cur.loading, moreError: cur.error };
}

export function useSlots(providerId: string | null, serviceId: string | null, serviceIds?: string[]) {
  const from = lagosYmd(new Date());
  const many = serviceIds && serviceIds.length > 1 ? serviceIds.join(',') : undefined;
  return useResource(providerId && serviceId ? `slots:${providerId}:${many ?? serviceId}:${from}` : null, async (signal) => {
    const res = await api('GET /centres/:providerId/slots', { params: { providerId: providerId! }, query: { serviceId: serviceId!, ...(many ? { serviceIds: many } : {}), from, days: DAYS_AHEAD }, signal });
    return Array.isArray(res.days) ? res.days : [];
  }, 60_000);
}

type CentreBits = Pick<CentreOption, 'providerId' | 'name' | 'address' | 'area' | 'instantBooking'>;

/** One service at a centre (the centre page). */
export function toChoice(c: CentreBits, s: CentreService, slot: CentreChoice['slot'] = null): CentreChoice {
  return {
    providerId: c.providerId, serviceId: s.serviceId, name: c.name,
    address: [c.address.street, c.address.city].filter(Boolean).join(', '), area: c.area,
    price: s.price, duration: s.duration, turnaroundHours: s.turnaroundHours ?? null, slot,
    ...(c.instantBooking !== undefined ? { instantBooking: c.instantBooking } : {}),
    services: [{ serviceId: s.serviceId, name: s.name, bodyPart: s.bodyPart, price: s.price }],
  };
}

/** Every body part of a visit at one centre: one centre, one time, one payment. */
export function toVisitChoice(c: CentreBits, m: VisitMatch, ask: VisitAsk, slot: CentreChoice['slot'] = null): CentreChoice {
  const first = m.lines[0]!.service;
  const turn = Math.max(0, ...m.lines.map((l) => l.service.turnaroundHours ?? 0));
  return {
    ...toChoice(c, first, slot),
    price: m.total, duration: m.duration, turnaroundHours: turn || null, visitKey: visitKey(ask),
    services: m.lines.map((l) => ({ serviceId: l.service.serviceId, name: l.service.name, bodyPart: l.bodyPart, price: l.service.price })),
  };
}

const dayShort = (ymd: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${ymd}T12:00:00+01:00`));
export const slotLabel = (s: { date: string; time: string }) => `${dayShort(s.date)}, ${s.time}`;

export function Stars({ value, count }: { value: number; count?: number }) {
  return (
    <span className="stars" role="img" aria-label={`Rated ${value.toFixed(1)} out of 5${count ? ` by ${count} people` : ''}`}>
      <b>{value.toFixed(1)}</b>
      <span className="stars-row" aria-hidden="true">{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= Math.round(value) ? 'on' : ''}>★</i>)}</span>
      {count ? <span className="stars-n" aria-hidden="true">({count})</span> : null}
    </span>
  );
}

export function BookingBadge({ instant, hours }: { instant?: boolean; hours?: number | null }) {
  if (instant === undefined) return null;
  return instant
    ? <span className="mk-badge is-instant"><Icon name="check" size={12} />Instant booking</span>
    : <span className="mk-badge">Confirms within {hours && hours > 0 ? (hours % 24 ? `${hours} hours` : hours === 24 ? '24 hours' : `${hours / 24} days`) : 'a day'}</span>;
}

export function CentrePicker({ visit, value, onChange, errors = {}, notice, title, centreLink, patientFirst, patientAge, onLetPatientChoose }: {
  visit: VisitAsk; value: CentreChoice | null; onChange: (c: CentreChoice | null) => void; errors?: Record<string, string | undefined>; notice?: string;
  /** Card heading, e.g. "CT · Abdomen and Pelvis". */ title?: string;
  /** Where the centre's name goes; defaults to the centre page. */ centreLink?: (providerId: string) => string;
  patientFirst?: string; patientAge?: number | null; onLetPatientChoose?: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [instant, setInstant] = useState(false);
  const [sort, setSort] = useState<Sort>('recommended');
  const [booking, setBooking] = useState<{ c: CentreOption; m: VisitMatch } | null>(null);
  // Search on the server, a moment after typing stops.
  useEffect(() => {
    const t = window.setTimeout(() => setQ(typed.trim()), 300);
    return () => window.clearTimeout(t);
  }, [typed]);
  const res = useCentres(visit, q, instant, sort);
  const key = visitKey(visit);
  // Centres that cannot do every body part are left out, whatever the server sends.
  const rows = useMemo(() => res.centres.map((c) => ({ c, m: matchVisit(c, visit) })).filter((x): x is { c: CentreOption; m: VisitMatch } => Boolean(x.m)), [res.centres, visit]);

  // A choice made for other body parts (or another scan) no longer fits.
  useEffect(() => {
    if (value?.visitKey && value.visitKey !== key) onChange(null);
  }, [key, value, onChange]);

  const who = patientFirst ?? 'the patient';
  const many = visit.bodyParts.length > 1;
  const filtered = Boolean(q) || instant;
  const first = res.first;
  const tools = (
    <div className="mk-tools">
      <div className="search mk-search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Centre name or area" aria-label="Search centres" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
      </div>
      <label className="mk-sort"><span className="visually-hidden">Sort by</span>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort centres">
          {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <label className="mk-toggle">
        <input type="checkbox" role="switch" checked={instant} onChange={(e) => setInstant(e.target.checked)} />
        <span className="mk-switch" aria-hidden="true" />
        <span><b>Instant booking only</b><small>Centres that confirm straight away</small></span>
      </label>
    </div>
  );

  if (first.error && !first.data) {
    const p = describeProblem(first.error);
    return <div className="centre-picker">{tools}<Banner tone="danger" icon="alert" action={<Button size="sm" onClick={() => void first.reload()}>Try again</Button>}>{p.title}. {p.detail}</Banner></div>;
  }
  const loading = first.loading && !first.data;
  const empty = !loading && !rows.length;

  return (
    <div className="centre-picker">
      {notice ? <Banner tone="danger" icon="alert">{notice}</Banner> : null}
      {value?.slot ? (
        <div className="mk-chosen" aria-live="polite">
          <Icon name="check" size={18} />
          <span><b>{value.name}</b><small className="tnum">{slotLabel(value.slot)} · {formatNaira(value.price)}</small></span>
          <button type="button" className="link-btn" onClick={() => onChange(null)}>Remove</button>
        </div>
      ) : null}
      {tools}
      {errors.centre ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errors.centre}</p> : null}
      {errors.slot ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errors.slot}</p> : null}
      {loading ? <div className="mk-grid"><Skeleton h={220} r={20} /><Skeleton h={220} r={20} /></div> : null}
      {empty ? (
        <div className="mk-empty">
          {q ? <p>No centre matches &ldquo;{q}&rdquo;. <button type="button" className="link-btn" onClick={() => { setTyped(''); setQ(''); }}>Clear the search</button></p>
            : instant ? <p>No centre confirms this scan straight away. <button type="button" className="link-btn" onClick={() => setInstant(false)}>Show all centres</button></p>
            : many ? <p>No centre offers all of these. Remove a body part, or {onLetPatientChoose ? <button type="button" className="link-btn" onClick={onLetPatientChoose}>let {who} choose</button> : `let ${who} choose`}.</p>
            : <p>No centre on ResQ offers this scan yet. {onLetPatientChoose ? <button type="button" className="link-btn" onClick={onLetPatientChoose}>Let {who} choose</button> : `${cap(who)} can choose`}, and ResQ will help.</p>}
        </div>
      ) : null}
      {rows.length ? (
        <>
          <p className="mk-count muted small" aria-live="polite">{res.total > rows.length ? `Showing ${rows.length} of ${res.total} centres` : `${rows.length} ${rows.length === 1 ? 'centre' : 'centres'}`}{filtered ? '' : many ? ' that do all of these' : ''}</p>
          <ul className="mk-grid" aria-label="Centres">
            {rows.map(({ c, m }) => {
              const on = value?.providerId === c.providerId;
              const href = centreLink ? centreLink(c.providerId) : `/centres/${encodeURIComponent(c.providerId)}`;
              const tooYoung = c.minAge != null && patientAge != null && patientAge < c.minAge;
              return (
                <li key={c.providerId} className={cx('mk-card', on && 'on')}>
                  <div className="mk-top"><h3 className="mk-scan">{title ?? m.lines[0]!.service.name}</h3><BookingBadge instant={c.instantBooking} hours={c.confirmWithinHours} /></div>
                  <Link className="mk-name" to={href}>{c.name}</Link>
                  <p className="mk-addr">{[c.address.street, c.address.city].filter(Boolean).join(', ')}</p>
                  <div className="mk-meta">
                    {c.rating ? <Stars value={c.rating.average} count={c.rating.count} /> : <span className="muted small">New on ResQ</span>}
                    {c.nextSlot ? <span className="mk-next"><Icon name="calendar" size={14} />Next: {slotLabel(c.nextSlot)}</span> : null}
                  </div>
                  {c.minAge ? <p className={cx('mk-age small', tooYoung && 'is-bad')}>{tooYoung ? `Scans patients aged ${c.minAge} and over. ${cap(who)} is ${patientAge}.` : `Patients aged ${c.minAge} and over`}</p> : null}
                  {m.lines.length > 1 ? (
                    <ul className="price-lines">{m.lines.map((l) => <li key={l.service.serviceId + (l.bodyPart ?? '')}><span>{l.bodyPart ?? l.service.name}</span><span className="tnum">{formatNaira(l.service.price)}</span></li>)}</ul>
                  ) : null}
                  <div className="mk-foot">
                    <span className="mk-price-wrap">{m.lines.length > 1 ? <small className="muted">Total</small> : null}<b className="mk-price tnum">{formatNaira(m.total)}</b></span>
                    {on && value?.slot
                      ? <Button variant="secondary" onClick={() => setBooking({ c, m })}>Change time</Button>
                      : <Button variant="primary" disabled={tooYoung} onClick={() => setBooking({ c, m })} aria-label={`Book now at ${c.name}`}>Book now</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
          {res.hasMore ? (
            <div className="mk-more">
              {res.moreError ? <p className="field-err" role="alert"><Icon name="alert" size={14} />Could not load more centres.</p> : null}
              <Button full loading={res.loadingMore} onClick={() => void res.loadMore()}>{res.moreError ? 'Try again' : 'Show more centres'}</Button>
            </div>
          ) : null}
        </>
      ) : null}
      {booking ? (
        <SlotSheet centre={booking.c} service={booking.m.lines[0]!.service} serviceIds={booking.m.lines.map((l) => l.service.serviceId)}
          label={title} price={booking.m.total} patientFirst={patientFirst}
          current={value?.providerId === booking.c.providerId ? value.slot : null}
          onClose={() => setBooking(null)}
          onPick={(slot) => { onChange(toVisitChoice(booking.c, booking.m, visit, slot)); setBooking(null); }} />
      ) : null}
    </div>
  );
}

/** The free times for one centre and service. Opens on the first day with times; "View all slots" lists every day. */
export function SlotSheet({ centre, service, serviceIds, label, price, current, onClose, onPick, patientFirst }: {
  centre: Pick<CentreOption, 'providerId' | 'name' | 'instantBooking'>; service: CentreService; current: { date: string; time: string } | null;
  /** Every service of the visit; times have room for all of them. */ serviceIds?: string[];
  label?: string; price?: number;
  onClose: () => void; onPick: (slot: { date: string; time: string }) => void; patientFirst?: string;
}) {
  const slots = useSlots(centre.providerId, service.serviceId, serviceIds);
  const days: SlotDay[] = slots.data ?? [];
  const firstOpen = days.find((d) => d.times.length)?.date ?? '';
  const [day, setDay] = useState(current?.date ?? '');
  const [pick, setPick] = useState(current);
  const [all, setAll] = useState(false);
  const shownDay = day || firstOpen;
  const today = days.find((d) => d.date === shownDay);
  const open = days.filter((d) => d.times.length);

  // The chosen time may have gone since (another booking).
  useEffect(() => {
    if (!pick || !slots.data) return;
    const d = slots.data.find((x) => x.date === pick.date);
    if (d && !d.times.includes(pick.time)) setPick(null);
  }, [slots.data, pick]);

  const chip = (date: string, t: string) => {
    const on = pick?.date === date && pick.time === t;
    return <button key={`${date}${t}`} type="button" role="radio" aria-checked={on} className={cx('time-chip tnum', on && 'on')} onClick={() => setPick({ date, time: t })}>{t}</button>;
  };

  return (
    <Sheet open onClose={onClose} title={`Book at ${centre.name}`}>
      <div className="slot-sheet">
        <p className="slot-sub"><b>{label ?? service.name}</b> · <span className="tnum">{formatNaira(price ?? service.price)}</span></p>
        {centre.instantBooking === false ? <p className="slot-note muted small">The centre confirms the time, usually within a day.</p> : null}
        {slots.loading ? <><Skeleton h={64} r={14} /><Skeleton h={110} r={14} /></>
          : slots.error && !slots.data ? <Banner tone="danger" icon="alert" action={<Button size="sm" onClick={() => void slots.reload()}>Try again</Button>}>Could not load times.</Banner>
          : !firstOpen ? <p className="muted">No free times in the next two weeks. Choose another centre{patientFirst ? `, or let ${patientFirst} choose` : ''}.</p>
          : all ? (
            <div className="slot-all">
              {open.map((d) => (
                <section key={d.date} aria-label={dayShort(d.date)}>
                  <h4>{weekday(d.date)} {dayShort(d.date).replace(/^\w+ /, '')}<span className="muted"> · {d.times.length}</span></h4>
                  <div className="time-grid" role="radiogroup" aria-label={dayShort(d.date)}>{d.times.map((t) => chip(d.date, t))}</div>
                </section>
              ))}
            </div>
          ) : (
            <>
              <div className="day-strip" role="radiogroup" aria-label="Day">
                {days.map((d) => {
                  const dt = new Date(`${d.date}T12:00:00+01:00`);
                  const closed = !d.times.length;
                  return (
                    <button key={d.date} type="button" role="radio" aria-checked={d.date === shownDay} disabled={closed} className={cx('day-chip', d.date === shownDay && 'on')} onClick={() => setDay(d.date)}
                      aria-label={`${weekday(d.date)} ${dt.getUTCDate()}${closed ? ', no times' : `, ${d.times.length} times`}`}>
                      <span>{weekday(d.date).slice(0, 3)}</span><b className="tnum">{new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric' }).format(dt)}</b>
                    </button>
                  );
                })}
              </div>
              {today?.times.length ? <div className="time-grid" role="radiogroup" aria-label="Time">{today.times.map((t) => chip(shownDay, t))}</div> : <p className="muted">No free times this day.</p>}
            </>
          )}
        {firstOpen ? (
          <button type="button" className="link-btn slot-toggle" onClick={() => setAll((a) => !a)}>
            {all ? 'Show by day' : `View all slots (${open.reduce((n, d) => n + d.times.length, 0)} in the next two weeks)`}
          </button>
        ) : null}
        <div className="slot-foot">
          <Button variant="primary" size="lg" full disabled={!pick} onClick={() => pick && onPick(pick)}>{pick ? `Book ${slotLabel(pick)}` : 'Choose a time'}</Button>
        </div>
      </div>
    </Sheet>
  );
}
