import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import {
  Avatar, Banner, Button, Chip, CountBadge, EmptyState, ErrorState, IconButton, List, ListRow,
  PageHeader, Segmented, Sheet, Skeleton, StateChip, TextField, useToast,
} from './components';
import { bookingState, paymentState, deliveryState } from '../domain/status';
import { mockReferrals } from '../api/mock/data';

const meta: Meta = { title: 'RefByResQ/Components' };
export default meta;
type S = StoryObj;

const stack = { display: 'flex', flexDirection: 'column' as const, gap: 20, maxWidth: 520 };
const row = { display: 'flex', gap: 10, flexWrap: 'wrap' as const, alignItems: 'center' };

export const Buttons: S = {
  render: () => (
    <div style={stack}>
      <div style={row}><Button variant="primary" icon="plus">Refer a patient</Button><Button>Drafts (2)</Button><Button variant="quiet">Not now</Button><Button variant="danger" icon="logout">Sign out</Button></div>
      <div style={row}><Button variant="primary" loading>Sending</Button><Button disabled>Disabled</Button><Button size="sm">Remind</Button><Button size="lg" variant="primary">Review now</Button></div>
      <div style={row}><IconButton icon="bell" label="Notifications" badge={3} /><IconButton icon="close" label="Close" /><CountBadge count={2} /><CountBadge count={140} /></div>
    </div>
  ),
};

export const Statuses: S = {
  render: () => (
    <div style={stack}>
      <div style={row}><Chip>Not initiated</Chip><Chip tone="progress">Pending</Chip><Chip tone="done">Paid</Chip><Chip tone="stopped">Failed</Chip><Chip size="sm" tone="progress">Small</Chip></div>
      {mockReferrals.slice(0, 5).map((r) => {
        const d = deliveryState(r);
        return (
          <div key={r.referralId} style={row}>
            <b style={{ width: 140, color: 'var(--text)' }}>{r.patientName}</b>
            <StateChip state={bookingState(r)} prefix="Booking" />
            <StateChip state={paymentState(r)} prefix="Payment" />
            {d ? <StateChip state={d} prefix="Delivery" /> : null}
          </div>
        );
      })}
    </div>
  ),
};

export const GroupedList: S = {
  render: () => (
    <div style={stack}>
      <List label="Needs you">
        <ListRow to="/r/1" leading={<Avatar name="Chidi Okafor" tone="progress" />} title="Chidi Okafor" subtitle="Unpaid · 3 days" />
        <ListRow to="/r/2" leading={<Avatar name="Halima Bello" tone="stopped" />} title="Halima Bello" subtitle="Booking failed" />
        <ListRow leading={<Avatar icon="results" tone="done" />} title="2 reports ready" subtitle="Harbour Point Diagnostics" trailing={<Chip size="sm" tone="done">New</Chip>} chevron />
      </List>
    </div>
  ),
};

export const Fields: S = {
  render: () => (
    <div style={stack}>
      <TextField label="Phone number" inputMode="tel" autoComplete="tel" placeholder="0803 000 0000" hint="We send a 6-digit code by SMS." />
      <TextField label="Email" type="email" optional autoComplete="email" />
      <TextField label="Code" inputMode="numeric" autoComplete="one-time-code" error="That code is not right. 2 tries left." defaultValue="123455" />
      <SegmentedDemo />
    </div>
  ),
};

function SegmentedDemo() {
  const [v, setV] = useState<'system' | 'light' | 'dark'>('system');
  return <Segmented label="Theme" full value={v} onChange={setV} options={[{ value: 'system', label: 'System', icon: 'monitor' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }]} />;
}

export const Feedback: S = {
  render: () => (
    <div style={stack}>
      <Banner tone="danger" icon="wifiOff">You are offline. Nothing can be sent until you are back.</Banner>
      <Banner tone="progress" icon="shield" onDismiss={() => {}}><b>Licence in review.</b> You can still send referrals.</Banner>
      <div className="card"><EmptyState icon="referrals" title="No referrals yet" body="Refer your first patient. It takes about a minute." action={<Button variant="primary" icon="plus">Refer a patient</Button>} /></div>
      <div className="card"><ErrorState problem={{ title: 'This is taking too long', detail: 'Your connection may be slow. Try again.', retryable: true }} onRetry={() => {}} /></div>
      <div className="card" style={{ padding: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
        <Skeleton w={42} h={42} r={42} delay={0} /><div style={{ flex: 1, display: 'grid', gap: 8 }}><Skeleton w="60%" delay={0} /><Skeleton w="40%" h={12} delay={0} /></div>
      </div>
      <ToastDemo />
    </div>
  ),
};

function ToastDemo() {
  const toast = useToast();
  return (
    <div style={row}>
      <Button onClick={() => toast({ tone: 'done', title: 'Referral sent', body: 'Chidi gets the link by SMS.' })}>Show success toast</Button>
      <Button onClick={() => toast({ tone: 'danger', title: 'Could not send', body: 'Nothing was sent. Try again.' })}>Show error toast</Button>
    </div>
  );
}

export const SheetDialog: S = {
  render: () => {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open sheet</Button>
        <Sheet open={open} onClose={() => setOpen(false)} title="Cancel this referral?" footer={<><Button variant="danger" full>Cancel referral</Button><Button variant="quiet" full onClick={() => setOpen(false)}>Keep it</Button></>}>
          <p>Chidi will get a message that the referral was cancelled. You can refer again at any time.</p>
        </Sheet>
      </>
    );
  },
};

export const Header: S = {
  render: () => <PageHeader eyebrow="Tuesday, 15 December" title="Good afternoon, Dr Nwosu" actions={<Button variant="primary" icon="plus">Refer a patient</Button>} back={{ to: '/home', label: 'Home' }} />,
};
