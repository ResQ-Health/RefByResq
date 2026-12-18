// Payments: who has paid for their scan, who has not, with reminders, and a printable
// confirmation for paid referrals. Amounts are what patients pay centres through ResQ.
import { lazy, Suspense, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { ReferralV3 } from '../contract/contract';
import { useReferrals } from '../data/referrals';
import { describeProblem } from '../api/errors';
import { features } from '../lib/features';
import { formatDate, formatNaira, formatRelative, formatTotal } from '../lib/format';
import { useLocalCurrency } from '../lib/currency';
import { safeExternalUrl } from '../lib/safeUrl';
import { useSession } from '../session/session';
import { doctorShortName } from '../lib/format';
import { Avatar, Button, ButtonLink, EmptyState, ErrorState, IconButton, List, ListRow, PageHeader, Segmented, Skeleton } from '../ui/components';
import { payments, type PaymentRow } from '../book/model';
import { downloadCsv } from '../lib/csv';
import { lagosYmd } from '../data/referrals';
import { examLabel } from '../domain/status';
import { ShareSheet } from './daily';

const EarningsPanel = lazy(() => import('./earnings').then((m) => ({ default: m.EarningsPanel })));

/** Payments: what patients pay for their scans, and (with commission on) what the doctor earns. */
export function PaymentsPage() {
  const [params, setParams] = useSearchParams();
  const view = features.phase7Api && params.get('tab') === 'earnings' ? 'earnings' : 'patients';
  const setView = (v: 'patients' | 'earnings') => setParams(v === 'earnings' ? { tab: 'earnings' } : {}, { replace: true });
  return (
    <>
      <PageHeader title="Payments" />
      {features.phase7Api ? (
        <Segmented label="Payments" full value={view} onChange={setView} options={[{ value: 'patients', label: 'Patient payments' }, { value: 'earnings', label: 'Your earnings' }]} />
      ) : null}
      {view === 'earnings'
        ? <Suspense fallback={<><Skeleton h={120} r={20} /><Skeleton h={240} r={20} /></>}><EarningsPanel /></Suspense>
        : <PatientPayments />}
    </>
  );
}

function exportCsv(rows: PaymentRow[]) {
  downloadCsv(`refbyresq-payments-${lagosYmd(new Date())}.csv`, [
    ['Referral', 'Patient', 'Scan', 'Centre', 'Amount (NGN)', 'Status', 'Paid on', 'Referred on'],
    ...rows.map((x) => [x.r.referralId, x.r.patientName, [x.r.scanType, x.r.bodyPart].filter(Boolean).join(' · '), x.r.facilityName ?? '', x.amount, x.paid ? 'Paid' : 'Waiting',
      x.paidAt ? lagosYmd(new Date(x.paidAt)) : '', x.r.createdAt ? lagosYmd(new Date(x.r.createdAt)) : '']),
  ]);
}

function PatientPayments() {
  const refs = useReferrals();
  const cur = useLocalCurrency();
  const [tab, setTab] = useState<'unpaid' | 'paid'>('unpaid');
  const [remind, setRemind] = useState<ReferralV3 | null>(null);
  const { user } = useSession();
  const p = useMemo(() => payments(refs.data), [refs.data]);
  const rows = tab === 'unpaid' ? p.unpaid : p.paid;

  return (
    <>
      {refs.loading ? <><Skeleton h={96} r={20} /><Skeleton h={240} r={20} /></>
        : refs.error && !refs.data ? <div className="card"><ErrorState problem={describeProblem(refs.error)} onRetry={refs.reload} /></div>
        : (
          <>
            <div className="pay-stats">
              <button type="button" className={`pay-stat card${tab === 'unpaid' ? ' on' : ''}`} onClick={() => setTab('unpaid')}>
                <span>Waiting for payment</span>
                <b className="tnum">{formatTotal(p.totals.awaiting, cur)}</b>
                <small>{p.totals.awaitingCount} {p.totals.awaitingCount === 1 ? 'patient' : 'patients'}</small>
              </button>
              <button type="button" className={`pay-stat card${tab === 'paid' ? ' on' : ''}`} onClick={() => setTab('paid')}>
                <span>Paid this month</span>
                <b className="tnum">{formatTotal(p.totals.paidMonth, cur)}</b>
                <small>{p.totals.paidMonthCount} {p.totals.paidMonthCount === 1 ? 'patient' : 'patients'}</small>
              </button>
            </div>
            <div className="pay-tools">
              <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'unpaid', label: 'Waiting' }, { value: 'paid', label: 'Paid' }]} />
              {p.unpaid.length + p.paid.length ? <Button size="sm" icon="download" onClick={() => exportCsv([...p.unpaid, ...p.paid])}>Download CSV</Button> : null}
            </div>
            {rows.length ? (
              <List label={tab === 'unpaid' ? 'Waiting for payment' : 'Paid'}>
                {rows.map((x) => <PayRow key={x.r.referralId} x={x} onRemind={() => setRemind(x.r as ReferralV3)} />)}
              </List>
            ) : (
              <div className="card">
                <EmptyState icon="payments" title={tab === 'unpaid' ? 'Nobody is waiting to pay' : 'No payments yet'}
                  body={tab === 'unpaid' ? 'Patients with a booked centre appear here until they pay.' : 'Payments show here as patients pay.'} />
              </div>
            )}
          </>
        )}
      {remind ? <ShareSheet open onClose={() => setRemind(null)} referral={remind} link={safeExternalUrl(remind.referralLink)} doctor={doctorShortName(user?.fullname)} /> : null}
    </>
  );
}

function PayRow({ x, onRemind }: { x: PaymentRow; onRemind: () => void }) {
  const r = x.r;
  const sub = `${examLabel(r)} · ${r.facilityName}`;
  return (
    <ListRow
      to={x.paid ? `/referrals/${encodeURIComponent(r.referralId)}/receipt` : `/referrals/${encodeURIComponent(r.referralId)}`}
      leading={<Avatar name={r.patientName} tone={x.paid ? 'done' : x.overdueDays >= 2 ? 'stopped' : 'progress'} />}
      title={r.patientName}
      subtitle={x.paid ? `${sub} · paid ${formatRelative(x.paidAt ?? r.updatedAt)}` : `${sub} · ${x.overdueDays === 0 ? 'today' : `${x.overdueDays} ${x.overdueDays === 1 ? 'day' : 'days'}`}`}
      trailing={<b className="tnum pay-amt">{formatNaira(x.amount)}</b>}
      aside={!x.paid && (r.patientPhone || r.patientEmail) ? <IconButton icon="bell" label={`Remind ${r.patientName}`} className="icon-btn-sm" onClick={onRemind} /> : undefined}
    />
  );
}

/* ---------- payment confirmation (print) ---------- */
export function ReceiptPage() {
  const { id = '' } = useParams();
  const refs = useReferrals();
  const r = refs.data?.find((x) => x.referralId === id) as ReferralV3 | undefined;
  if (refs.loading) return <div className="solo"><Skeleton w={300} h={300} /></div>;
  if (!r) return <div className="solo"><EmptyState icon="search" title="Referral not found" action={<ButtonLink to="/payments" variant="primary">Payments</ButtonLink>} /></div>;
  if (r.paymentStatus !== 'Paid') {
    return <div className="solo"><EmptyState icon="payments" title="Not paid yet" body="A confirmation is ready once the patient pays." action={<ButtonLink to={`/referrals/${encodeURIComponent(r.referralId)}`} variant="primary">Open referral</ButtonLink>} /></div>;
  }
  const d = r.paymentDetails;
  return (
    <div className="req-page">
      <div className="req-tools no-print">
        <ButtonLink to="/payments" variant="quiet" icon="chevronLeft">Payments</ButtonLink>
        <Button variant="primary" icon="download" onClick={() => window.print()}>Print or save as PDF</Button>
      </div>
      <article className="req receipt" aria-label="Payment confirmation">
        <header className="req-head">
          <div className="req-brand"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={36} height={36} /><div><b>Payment confirmation</b><span>RefByResQ · ResQ Health</span></div></div>
          <div className="req-id"><span>Referral</span><b className="tnum">{r.referralId}</b></div>
        </header>
        <div className="receipt-amount"><span>Paid</span><b className="tnum">{formatNaira(r.facilityPrice)}</b></div>
        <dl className="req-kv">
          <div><dt>Patient</dt><dd>{r.patientName}</dd></div>
          <div><dt>Scan</dt><dd>{examLabel(r)}</dd></div>
          <div><dt>Centre</dt><dd>{r.facilityName}</dd></div>
          <div><dt>Appointment</dt><dd>{r.slot?.display || '—'}</dd></div>
          <div><dt>Paid on</dt><dd>{d?.paidAt ? formatDate(d.paidAt) : '—'}</dd></div>
          <div><dt>Method</dt><dd>{d?.method || '—'}</dd></div>
          <div><dt>Reference</dt><dd className="tnum break">{d?.reference || '—'}</dd></div>
        </dl>
        <footer className="req-foot">This confirms the patient's payment as recorded by ResQ. It is not a tax invoice; the centre issues the patient's receipt.</footer>
      </article>
    </div>
  );
}
