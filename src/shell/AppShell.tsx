import { useNotices, useResults } from '../results/data';
import { features } from '../lib/features';
import { safePhotoUrl } from '../lib/photo';
import { invalidate } from '../data/store';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '../ui/Icon';
import { Avatar, Banner, Button, CountBadge } from '../ui/components';
import { useSession } from '../session/session';
import { useIdle } from '../session/idle';
import { useTheme } from '../theme/theme';
import { usePwa } from '../pwa/pwa';
import { useOnline } from './useOnline';
import { env } from '../lib/env';
import { doctorShortName } from '../lib/format';
import { attentionList, useReferrals } from '../data/referrals';

interface NavItem { to: string; label: string; icon: IconName; count?: number }

// Counts arrive with real data in Phase 2; the shell already knows where they go.
const PRIMARY: NavItem[] = [
  { to: '/home', label: 'Home', icon: 'home' },
  { to: '/referrals', label: 'Referrals', icon: 'referrals' },
  { to: '/results', label: 'Results', icon: 'results' },
  { to: '/patients', label: 'Patients', icon: 'patients' },
  { to: '/appointments', label: 'Appointments', icon: 'calendar' },
  { to: '/payments', label: 'Payments', icon: 'payments' },
];
const SECONDARY: NavItem[] = [
  ...(features.resultsApi ? [{ to: '/notifications', label: 'Notifications', icon: 'bell' as const }] : []),
  { to: '/support', label: 'Support', icon: 'help' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];
const TABS: NavItem[] = [PRIMARY[0]!, PRIMARY[1]!, PRIMARY[2]!, { to: '/more', label: 'More', icon: 'grid' }];

export function AppShell() {
  const { state, user, signOut, refresh } = useSession();
  const { theme, setPref } = useTheme();
  const online = useOnline();
  const { needRefresh, applyUpdate, dismissUpdate } = usePwa();
  const [idle, wake] = useIdle(env.idleLockMinutes, true);
  const [hidden, setHidden] = useState(false);
  const keyboardOpen = useKeyboardOpen();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  // Cover patient data while the app is in the background (app switcher snapshots, shoulder surfing).
  useEffect(() => {
    const on = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  // On every page change: scroll to top and move focus to the page title for screen readers.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    const t = setTimeout(() => {
      const h1 = mainRef.current?.querySelector<HTMLElement>('h1');
      h1?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(t);
  }, [location.pathname]);

  const refs = useReferrals(); // warms the cache for every screen and feeds the counts
  const needs = attentionList(refs.data).length;
  const results = useResults();
  const notices = useNotices();
  const toReview = (results.data?.results ?? []).filter((r) => !r.reviewedAt).length;
  const counts: Record<string, number> = { '/referrals': needs, '/results': toReview, '/notifications': notices.data?.unread ?? 0 };
  const withCount = (n: NavItem): NavItem => (counts[n.to] ? { ...n, count: counts[n.to] } : n);
  // New results and notifications arrive without a reload: check every minute while visible.
  useEffect(() => {
    if (!features.resultsApi) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') { invalidate('results'); invalidate('notices'); }
    }, 60_000);
    return () => clearInterval(t);
  }, []);
  const unconfirmed = state.status === 'signed-in' && !state.confirmed;

  // When the connection comes back, confirm the saved session with the server.
  useEffect(() => {
    if (online && unconfirmed) void refresh();
  }, [online, unconfirmed, refresh]);
  const name = user?.fullname ?? '';

  return (
    <div className={`shell${keyboardOpen ? ' kb-open' : ''}`}>
      <a href="#main" className="skip-link">Skip to content</a>

      <aside className="sidebar" aria-label="Main">
        <div className="brand-strip" aria-hidden="true" />
        <Link to="/home" className="brand" aria-label="RefByResQ home">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={34} height={34} />
          <span className="brand-text"><b>RefByResQ</b><span>by ResQ Health</span></span>
        </Link>
        <nav className="nav-group" aria-label="Primary">
          {PRIMARY.map((n) => <SideLink key={n.to} item={withCount(n)} />)}
        </nav>
        <div className="side-spacer" />
        <nav className="nav-group" aria-label="Secondary">
          {SECONDARY.map((n) => <SideLink key={n.to} item={n} />)}
        </nav>
        <button type="button" className="nav-item theme-toggle" onClick={() => setPref(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} /><span className="nav-label">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
        </button>
        <Link to="/profile" className="side-profile" aria-label="Your profile">
          <Avatar name={name} tone="progress" size={40} src={safePhotoUrl((user as { photoUrl?: string } | null)?.photoUrl)} />
          <span className="nav-label side-profile-text"><b>{name ? `Dr ${name.replace(/^dr\.?\s+/i, '')}` : 'Your profile'}</b><span>{user?.specialty ?? ''}</span></span>
        </Link>
      </aside>

      <main id="main" ref={mainRef} className={`main${idle || hidden ? ' privacy-blur' : ''}`} tabIndex={-1} aria-hidden={idle || undefined}>
        <div className="system-banners">
          {!online ? <Banner tone="danger" icon="wifiOff">You are offline. You can look around; nothing can be sent until you are back.</Banner> : null}
          {online && unconfirmed ? <Banner tone="progress" icon="refresh">Showing saved details. Reconnecting to ResQ.</Banner> : null}
          {needRefresh ? (
            <Banner tone="progress" icon="download" action={<Button size="sm" variant="primary" onClick={applyUpdate}>Update</Button>} onDismiss={dismissUpdate}>
              A new version of RefByResQ is ready.
            </Banner>
          ) : null}
        </div>
        <div className="page"><Outlet /></div>
      </main>

      <nav className="tabbar" aria-label="Main">
        <div className="tab-capsule">
          {TABS.map(withCount).map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `tab${isActive || (t.to === '/more' && inMore(location.pathname)) ? ' on' : ''}`}>
              <Icon name={t.icon} size={22} />
              <span>{t.label}</span>
              {t.count ? <span className="tab-badge"><CountBadge count={t.count} /></span> : null}
            </NavLink>
          ))}
        </div>
      </nav>

      {idle ? (
        <div className="lock" role="dialog" aria-modal="true" aria-labelledby="lock-title">
          <div className="lock-card">
            <span className="lock-icon"><Icon name="lock" size={26} /></span>
            <h2 id="lock-title" className="display">Still there?</h2>
            <p>We hid patient details after {env.idleLockMinutes} minutes without activity.</p>
            <Button variant="primary" full size="lg" onClick={wake} autoFocus>Continue as {doctorShortName(name)}</Button>
            <Button variant="quiet" full onClick={() => signOut('manual')}>Not you? Sign out</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SideLink({ item }: { item: NavItem }) {
  return (
    <NavLink to={item.to} className={({ isActive }) => `nav-item${isActive ? ' on' : ''}`} aria-label={item.label}>
      <Icon name={item.icon} />
      <span className="nav-label">{item.label}</span>
      {item.count ? <span className="nav-count"><CountBadge count={item.count} /></span> : null}
    </NavLink>
  );
}

const MORE_SECTIONS = ['/patients', '/appointments', '/payments', '/notifications', '/support', '/settings', '/profile'];
/** Pages reached through More keep the More tab lit, so the doctor always knows where they are. */
function inMore(path: string): boolean {
  return MORE_SECTIONS.some((p) => path === p || path.startsWith(p + '/'));
}

/** On phones the on-screen keyboard covers the bottom; hide the tab bar while typing. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const isField = (el: EventTarget | null) => el instanceof HTMLElement && el.matches('input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]');
    const onIn = (e: FocusEvent) => setOpen(isField(e.target));
    const onOut = () => setTimeout(() => setOpen(isField(document.activeElement)), 50);
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, []);
  return open;
}

/** Used by pages that need to send the doctor somewhere after an action. */
export function useGo() {
  return useNavigate();
}
