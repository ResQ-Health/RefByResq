import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/base.css';
import './ui/ui.css';
import './shell/shell.css';
import './pages/pages.css';
import './refer/refer.css';
import './book/book.css';
import './results/results.css';
import { App } from './App';
import { ThemeProvider } from './theme/theme';
import { SessionProvider } from './session/session';
import { PwaProvider } from './pwa/pwa';
import { ToastProvider } from './ui/components';
import { env } from './lib/env';
import { startTelemetry } from './lib/telemetry';

startTelemetry();

/**
 * Patient links the old app served (/patient/referral/:id, /referral/:id, ?referralId=)
 * belong to the patient app now. Send them there before anything renders.
 */
function patientRedirect(): boolean {
  const { pathname, search } = window.location;
  const m = /^\/(?:patient\/)?referral\/([A-Za-z0-9-]{3,40})\/?$/.exec(pathname);
  const id = m?.[1] ?? new URLSearchParams(search).get('referralId');
  if (!id || !/^[A-Za-z0-9-]{3,40}$/.test(id)) return false;
  window.location.replace(`${env.patientPortalUrl}/?referralId=${encodeURIComponent(id)}`);
  return true;
}

export function boot(root: HTMLElement) {
  if (!env.isPreview && patientRedirect()) return;
  createRoot(root).render(
    <StrictMode>
      <ThemeProvider>
        <PwaProvider>
          <ToastProvider>
            <SessionProvider>
              <App />
            </SessionProvider>
          </ToastProvider>
        </PwaProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
