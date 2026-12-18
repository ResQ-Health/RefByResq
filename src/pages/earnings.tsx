// Commission on referrals (paid like provider payouts) and the bank account payouts go to.
// Adding or changing the bank account always needs a code sent to the doctor's own phone or email.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Bank, BankAccount, CommissionItem, CommissionStatus, EarningsSummary, Payout } from '../contract/contract';
import { api, ApiFailure } from '../api/client';
import { describeProblem } from '../api/errors';
import { useResource, invalidate } from '../data/store';
import { useSession } from '../session/session';
import { Avatar, Banner, Button, Chip, EmptyState, ErrorState, List, ListRow, PageHeader, Segmented, Sheet, Skeleton, TextField, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { FormActions, FormSection } from '../ui/forms';
import { formatDate, formatNaira, formatTotal } from '../lib/format';
import { useLocalCurrency } from '../lib/currency';
import { features } from '../lib/features';
import { fmtClock } from '../auth/validation';
import type { Tone } from '../domain/status';
import './earnings.css';

const STATUS: Record<CommissionStatus, { text: string; tone: Tone }> = {
  pending: { text: 'Pending', tone: 'progress' },
  available: { text: 'Ready to pay', tone: 'done' },
  paid: { text: 'Paid', tone: 'neutral' },
  reversed: { text: 'Reversed', tone: 'stopped' },
};
const PAYOUT: Record<Payout['status'], { text: string; tone: Tone }> = {
  scheduled: { text: 'Scheduled', tone: 'progress' },
  processing: { text: 'Processing', tone: 'progress' },
  paid: { text: 'Paid', tone: 'done' },
  failed: { text: 'Failed', tone: 'stopped' },
};

function useEarnings() {
  return useResource(features.phase7Api ? 'earnings' : null, async (signal) => api('GET /earnings', { signal }));
}
function useBankAccount() {
  return useResource(features.phase7Api ? 'bank-account' : null, async (signal) => (await api('GET /payouts/bank-account', { signal })).account);
}

function longDay(ymd: string) {
  const d = new Date(ymd.length === 10 ? `${ymd}T12:00:00+01:00` : ymd);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

/** The earnings tab of Payments: commission on referrals and payouts. */
export function EarningsPanel() {
  const res = useEarnings();
  const cur = useLocalCurrency();
  const bank = useBankAccount();
  const [tab, setTab] = useState<'commission' | 'payouts'>('commission');
  const s: EarningsSummary | undefined = res.data?.summary;
  const items: CommissionItem[] = res.data?.items ?? [];
  const payouts: Payout[] = res.data?.payouts ?? [];
  return (
    <>
      {res.error && !res.data ? <div className="card"><ErrorState problem={describeProblem(res.error)} onRetry={res.reload} /></div> : null}
      {!bank.loading && bank.data === null ? (
        <Banner tone="progress" icon="bank" action={<Link className="btn btn-primary btn-sm" to="/payments/bank">Add bank account</Link>}>Add a bank account so we can pay your commission.</Banner>
      ) : null}
      <div className="earn-cards">
        <div className="earn-card earn-main">
          <span>Ready to pay</span>
          {s ? <b className="tnum">{formatTotal(s.available, cur)}</b> : <Skeleton w={140} h={34} />}
          <small>{s?.nextPayoutOn ? `Next payout ${longDay(s.nextPayoutOn)}` : 'Paid out on the next payout day'}{s && s.available > 0 && s.available < s.minimumPayout ? ` · rolls over below ${formatNaira(s.minimumPayout)}` : ''}</small>
        </div>
        <div className="earn-card"><span>Pending</span>{s ? <b className="tnum">{formatTotal(s.pending, cur)}</b> : <Skeleton w={100} h={26} />}<small>Paid, scan not done yet</small></div>
        <div className="earn-card"><span>Paid to you</span>{s ? <b className="tnum">{formatTotal(s.paidTotal, cur)}</b> : <Skeleton w={100} h={26} />}<small>All time</small></div>
      </div>
      {bank.data ? (
        <Link to="/payments/bank" className="card bank-chip">
          <Avatar icon="bank" size={40} />
          <span><b>{bank.data.bankName}</b><small><span className="tnum">···· {bank.data.last4}</span> · {bank.data.accountName}</small></span>
          <span className="muted small">Change</span><Icon name="chevronRight" size={18} />
        </Link>
      ) : null}
      {s?.ratePercent ? <p className="muted small earn-note">You earn {s.ratePercent}% of each scan your patients pay for. It becomes ready to pay once the centre marks the scan done.</p> : null}
      <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'commission', label: 'Commission' }, { value: 'payouts', label: 'Payouts' }]} />
      {res.loading && !res.data ? <Skeleton h={180} r={20} /> : tab === 'commission' ? (
        items.length ? (
          <List label="Commission">
            {items.map((c) => (
              <ListRow key={c.id} to={`/referrals/${encodeURIComponent(c.referralId)}`}
                leading={<Avatar name={c.patientName} tone={STATUS[c.status].tone} />}
                title={c.patientName} subtitle={`${c.scan} · ${c.centre} · ${formatDate(c.createdAt)}`}
                trailing={<span className="earn-amt"><b className="tnum">{formatNaira(c.amount)}</b><Chip tone={STATUS[c.status].tone} size="sm">{STATUS[c.status].text}</Chip></span>} />
            ))}
          </List>
        ) : <div className="card"><EmptyState icon="wallet" title="No commission yet" body="When a patient you referred pays for their scan, your commission shows here." /></div>
      ) : (
        payouts.length ? (
          <List label="Payouts">
            {payouts.map((p) => (
              <ListRow key={p.id} leading={<Avatar icon="bank" tone={PAYOUT[p.status].tone} />}
                title={<span className="tnum">{formatNaira(p.amount)}</span>}
                subtitle={`${p.bankName} ···· ${p.last4} · ${longDay(p.paidAt ?? p.scheduledFor)}${p.reference ? ` · Ref ${p.reference}` : ''}${p.failureReason ? ` · ${p.failureReason}` : ''}`}
                trailing={<Chip tone={PAYOUT[p.status].tone} size="sm">{PAYOUT[p.status].text}</Chip>} />
            ))}
          </List>
        ) : <div className="card"><EmptyState icon="bank" title="No payouts yet" body="Payouts are sent to your bank account on payout days." /></div>
      )}
    </>
  );
}

/* ---------- Bank account ---------- */
type Stage = 'view' | 'details' | 'code';

export function BankAccountPage() {
  if (!features.phase7Api) {
    return (
      <>
        <PageHeader title="Bank account" back={{ to: '/payments', label: 'Payments' }} />
        <div className="narrow"><Banner tone="neutral" icon="info">Commission payouts arrive when the ResQ server is updated.</Banner></div>
      </>
    );
  }
  return <BankAccountForm />;
}

function BankAccountForm() {
  const { user } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const current = useBankAccount();
  const banks = useResource('banks', async (signal) => (await api('GET /payouts/banks', { signal })).banks, 24 * 60 * 60 * 1000);
  const [stage, setStage] = useState<Stage>('view');
  const [bank, setBank] = useState<Bank | null>(null);
  const [number, setNumber] = useState('');
  const [name, setName] = useState<{ for: string; value: string } | null>(null);
  const [resolving, setResolving] = useState(false);
  const [errs, setErrs] = useState<{ bank?: string; number?: string; code?: string; form?: string }>({});
  const [picker, setPicker] = useState(false);
  const [sent, setSent] = useState<{ to: string; resendAt: number; left: number } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!sent || sent.resendAt <= Date.now()) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [sent]);
  const key = bank ? `${bank.code}:${number}` : '';
  const seq = useRef(0);

  // As soon as the number has 10 digits, look up the account name.
  useEffect(() => {
    if (!bank || !/^\d{10}$/.test(number) || name?.for === key) return;
    const mine = ++seq.current;
    setResolving(true);
    setErrs((e) => ({ ...e, number: undefined }));
    api('POST /payouts/bank-account/resolve', { body: { bankCode: bank.code, accountNumber: number } })
      .then((r) => { if (mine === seq.current) setName({ for: key, value: r.accountName }); })
      .catch((e) => { if (mine === seq.current) setErrs((x) => ({ ...x, number: e instanceof ApiFailure ? (e.body?.message || 'We could not check that account.') : describeProblem(e).detail })); })
      .finally(() => { if (mine === seq.current) setResolving(false); });
  }, [bank, number, key, name?.for]);

  if (current.loading && current.data === undefined) return <><PageHeader title="Bank account" back={{ to: '/payments?tab=earnings', label: 'Payments' }} /><Skeleton h={200} r={20} /></>;
  const acct: BankAccount | null = current.data ?? null;
  const editing = stage !== 'view' || !acct;
  const nameOk = name?.for === key ? name.value : '';

  const toCode = async () => {
    const e: typeof errs = {};
    if (!bank) e.bank = 'Choose your bank.';
    if (!/^\d{10}$/.test(number)) e.number = 'Account numbers have 10 digits.';
    else if (!nameOk && !resolving) e.number = errs.number || 'We could not confirm the account name yet.';
    setErrs(e);
    if (Object.keys(e).length || resolving) return;
    await sendCode(false);
  };
  const sendCode = async (isResend: boolean) => {
    setBusy(true);
    setErrs({});
    try {
      const r = await api('POST /payouts/bank-account/code', { body: { isResend } });
      setSent({ to: r.sentTo, resendAt: r.resendAt, left: r.resendsLeft });
      setStage('code');
      setCode('');
      setTimeout(() => document.getElementById('bank-code')?.focus(), 50);
    } catch (e) {
      setErrs({ form: e instanceof ApiFailure ? (e.body?.message || 'Could not send a code.') : describeProblem(e).detail });
    } finally { setBusy(false); }
  };
  const save = async () => {
    if (!/^\d{6}$/.test(code)) return setErrs({ code: 'Enter the 6-digit code.' });
    setBusy(true);
    try {
      await api('PUT /payouts/bank-account', { body: { bankCode: bank!.code, accountNumber: number, code } });
      invalidate('bank-account');
      invalidate('earnings');
      await current.reload();
      toast({ tone: 'done', title: acct ? 'Bank account changed' : 'Bank account added', body: 'We have emailed you about this change.' });
      setStage('view'); setBank(null); setNumber(''); setName(null); setSent(null); setCode('');
      navigate('/payments?tab=earnings');
    } catch (e) {
      if (e instanceof ApiFailure && e.code === 'locked') { setStage('details'); setSent(null); setErrs({ form: 'Too many wrong codes. Ask for a new one.' }); }
      else setErrs({ code: e instanceof ApiFailure ? (e.body?.message || 'That code is not right.') + (typeof e.body?.left === 'number' ? ` ${e.body.left} ${e.body.left === 1 ? 'try' : 'tries'} left.` : '') : describeProblem(e).detail });
    } finally { setBusy(false); }
  };

  const wait = sent ? sent.resendAt - now : 0;
  return (
    <>
      <PageHeader title="Bank account" back={{ to: '/payments?tab=earnings', label: 'Payments' }} />
      <div className="form-stack">
        {acct && stage === 'view' ? (
          <FormSection title="Payouts go to">
            <div className="bank-current">
              <Avatar icon="bank" size={48} />
              <div><b>{acct.bankName}</b><span className="tnum">···· {acct.last4}</span><span>{acct.accountName}</span></div>
            </div>
            <p className="muted small">Changed {formatDate(acct.updatedAt)}. To change it, we send a code to your phone or email first.</p>
            <FormActions><Button variant="primary" onClick={() => setStage('details')}>Change bank account</Button></FormActions>
          </FormSection>
        ) : null}

        {editing && stage !== 'code' ? (
          <>
            <FormSection title={acct ? 'New bank account' : 'Add your bank account'} sub="Use an account in your own name. Commission is paid here.">
              {errs.form ? <Banner tone="danger" icon="alert">{errs.form}</Banner> : null}
              <div className={`field${errs.bank ? ' field-error' : ''}`}>
                <label htmlFor="bank-btn">Bank</label>
                <button id="bank-btn" type="button" className={`select-btn${bank ? '' : ' is-empty'}`} onClick={() => setPicker(true)} aria-haspopup="dialog" aria-invalid={errs.bank ? true : undefined}>
                  <span>{bank?.name ?? 'Choose your bank'}</span><Icon name="chevronRight" size={18} />
                </button>
                {errs.bank ? <p className="field-err" role="alert"><Icon name="alert" size={14} />{errs.bank}</p> : null}
              </div>
              <TextField id="acct" label="Account number" inputMode="numeric" autoComplete="off" maxLength={10} placeholder="10 digits" value={number}
                onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '').slice(0, 10)); setErrs((x) => ({ ...x, number: undefined })); }} error={errs.number} />
              <div className="acct-name" aria-live="polite">
                {resolving ? <span className="muted"><Skeleton w={160} h={16} /></span> : nameOk ? <><Icon name="check" size={18} /><span><small>Account name</small><b>{nameOk}</b></span></> : <span className="muted small">The account name shows here once the number is complete.</span>}
              </div>
              {nameOk && user?.fullname && !nameMatches(nameOk, user.fullname) ? <Banner tone="progress" icon="info">This name is not the same as on your profile. Payouts must go to an account in your name.</Banner> : null}
            </FormSection>
            <p className="field-hint">To confirm it is you, we send a 6-digit code to your phone number and email.</p>
            <FormActions>
              {acct ? <Button variant="secondary" onClick={() => { setStage('view'); setErrs({}); }}>Cancel</Button> : null}
              <Button variant="primary" loading={busy} onClick={() => void toCode()}>Send code</Button>
            </FormActions>
          </>
        ) : null}

        {stage === 'code' && sent && bank ? (
          <>
            <FormSection title="Enter the code" sub={<>We sent it to <b>{sent.to}</b>. It is valid for 10 minutes.</>}>
              <div className="bank-current small-current"><Avatar icon="bank" size={40} /><div><b>{bank.name} ···· {number.slice(-4)}</b><span>{nameOk}</span></div></div>
              <TextField id="bank-code" label="6-digit code" className="code-field" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={code}
                onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setErrs({}); }} error={errs.code} />
              <p className="small">{wait > 0 ? <span className="muted">You can send a new code in {fmtClock(wait)}</span> : sent.left > 0 ? <button type="button" className="link-btn" onClick={() => void sendCode(true)}>Send a new code</button> : <span className="muted">No more codes for now.</span>}</p>
            </FormSection>
            <FormActions>
              <Button variant="secondary" onClick={() => setStage('details')}>Back</Button>
              <Button variant="primary" loading={busy} onClick={() => void save()}>{acct ? 'Change bank account' : 'Save bank account'}</Button>
            </FormActions>
          </>
        ) : null}
      </div>
      <Sheet open={picker} onClose={() => setPicker(false)} title="Your bank">
        <BankPicker banks={banks.data ?? []} loading={banks.loading} value={bank?.code} onPick={(b) => { setBank(b); setName(null); setPicker(false); setErrs((x) => ({ ...x, bank: undefined })); }} />
      </Sheet>
    </>
  );
}


function nameMatches(account: string, profile: string) {
  const words = (s: string) => s.toLowerCase().replace(/^dr\.?\s+/, '').split(/[^a-z]+/).filter((w) => w.length > 1);
  const a = new Set(words(account));
  return words(profile).filter((w) => a.has(w)).length >= 2;
}

function BankPicker({ banks, loading, value, onPick }: { banks: Bank[]; loading: boolean; value?: string; onPick: (b: Bank) => void }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => { const s = q.trim().toLowerCase(); return s ? banks.filter((b) => b.name.toLowerCase().includes(s)) : banks; }, [banks, q]);
  return (
    <>
      <div className="search sheet-search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Search banks" aria-label="Search banks" value={q} onChange={(e) => setQ(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
      </div>
      {loading ? <Skeleton h={200} r={16} /> : (
        <ul className="pick-list" role="listbox" aria-label="Banks">
          {shown.map((b) => <li key={b.code}><button type="button" role="option" aria-selected={b.code === value} className={b.code === value ? 'on' : ''} onClick={() => onPick(b)}><b>{b.name}</b>{b.code === value ? <Icon name="check" size={18} /> : null}</button></li>)}
        </ul>
      )}
      {!loading && !shown.length ? <p className="muted pick-empty">No bank by that name.</p> : null}
    </>
  );
}
