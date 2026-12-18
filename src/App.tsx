import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, createHashRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom';
import { AppShell } from './shell/AppShell';
import * as P from './pages/pages';
import * as A from './auth/AuthPages';
import { env } from './lib/env';
import { Skeleton } from './ui/components';

// Sign-in, the shell and the guards load first. Every other screen loads when it is opened,
// so the first screen on a slow phone connection needs only the small start bundle.
type Mod = Record<string, ComponentType<Record<string, unknown>>>;
function page<M extends Mod>(load: () => Promise<M>, name: keyof M & string) {
  return lazy(async () => ({ default: (await load())[name]! }));
}
const loading = <div className="route-loading" role="status" aria-label="Loading"><Skeleton h={28} w="40%" /><Skeleton h={160} r={20} /><Skeleton h={120} r={20} /></div>;
const S = (el: ReactNode) => <Suspense fallback={loading}>{el}</Suspense>;

const daily = () => import('./pages/daily') as unknown as Promise<Mod>;
const D = {
  HomePage: page(daily, 'HomePage'), ReferralsPage: page(daily, 'ReferralsPage'), ReferralDetailPage: page(daily, 'ReferralDetailPage'),
  RequisitionPage: page(daily, 'RequisitionPage'), PatientsPage: page(daily, 'PatientsPage'), PatientDetailPage: page(daily, 'PatientDetailPage'), AppointmentsPage: page(daily, 'AppointmentsPage'),
};
const profile = () => import('./pages/profile') as unknown as Promise<Mod>;
const ProfilePage = page(profile, 'ProfilePage'), ProfileEditPage = page(profile, 'ProfileEditPage'), WelcomePage = page(profile, 'WelcomePage');
const refer = () => import('./refer/ReferFlow') as unknown as Promise<Mod>;
const ReferStart = page(refer, 'ReferStart'), ReferStepPage = page(refer, 'ReferStepPage');
const SentPage = page(() => import('./refer/ReferralActions') as unknown as Promise<Mod>, 'SentPage');
const creds = () => import('./pages/credentials') as unknown as Promise<Mod>;
const LicencePage = page(creds, 'LicencePage'), SignaturePage = page(creds, 'SignaturePage');
const pay = () => import('./pages/payments') as unknown as Promise<Mod>;
const PaymentsPage = page(pay, 'PaymentsPage'), ReceiptPage = page(pay, 'ReceiptPage');
const account = () => import('./pages/account') as unknown as Promise<Mod>;
const DevicesPage = page(account, 'DevicesPage'), PasswordSettingsPage = page(account, 'PasswordSettingsPage'), ContactChangePage = page(account, 'ContactChangePage');
const centre = () => import('./book/CentrePage') as unknown as Promise<Mod>;
const CentrePage = page(centre, 'CentrePage');
const earn = () => import('./pages/earnings') as unknown as Promise<Mod>;
const BankAccountPage = page(earn, 'BankAccountPage');
const SettingsPage = page(() => import('./pages/settingsRoute') as unknown as Promise<Mod>, 'SettingsPage');
const support = () => import('./pages/support') as unknown as Promise<Mod>;
const SupportPage = page(support, 'SupportPage'), NewTicketPage = page(support, 'NewTicketPage');
const results = () => import('./results/ResultsPages') as unknown as Promise<Mod>;
const ResultsPage = page(results, 'ResultsPage'), ResultPage = page(results, 'ResultPage'), NotificationsPage = page(results, 'NotificationsPage'), NotificationSettingsPage = page(results, 'NotificationSettingsPage');

const routes: RouteObject[] = [
  { path: '/sign-in', element: <A.SignInPage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/code', element: <A.CodePage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/password', element: <A.PasswordPage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/recover', element: <A.RecoverPage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/new-password', element: <A.NewPasswordPage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/setup', element: <A.SetupPage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/email', element: <A.EmailPage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/notice', element: <A.NoticePage />, errorElement: <P.RouteError /> },
  { path: '/sign-in/locked', element: <A.LockedPage />, errorElement: <P.RouteError /> },
  { path: '/welcome', element: <P.RequireSession skipProfileGate>{S(<WelcomePage />)}</P.RequireSession>, errorElement: <P.RouteError /> },
  { path: '/referrals/:id/receipt', element: <P.RequireSession>{S(<ReceiptPage />)}</P.RequireSession>, errorElement: <P.RouteError /> },
  { path: '/referrals/:id/print', element: <P.RequireSession>{S(<D.RequisitionPage />)}</P.RequireSession>, errorElement: <P.RouteError /> },
  { path: '/refer', element: <P.RequireSession>{S(<ReferStart />)}</P.RequireSession>, errorElement: <P.RouteError /> },
  { path: '/refer/:draftId/:step', element: <P.RequireSession>{S(<ReferStepPage />)}</P.RequireSession>, errorElement: <P.RouteError /> },
  { path: '/auth/handoff', element: <P.HandoffPage />, errorElement: <P.RouteError /> },
  {
    element: <P.RequireSession><AppShell /></P.RequireSession>,
    errorElement: <P.RouteError />,
    children: [
      { index: true, element: <Navigate to="/home" replace /> },
      { path: 'home', element: S(<D.HomePage />) },
      { path: 'referrals', element: S(<D.ReferralsPage />) },
      { path: 'referrals/new', element: <Navigate to="/refer" replace /> },
      { path: 'referrals/:id/sent', element: S(<SentPage />) },
      { path: 'referrals/:id', element: S(<D.ReferralDetailPage />) },
      { path: 'patients/:key', element: S(<D.PatientDetailPage />) },
      { path: 'profile/edit', element: S(<ProfileEditPage />) },
      { path: 'profile/licence', element: S(<LicencePage />) },
      { path: 'profile/signature', element: S(<SignaturePage />) },
      { path: 'results', element: S(<ResultsPage />) },
      { path: 'results/:id', element: S(<ResultPage />) },
      { path: 'patients', element: S(<D.PatientsPage />) },
      { path: 'appointments', element: S(<D.AppointmentsPage />) },
      { path: 'payments', element: S(<PaymentsPage />) },
      { path: 'earnings', element: <Navigate to="/payments?tab=earnings" replace /> },
      { path: 'payments/bank', element: S(<BankAccountPage />) },
      { path: 'centres/:providerId', element: S(<CentrePage />) },
      { path: 'earnings/bank', element: <Navigate to="/payments/bank" replace /> },
      { path: 'notifications', element: S(<NotificationsPage />) },
      { path: 'settings/notifications', element: S(<NotificationSettingsPage />) },
      { path: 'support', element: S(<SupportPage />) },
      { path: 'support/new', element: S(<NewTicketPage />) },
      { path: 'settings', element: S(<SettingsPage />) },
      { path: 'settings/devices', element: S(<DevicesPage />) },
      { path: 'settings/phone', element: S(<ContactChangePage channel="phone" key="phone" />) },
      { path: 'settings/email', element: S(<ContactChangePage channel="email" key="email" />) },
      { path: 'settings/password', element: S(<PasswordSettingsPage />) },
      { path: 'profile', element: S(<ProfilePage />) },
      { path: 'more', element: <P.MorePage /> },
      // Links already sent by the old app keep working.
      { path: 'clinician/dashboard/overview/*', element: <Navigate to="/home" replace /> },
      { path: 'clinician/dashboard/referral/*', element: <Navigate to="/referrals" replace /> },
      { path: 'clinician/dashboard/calendar/*', element: <Navigate to="/appointments" replace /> },
      { path: 'clinician/dashboard/appointments/*', element: <Navigate to="/appointments" replace /> },
      { path: 'clinician/dashboard/patients/*', element: <Navigate to="/patients" replace /> },
      { path: 'clinician/dashboard/payments/*', element: <Navigate to="/payments" replace /> },
      { path: 'clinician/dashboard/reports/*', element: <Navigate to="/results" replace /> },
      { path: 'clinician/dashboard/*', element: <Navigate to="/home" replace /> },
      { path: '*', element: <P.NotFoundPage /> },
    ],
  },
];

// Previews are static files with no server rewrites, so they use hash URLs.
const router = env.isPreview ? createHashRouter(routes) : createBrowserRouter(routes);

export function App() {
  return <RouterProvider router={router} />;
}
