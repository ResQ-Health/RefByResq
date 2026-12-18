// Runs after `npm run build` on Netlify. Writes dist/_redirects with the /api proxy rule, because
// netlify.toml cannot read environment variables. _redirects rules run before netlify.toml's, so /api/*
// is proxied before the single-page fallback. /api/geo is a function (netlify/functions/geo.mjs) and
// functions are matched before redirect rules, so it is not proxied.
//
// The proxy is Netlify's own (status 200!, forced): the browser stays on this domain, so the security
// policy stays 'self' and the referral server needs no CORS change. A proxy passes request bodies through
// without the 6 MB limit of functions, so 10 MB attachments work. Netlify stops a proxied request after 26 s.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';

const raw = (process.env.REFERRAL_API_URL || '').trim().replace(/\/+$/, '');
let rule;
if (/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(raw)) {
  rule = `/api/*  ${raw}/api/:splat  200!`;
  console.log(`netlify-redirects: /api/* -> ${raw}/api/`);
} else {
  if (raw) console.warn(`netlify-redirects: REFERRAL_API_URL must start with https:// (got "${raw}")`);
  // No server yet: every /api call answers 503 "not connected" and the app shows sign-in.
  rule = '/api/*  /.netlify/functions/not-connected  200!';
  console.warn('netlify-redirects: REFERRAL_API_URL not set; /api answers 503 until it is.');
}

const file = 'dist/_redirects';
const kept = existsSync(file) ? readFileSync(file, 'utf8') : '';
writeFileSync(file, `# Written by scripts/netlify-redirects.mjs at build time\n${rule}\n${kept}`);
