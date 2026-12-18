import { features } from '../lib/features';
import { reportError } from '../lib/telemetry';
import { CriticalGate } from '../results/CriticalGate';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate, useRouteError, useSearchParams } from 'react-router-dom';
import { useSession } from '../session/session';
import { InstallCard } from '../pwa/InstallCard';
import { Avatar, Button, ButtonLink, EmptyState, ErrorState, List, ListRow, PageHeader, Spinner } from '../ui/components';
import { type IconName } from '../ui/Icon';
import { describeProblem } from '../api/errors';
import { safeNext } from '../lib/redirect';

/* ---------- Guards and full-screen states ---------- */

export function Splash() {
  return (
    <div className="solo" aria-busy="true">
      <div className="solo-card">
        <img className="splash-mark" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={64} height={64} />
        <span className="visually-hidden" role="status">Loading RefByResQ</span>
      </div>
    </div>
  );
}

export function RequireSession({ children, skipProfileGate }: { children: ReactNode; skipProfileGate?: boolean }) {
  const { state } = useSession();
  const location = useLocation();
  if (state.status === 'checking') return <Splash />;
  if (state.status === 'signed-out') {
    // The website's "Continue with Google" lands on /?auth=google
    if (new URLSearchParams(location.search).get('auth') === 'google') return <Navigate to="/sign-in?auth=google" replace />;
    const next = encodeURIComponent(location.pathname + location.search);
    const reason = state.reason ? `&reason=${state.reason}` : '';
    return <Navigate to={`/sign-in?next=${next}${reason}`} replace />;
  }
  // Missing practice details are asked for on Home ("things to do"), never by blocking a page.
  void skipProfileGate;
  return <>{children}<CriticalGate /></>;
}

/** /auth/handoff?code=… from the website. The single-use code leaves the address bar immediately. */
export function HandoffPage() {
  const { exchangeHandoff } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const ran = useRef(false);
  const [error, setError] = useState<unknown>(null);
  const code = params.get('code');
  const next = safeNext(params.get('next'));

  useEffect(() => {
    if (ran.current) return; // React strict mode runs effects twice in development; the code is single-use
    ran.current = true;
    window.history.replaceState(null, '', window.location.pathname.replace(/\?.*$/, ''));
    if (!code || code.length > 200) {
      setError(new Error('missing'));
      return;
    }
    exchangeHandoff(code).then(() => navigate(next, { replace: true }), setError);
  }, [code, exchangeHandoff, navigate, next]);

  if (!error) return <Splash />;
  return (
    <div className="solo">
      <div className="solo-card">
        <ErrorState problem={{ ...describeProblem(error), title: 'This sign-in link has expired', detail: 'Links from the website work once and only for a minute. Please sign in again.', retryable: false }} />
        <ButtonLink to="/sign-in" variant="primary" full size="lg">Sign in</ButtonLink>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="solo">
      <div className="solo-card">
        <EmptyState icon="search" title="Page not found" body="The link may be wrong, or the page has moved." action={<ButtonLink to="/home" variant="primary">Go home</ButtonLink>} />
      </div>
    </div>
  );
}

/** Errors thrown while rendering a route. After a deploy, old screens can fail to load: offer a reload. */
export function RouteError() {
  const err = useRouteError();
  const message = err instanceof Error ? err.message : '';
  const staleBuild = /dynamically imported module|Importing a module script failed|Failed to fetch dynamically/i.test(message);
  useEffect(() => { if (!staleBuild && err) reportError(err, 'route'); }, [err, staleBuild]);
  return (
    <div className="solo">
      <div className="solo-card">
        {staleBuild ? (
          <EmptyState icon="download" title="RefByResQ has been updated" body="Reload to get the latest version." action={<Button variant="primary" onClick={() => window.location.reload()}>Reload</Button>} />
        ) : (
          <ErrorState problem={{ title: 'This screen could not open', detail: 'Something went wrong on this page. Your data is safe.', retryable: true }} onRetry={() => window.location.reload()} />
        )}
        <ButtonLink to="/home" variant="quiet">Go home</ButtonLink>
      </div>
    </div>
  );
}

/* ---------- Pages inside the shell ---------- */

export function MorePage() {
  const { signOut } = useSession();
  const items: [string, string, IconName][] = [
    ['/patients', 'Patients', 'patients'],
    ['/appointments', 'Appointments', 'calendar'],
    ['/payments', 'Payments', 'payments'],
    ...(features.resultsApi ? [['/notifications', 'Notifications', 'bell'] as [string, string, IconName]] : []),
    ['/profile', 'Profile', 'user'],
    ['/settings', 'Settings', 'settings'],
    ['/support', 'Support', 'help'],
  ];
  return (
    <>
      <PageHeader title="More" />
      <List label="More">
        {items.map(([to, label, icon]) => <ListRow key={to} to={to} title={label} leading={<Avatar icon={icon} size={38} />} />)}
      </List>
      <InstallCard />
      <Button variant="danger" full icon="logout" onClick={() => signOut('manual')}>Sign out</Button>
    </>
  );
}

export { Spinner };
