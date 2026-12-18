// Netlify build: demo or live, chosen by the APP_MODE environment variable (Site configuration >
// Environment variables).
//
//   APP_MODE unset or "demo"  Example data inside the browser: every feature on, sign-in code 123456,
//                             sample referrals, centres, results and payments. Nothing reaches a server.
//   APP_MODE = "live"         The real app: talks to the referral server at REFERRAL_API_URL through
//                             the /api proxy (scripts/netlify-redirects.mjs). Feature switches as set.
//
// Demo is the default until the backend integration is done; switch to live by setting APP_MODE=live
// and REFERRAL_API_URL, then redeploy.
import { execSync } from 'node:child_process';

const mode = (process.env.APP_MODE || 'demo').trim().toLowerCase();
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

if (mode === 'live') {
  console.log('netlify-build: LIVE build (real referral server)');
  run('npm run build');
  run('node scripts/netlify-redirects.mjs');
} else if (mode === 'demo') {
  console.log('netlify-build: DEMO build (example data, sign-in code 123456)');
  run('npm run build:demo');
} else {
  console.error(`netlify-build: APP_MODE must be "demo" or "live" (got "${mode}")`);
  process.exit(1);
}
