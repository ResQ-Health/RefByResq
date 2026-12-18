// Fails when the build grows past the performance budget (sizes after gzip).
// Start bundle: what sign-in needs on a slow phone connection. Screens: each lazy chunk.
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const BUDGET = { startJs: 140, css: 18, screen: 16, total: 330, google: 90, pdf: 130 }; // KB gzip
const dir = 'dist/assets';
const kb = (f) => gzipSync(readFileSync(`${dir}/${f}`)).length / 1024;
const files = readdirSync(dir);
// Start bundle: every script index.html loads or preloads.
const html = readFileSync('dist/index.html', 'utf8');
const start = [...new Set([...html.matchAll(/assets\/([^"']+\.js)/g)].map((m) => m[1]))].filter((f) => files.includes(f));
// Start CSS: what index.html loads. Screen CSS loads with its screen and counts in the total.
const css = [...html.matchAll(/assets\/([^"']+\.css)/g)].map((m) => m[1]).filter((f) => files.includes(f) && !f.startsWith('Harness'));
const lazyCss = files.filter((f) => f.endsWith('.css') && !css.includes(f) && !f.startsWith('Harness'));
const screens = files.filter((f) => f.endsWith('.js') && !start.includes(f) && !/^(workbox|virtual_pwa|Harness|server|results-|google-signin|jspdf|requisitionPdf)/.test(f));
// The PDF maker loads only when a doctor downloads a requisition.
const pdf = files.filter((f) => /^(jspdf|requisitionPdf).*\.js$/.test(f));
// Google sign-in loads only on tap, so it has its own limit and is left out of the total.
const google = files.filter((f) => /^google-signin.*\.js$/.test(f));
const problems = [];
const startKb = start.reduce((n, f) => n + kb(f), 0);
const cssKb = css.reduce((n, f) => n + kb(f), 0);
if (startKb > BUDGET.startJs) problems.push(`start JS ${startKb.toFixed(1)} KB > ${BUDGET.startJs}`);
if (cssKb > BUDGET.css) problems.push(`CSS ${cssKb.toFixed(1)} KB > ${BUDGET.css}`);
let total = startKb + cssKb + lazyCss.reduce((n, f) => n + kb(f), 0);
for (const f of screens) {
  const k = kb(f);
  total += k;
  if (k > BUDGET.screen) problems.push(`${f} ${k.toFixed(1)} KB > ${BUDGET.screen}`);
}
const googleKb = google.reduce((n, f) => n + kb(f), 0);
const pdfKb = pdf.reduce((n, f) => n + kb(f), 0);
if (pdfKb > BUDGET.pdf) problems.push(`PDF maker ${pdfKb.toFixed(1)} KB > ${BUDGET.pdf}`);
if (googleKb > BUDGET.google) problems.push(`Google sign-in ${googleKb.toFixed(1)} KB > ${BUDGET.google}`);
if (total > BUDGET.total) problems.push(`all JS and CSS ${total.toFixed(1)} KB > ${BUDGET.total}`);
console.log(`start JS ${startKb.toFixed(1)} KB · CSS ${cssKb.toFixed(1)} KB · ${screens.length} screen chunks · total ${total.toFixed(1)} KB · Google sign-in on tap ${googleKb.toFixed(1)} KB · PDF on tap ${pdfKb.toFixed(1)} KB (gzip)`);
if (problems.length) { console.error('Over budget:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('Within budget.');
