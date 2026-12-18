# RefByResQ: Phase 1 and 2 hand-off

Dec 15, 2026. Owner: Mo (Product). Built outside the repo; nothing in `ResQ-Health/referral-system` was changed.
Plan: `claude/doctor-app-phases.md` · Backend contract: `claude/doctor-app-contract.md` · Design: `claude/doctor-app-ui-direction.md`.

## What this is
The new doctor app's shell, ready for Phase 2 screens: routing, light and dark themes, the core components, the typed API client with a full mock server, the session and security layer, and the PWA (installable, offline shell, update prompt). Screens that belong to later phases show an honest "arrives in Phase N" state. Settings, More, Profile, the website hand-off, sign-out, not-found and error screens are real.

Same stack as the repo: React 19, TypeScript ~6.0 (strict), Vite 8, React Router 7. New dependencies: `zod` (response checks, the small `zod/mini` build), `vite-plugin-pwa`, two self-hosted font packages, Storybook and Vitest (dev only).

## Run it
```sh
npm install
npm run dev:mock        # example data, no server needed (sign in with "Continue with example account")
npm run dev             # live: proxies /api to the referral server on localhost:6000 (already in its CORS list)
npm test                # 43 unit tests
npm run typecheck
npm run build           # production build to dist/ (with service worker)
npm run build:preview   # static preview build: example data, hash URLs, no service worker
npm run storybook       # component catalogue, light and dark (toolbar)
```
Environment: see `.env.example` (`VITE_DATA_MODE`, `VITE_API_BASE_URL`, `VITE_WEBSITE_URL`, `VITE_IDLE_LOCK_MINUTES`).

## Folder map (mirrors the repo's `src/`)
| Path | What |
|---|---|
| `src/contract/contract.ts` | The typed contract and client (one change from the version in the project: timeouts and cancels are no longer reported as "offline") |
| `src/api/` | `client.ts` (timeouts, GET-only retries, 401 handling, reachability), `schemas.ts` (response checks), `errors.ts` (plain wording), `mock/` (example data and a fetch stand-in with scenarios) |
| `src/session/` | Session store, expiry, cross-tab sign-out, idle lock |
| `src/theme/` | System, light or dark, remembered, no flash on load |
| `src/domain/status.ts` | Booking, payment and delivery states derived from a referral (design-system rule) |
| `src/ui/` | Components (`components.tsx`, `Icon.tsx`, `ui.css`) and their stories |
| `src/shell/` | App shell: sidebar 1100 px+, icon rail 700 to 1099 px, floating tab bar and Refer button on phones; system banners; lock screen |
| `src/pwa/` | Update prompt, install prompt, iOS "Add to Home Screen" guide |
| `src/pages/` | Routes for every screen in the screen map |
| `public/` | Icons (from `scripts/make-icons.sh`), `theme-init.js`, favicon |
| `netlify.toml` | Netlify build, security and cache headers, page fallback |
| `scripts/netlify-redirects.mjs` | Writes the `/api` proxy rule from `REFERRAL_API_URL` at build time |
| `netlify/functions/` | `geo.mjs` (visitor's country for the currency of empty totals) and `not-connected.mjs` (503 until the server is set) |
| `vercel.json`, `api/` | The same setup for Vercel, kept as an alternative; Netlify ignores them |
| `e2e/` | Browser suites and `run.sh` (see the Build and test tab of the backend handoff doc) |

## Deploying on Netlify (current host)
**Demo or live (`APP_MODE`).** Unset or `demo` (the default now): the site runs on example data in the browser, every feature on, sign-in with 0803 000 0000 and code 123456 ("Preview tips" on the sign-in page). `live`: the real app below. `scripts/netlify-build.mjs` picks the build; any other value fails it.
1. Import this folder as a new Netlify site. `netlify.toml` sets the build (`node scripts/netlify-build.mjs`), the output (`dist`) and Node 22. For the live app set `APP_MODE=live`.
2. Set `REFERRAL_API_URL` to the referral server's https address. The build writes `dist/_redirects` with a forced proxy rule, `/api/*` to `{REFERRAL_API_URL}/api/:splat`, so the browser only talks to this app's domain: the security policy stays `'self'` and the referral server needs no CORS change. Without it, `/api` answers 503 and the app shows sign-in.
3. `/api/geo` is a Netlify function; functions run before redirect rules, so it is not proxied.
4. Add the domain in Firebase > Authentication > Authorized domains for Google sign-in.
5. On the referral server, send `Cache-Control: no-store` on `/api` and turn Express ETags off: Netlify's CDN may cache proxied answers that carry ETags.
Netlify proxies stop after 26 seconds and document no body size limit. All settings are listed in `.env.example`. Checked from a clean copy with Netlify's own tool (`netlify build`, `netlify dev`): build within budget, page fallback, headers, the geo function, and the proxy passing the sign-in token, query and a 3 MB upload.

## Deploying on Vercel instead
Import the folder as a Vercel project and set `REFERRAL_API_URL`; `api/index.js` proxies `/api/*` at runtime and `api/geo.js` answers `/api/geo`.

## Moving it into the repo instead
1. On a branch, replace the repo's `src/`, `index.html`, `public/` and `tsconfig.app.json` with these, and add `api/geo.js`. Keep `server/`, the repo's own `api/index.js` and `server.js` as they are.
2. Merge `package.json` dependencies and scripts; keep the server's dependencies.
3. Merge `vercel.json`: keep `/api/geo` above the `/api` catch-all and the page rewrite last, and add the `headers` block. Same origin, so CORS needs no change.
4. Run `npm run build`, deploy a Vercel preview, install it on an Android and an iPhone.
The old app's addresses still work: `/clinician/dashboard/*` redirects, `/auth/handoff?code=` is handled, and the `resq_token` and `resq_user` keys are kept so signed-in doctors stay signed in. Patient checkout links (`/patient/referral/:id`, `?referralId=`) are not in this app yet (Phase 4): keep the old checkout page routed until then.

## Security built in
- **No patient data cached offline.** The service worker caches only the app's own files; `/api` is never cached and is excluded from the offline fallback. Requests use `cache: 'no-store'`; Vercel sends `no-store` on `/api`.
- **Strict headers** (`vercel.json`): a content security policy with only `'self'` for scripts, styles, fonts and connections, no framing (`frame-ancestors 'none'`, `X-Frame-Options`), HSTS, `nosniff`, a referrer policy, and a permissions policy that turns off camera, microphone, location and payment. No inline scripts (the theme bootstrap is a file), and fonts are self-hosted, so no third party sees doctors' traffic. Phase 2 adds Google sign-in: its hosts must be added to the policy then.
- **Session.** The token's expiry is read on start, on return to the app and on a timer; an expired token signs out at once. Any 401 signs out once (not once per failed request). Sign-out in one tab signs out every tab. Non-clinician tokens are refused. Sign-out clears the token, the cached profile, drafts and anything under the patient-data prefixes, and keeps only preferences such as theme.
- **Auto-lock.** After 15 minutes without activity (configurable, also counted while the app is in the background), patient details blur and a lock screen asks "Still there?". The content is also blurred whenever the app is hidden, so the phone's app switcher does not show patient details.
- **Safe navigation.** The `next` address after sign-in only accepts this app's own pages (blocks `//evil.com`, `javascript:`, backslash and encoded tricks). Links from data are only shown if they are `https`. The hand-off code is removed from the address bar before it is used and only tried once.
- **No leaks in errors.** Server messages on 5xx are never shown; 4xx text is shown only if it reads like a sentence for people. No stack traces, no database names.
- **Mock code cannot reach production.** A live build contains no example data or mock server (checked: no example names in `dist/`). Mock mode shows a permanent "Example data" ribbon.
- **Double submit.** Buttons ignore a second tap while their action runs. POST, PUT and DELETE are never retried automatically; GET is retried twice with backoff on network errors and 502/503/504.
- **Storage that fails.** Every read and write of local storage is guarded (Safari private mode, full storage); corrupt values are dropped, not crashed on.

## Edge cases handled
Offline at start or mid-use (banner, saved profile shown, re-confirmed when back) · slow network (20 s timeout with a clear message; skeletons only after 250 ms) · server down · session expired mid-use · expired token on start · deep link while signed out (returns to that page after sign-in) · sign-out in another tab · expired or reused hand-off link · unknown page · stale build after a deploy (offers a reload) · on-screen keyboard (tab bar hides while typing) · iPhone notch and home bar (safe areas) · 16 px fields (no iOS zoom) · reduced motion · Windows high contrast · iPadOS detected as iPhone for the install guide.

## Tested
- 43 unit tests (redirect guard, URL guard, token expiry, storage wipe, transport retries and timeouts, error wording, status mapping, theme).
- In a browser against the mock build, at 390, 820 and 1440 px, light and dark, no console errors. Scripted checks, all passing: open redirect blocked; signed-out deep link returns after sign-in; offline banner; server 401 signs out and clears the token; sign-out keeps only theme and mock settings; expired token on start; bad hand-off link; 404; old dashboard links; auto-lock after 16 minutes and unlock; iOS install guide opens and closes with Esc; tab bar hides while typing.
- Preview in the claude.ai viewer: signs in with the example account and shows Home.

## Not tested yet
Live API against a running referral server · real install on Android and iOS (needs a deployed HTTPS build) · service-worker update flow after a real deploy · screen readers (VoiceOver, TalkBack) · slow 3G profile · Safari and Firefox (tested in Chrome only).

## Known limits
- Sign-in happens on the website until Phase 2 (the website already calls this server's phone-code endpoints and hands off here).
- Counts in the navigation are wired but empty until Phase 2 data.
- The main bundle is about 118 kB gzipped, mostly React and the router; screens will be split into their own files from Phase 2.
- The build tool's PWA dependency pulls an old `glob` with a deprecation warning (build time only, not shipped).


---

# Phase 2: sign-in and the daily screens

## Added
- **In-app sign-in** (ported from the website's ClinicianSignIn): phone or email code, password, forgotten password, too-many-tries pause, new-account setup with terms and optional licence, first-run profile (skippable). Same endpoints the website calls; the website hand-off link still works.
- **Home**: what needs you today, counts, recent referrals (desktop table), up next, reports ready.
- **Referrals**: tabs (all, needs you, unpaid, booked, reports, drafts), search on the device only, grouped by day.
- **Referral detail**: status chips, journey (referred, booked, paid, scanned, report), exam, patient, centre and payment cards, share link by WhatsApp, SMS, email or copy (no clinical details in the message), printable request form without the false MDCN/"digitally signed" badges.
- **Patients** (only patients you referred; links use an opaque key, never names or phone numbers) and **Appointments** (upcoming and past, failed bookings shown as failed, not as unpaid).
- **Profile** view and edit.
- Data cache with stale-while-revalidate, refetch on focus and reconnect, wiped on sign-out.

## Preview changes
- No "Example data" or "Nothing is sent to ResQ" labels anywhere.
- Screen-size switcher in the preview (Auto, Wide 1920, Desktop 1440, Tablet 820, Large mobile 430, Small mobile 375) plus Light/Dark. Preview builds only; never in the real app.
- Preview sign-in: phone 0803 000 0000 or email adaeze.nwosu@example.com, code 123456, password Passw0rd!. Any other number creates a new account.

## Fixed during checks
- Static files (theme script, icons) loaded from the wrong path on deep links (/referrals/...). Now absolute.
- After a password reset the app bounced back to the reset screen. Finished sign-in steps now leave cleanly.
- Phone field squeezed on small phones.

## Tested (Phase 2)
- 58 unit tests (incl. 15 sign-in validation rules), type check, live build contains no mock code.
- Browser: wrong code shows tries left, 5 wrong codes pause sign-in, resend countdown, new number goes to setup then welcome, empty setup blocked, wrong password stays, password sign-in, reset with mismatch caught then signs in, code screen opened directly goes back to start, no example labels on any page.
- All 12 Phase 1 edge checks rerun and pass. Screens checked at 390 and 1440, light and dark.

## Not in Phase 2 (by plan)
- Google sign-in (needs Firebase keys and a CSP change; decide in Phase 3).
- Remind patient, resend booking and refer again are visible but disabled until Phase 3 (the new referral flow).
- Old drafts are read-only.

---

# Phase 3: refer properly

## Added
- **New referral** (`/refer`), one page per step with a progress bar, autosaved as a draft at every change:
  patient (or pick someone referred before) → scans (up to 5; side for limbs; contrast only for CT, MRI, fluoroscopy, PET/CT) →
  reason (priority, emergency advice that must be acknowledged, optional question, history, up to 3 files) →
  safety questions (only the ones the scans and patient need; skipped when none apply) →
  consent and booking link (guardian required under 18; carer optional; link by text, WhatsApp or email) → review → sent.
- **Drafts**: kept on the device (cleared on sign-out) and copied to the server when it has `/drafts`. Old-app drafts move over once. Home shows "Finish referral for …".
- **Referral detail**: all scans, safety flags, carer; patient link card (sent, opened, expiry, send again with server cooldown, share yourself); Refer again; Edit and Cancel before the patient books or pays.
- **Request form**: all scans, safety flags, carer, signature and stamp, "licence verified by ResQ" only when it is.
- **Profile**: licence upload with status (not added, in review, verified, needs attention); signature drawn on screen and stamp photo.
- First send asks the doctor to accept the clinician terms (versioned).

## Safety and edge cases handled
- Send is idempotent: the draft id goes as `Idempotency-Key`, so a double tap or a retry never makes two referrals.
- Offline or failed send keeps the draft and says so; nothing is lost.
- Files are checked by their first bytes, not the name (a renamed file is refused), and by size, before upload.
- Answers to safety questions that no longer apply (a removed MRI) are dropped before sending.
- Edit is refused by the server once booked, paid or cancelled; the app hides Edit and Cancel then too.
- Share and link messages carry no clinical details.
- A dot or slip is not accepted as a signature.
- Focus moves to the page title when a sheet's button disappears (after cancelling).

## Works with today's server (VITE_PHASE3_API unset)
- One scan per referral; safety flags and carer go inside the clinical note so the centre still sees them.
- The link is shared by the doctor (no server send); Edit, Cancel, licence and signature uploads show "arrives when the ResQ server is updated".
- Set `VITE_PHASE3_API=1` once the backend ships `claude/doctor-app-phase3-backend.md`.

## Tested (Phase 3)
- 77 unit tests (19 for the referral rules), type check, live build has no preview data.
- Browser, full referral on phone (light, dark) and desktop with no errors.
- 26 edge checks: draft autosave, list, Home nudge, resume, reload; step count; emergency acknowledgement; guardian for a child; offline send keeps the draft; double send makes one referral; draft removed after send; resend cooldown; focus in sheets; edit saves; refer again prefills; cancel needs a reason; cancelled view; paid referral cannot be edited; renamed file refused; licence in review; empty signature refused; signature saved and printed; sign-out clears drafts.

---

# Phase 4: book and pay

## Added
- **Centre and time step** in the referral flow: "Patient chooses" (default) or "Book now". Book now lists centres that offer the scan, cheapest first, with area filters, search, rating, opening days and report time; then a 14-day strip and free times. Preparation notes (for example fasting before contrast) show under the times. Several scans: the patient chooses.
- **Time taken while filling in**: the server answers 409 `slot_taken`; the app returns to the centre step, keeps the centre, clears the time and says so.
- **Booking changes from centres** (moved, declined, cancelled, missed, scan done) show as a banner on the referral, in the journey, as status chips and in "Needs you". Declined, cancelled and missed bookings put payment "On hold" and leave the Payments totals.
- **Book or re-book** from the referral: after a failed booking, a decline, or for an open referral ("Book a centre for the patient").
- **Payments page**: waiting for payment (amount, patients, days waiting, remind) and paid this month; **payment confirmation** to print for paid referrals (clearly not a tax invoice).
- **Directions** link to the centre.
- **Old patient links** (`/patient/referral/:id`, `/referral/:id`, `?referralId=`) now go to the patient app (`VITE_PATIENT_PORTAL_URL`), where the patient pays with Paystack. The fake `/pay` flow is gone from this app.

## Works with today's server (VITE_BOOKING_API unset)
- The centre step is hidden: every referral is an open referral, as today. Payments page and confirmations work now from live data.
- Set `VITE_BOOKING_API=1` once the backend ships `claude/doctor-app-phase4-backend.md`.

## Tested (Phase 4)
- 96 unit tests (12 for booking, times and payments), type check, live build has no preview data.
- Browser, phone light and dark, desktop: book now with a centre and time; the "just taken" path; booked referral with directions; declined banner and re-book; moved-by-centre banner; booking an open referral; payments totals and reminder; payment confirmation. No page errors.
- Phase 3 checks rerun with the new step: 26 of 26 pass.

---

# Phase 5: results and notifications

## Added
- **Results** (`/results`): to review, urgent, all; unread dots; preliminary and amended marked. Home shows new results; the Results nav shows how many wait.
- **One result** (`/results/:id`): impression, centre, radiologist, dates; full report PDF from a signed link that is refreshed when older than 9 minutes; mark as reviewed; tell the patient it is ready (no findings, no file attached); link to the referral.
- **Urgent findings**: a red card that must be acknowledged with "I have read it" and what the doctor will do. Until then a screen covers every page (it cannot be closed; Esc does nothing) and the only way on is to open the result. Review and patient messages are blocked until acknowledged.
- **Notifications** (`/notifications`): today and earlier, unread marks, mark all read, each opens its page. Links from the server are followed only for known in-app paths.
- **Notification settings** (`/settings/notifications`): push, text and email per event; urgent results always on by push and text; quiet hours (never for urgent results); push on this device with clear states (on, off, blocked, needs install on iPhone, not available).
- **Web push**: `public/push-sw.js` is imported into the service worker. Lock-screen text never names a patient or a finding. Push is dropped on sign-out.
- Results and notifications refresh every minute while the app is open.

## Fixed during checks
- The row of actions under a referral (Refer again, Edit, Cancel; now Mark as reviewed) was hidden on screens 700 px and wider since Phase 2. It now shows on every screen.
- The live build carried the preview's example results in an unused file; it no longer does.

## Works with today's server (VITE_RESULTS_API unset)
- Results lists referrals the centre has reported on, and says reports open here once the server is updated. Notifications and settings say they arrive with the update. No urgent screen.
- Set `VITE_RESULTS_API=1` once the backend ships `claude/doctor-app-phase5-backend.md`.

## Tested (Phase 5)
- 98 unit tests (urgent ordering, safe notification links), type check, live build has no preview data.
- Browser, phone light and dark, desktop: 21 checks (urgent screen appears, cannot be closed, returns on other pages, gone after acknowledging; acknowledgement needs both parts; review blocked until then; reviewed; patient told; PDF opens; notifications open their page; mark all read; urgent push locked on; a setting saves). Earlier phases rerun: sign-in 14, referral 26, booking 13 checks pass.

---

# Phase 6: account, support and polish

## Added
- **Settings** hub: profile, phone, email, password, devices, auto-lock, notification settings, theme, your data, install, terms and privacy links, sign out.
- **Devices**: signed-in devices with last use; sign one out or all others. Sign-out now also revokes the token on the server.
- **Change phone or email** with a code sent to the new one (cooldown, tries left, taken by another account). **Password**: set or change.
- **Your data**: email a download link (24 h); delete the account with a 30-day grace period (type your email to confirm; cancel any time; Settings warns while pending).
- **Support**: searchable answers that match the app, contact options (from `VITE_SUPPORT_PHONE`, `VITE_SUPPORT_WHATSAPP`, `VITE_SUPPORT_EMAIL`; hidden when unset), report a problem (optionally tied to a referral, from "Get help with this referral" on any referral), your requests with status.
- **First-use guide** on Home for a doctor with no referrals: how it works in three steps, and what to set up first.
- **Body parts that fit the scan** (mammogram → breast; obstetric only for ultrasound; "Show all" escape) until the catalog links them.
- **Repeat warning** on review: same patient, same scan and body part in the last 30 days.

## Monitoring
- `src/lib/telemetry.ts`: errors (window, promises, route errors) and 15 named events (started, sent, booked, result opened, urgent acknowledged…) to first-party `POST /telemetry`. Emails, phone numbers, referral and result ids, tokens and query values are stripped; routes lose their ids; event values are short labels or numbers only. Off unless `VITE_TELEMETRY=1`.

## Performance
- Screens load on demand: start bundle 128 KB gzip (was 173 KB as one file), 12 screen chunks, all JS and CSS 196 KB.
- Sign-in usable in 1.8 s on slow 4G (1.6 Mbps, 150 ms, 4x slower CPU) and 2.8 s on 3G (750 kbps, 300 ms).
- `npm run build` fails if the budget is exceeded: start JS 140 KB, CSS 18 KB, any screen 16 KB, total 330 KB (gzip). `npm run budget` runs it alone.

## Accessibility
- axe (WCAG 2.0, 2.1, 2.2 A and AA) on 27 pages, light and dark: 0 violations. Fixed: muted text and link contrast (new `--link` colour), a label on every file input, request-form list markup, profile link name, loading status role.
- Keyboard: every field in the referral flow is reachable by Tab, Enter continues, focus is visible.
- Not yet done: a full screen-reader pass (VoiceOver and TalkBack) on the referral flow by a person.

## Works with today's server
- With `VITE_ACCOUNT_API` unset, devices, contact changes, password, data and tickets say they arrive with the server update; Support answers, the first-use guide, body-part fit and repeat warning work now.

## Tested (Phase 6)
- 102 unit tests. Browser: 21 Phase 6 checks (phone, desktop, dark), 7 more (first-use guide, keyboard, body parts, repeat warning); every earlier walk-through rerun and passing.


## Phase 7 (started Dec 15)
- Sign-in ported from the website (src/auth/AuthPages.tsx, auth.css, google.ts). New routes /sign-in/email and /sign-in/notice; /sign-in/locked kept.
- Google sign-in: Firebase settings in .env.production (public web keys); CSP allows apis.google.com, identitytoolkit, securetoken and the Firebase auth frame. Chunk `google-signin` loads on tap (budget 90 KB, outside the total).
- Budget script now counts every script index.html loads as start JS.
- Home "Things to do" (one at a time, closable), no Refer in nav, Requisition naming and row buttons, Appointments calendar.
- Session opens instantly from the saved profile and confirms in the background.
- Preview accounts: patient 0803 111 1111 (refused); unverified@example.com + Passw0rd! (email code first).

### Phase 7b (Dec 15)
- Shared form parts in src/ui/forms.tsx: PhoneField (flags), DateField (Day/Month/Year, stores YYYY-MM-DD), PasswordField + PasswordRules, FormActions (fixed bottom bar on phones; hides tab bar via body.form-mode), FormSection.
- Referral flow: four pages (patient, request, centre, review) over the model's seven steps (PAGE_STEPS in ReferFlow.tsx). Old /refer/:id/<step> addresses redirect to the page holding the step. Desktop: step rail and "Referral so far".
- Profile redesign with photo upload (src/lib/photo.ts: sniff, crop to square, 512 px JPEG). Avatar takes `src`.
- Earnings (/earnings) and bank account (/earnings/bank) with code check; contract §9f; switch VITE_PHASE7_API=1; backend doc claude/doctor-app-phase7-backend.md.
- Screen CSS for profile, earnings and appointments now loads with those screens; the budget counts first-load CSS from index.html.

### Phase 7c (Dec 16)
- Referral form: scan type is a dropdown; weight question removed; consent question removed (carer optional for all).
- Centre step: marketplace cards (book/CentrePicker.tsx) with rating, next free time, price, Book now → SlotSheet (with "View all slots"); "Let the patient choose" above. Styles in book/market.css (loads with the picker).
- Centre page /centres/:providerId (book/CentrePage.tsx), contract `GET /centres/:providerId` (§9f). With ?draft=&service= it books for that draft and returns.
- Check and send is a requisition preview (CheckAndSend in ReferFlow.tsx, refer/review.css).
- Requisition: card on every referral page; Download PDF (lib/requisitionPdf.ts, jsPDF loaded on tap, 127 KB gzip, not stored on install). jsPDF's html2canvas/canvg/dompurify aliased to an empty stub (vite.config.ts). Signature font Dancing Script (OFL) via ui/signature.css, loaded only on signature screens.

## Phase 7d (Dec 16)

- **Book again / Book another / Book a centre for the patient** open `/refer?rebook=<id>`: the referral flow at Where and when only, titled "Book a centre". The button reads "Book · ₦total" and calls `POST /referrals/:id/book` once per booked scan (`scanIndex` for scans after the first). `book/Rebook.tsx` is removed.
- **Who chooses the centre**: two option cards; the list shows only after "I'll choose the centre".
- **Per-scan booking**: `booking.choices` keyed by scan; `choiceFor` / `withChoice` in `refer/model.ts`; `ScanRequest.booking` in the contract. Several scans each get a collapsible section.
- **Area pills removed** (Lagos only).
- **Referral page**: the requisition card is replaced by a patient card; two stacked columns (patient + examination, centre + payment). Requisition uses the new `report` icon.
- **Centre page** (`book/CentrePage.tsx`) follows the patient app's provider page; `CentreProfile` gains gallery, service description and uses, accreditations, booking policy, social links, rating breakdown and dated reviews. The `scan` query parameter picks which scan a tapped time books.
- **Desktop flow**: flexible column widths; a two-column layout when there is only one page.

## Phase 7e (Dec 16)

- **Password** (`pages/account.tsx`): `GET /auth/password` says whether one exists. None: set only. One: change with the current password, or "Forgot your current password?" which resets with a code (`/auth/{phone|email}-otp/send|verify` purpose `reset`, then `/auth/reset-password`) and keeps the device signed in.
- **Removed**: quiet hours (notifications), the Your data page (`/settings/privacy`), the stamp (contract, mock, requisition).
- **Signature**: optional; without one the doctor's name in capitals signs the requisition page, the PDF and Check and send. A drawn one is embedded in the PDF when it can be fetched.
- **Payments**: one page with "Patient payments" and "Your earnings" tabs; Earnings nav item removed; `/earnings` and `/earnings/bank` redirect to `/payments?tab=earnings` and `/payments/bank`.
- `safeImage` moved to `lib/safeUrl.ts`; option-card styles in `ui/choose.css`.

## Phase 7f (Dec 16)

- **Totals**: `formatTotal` shows 0 in the local currency (`lib/currency.ts`); country from `api/geo.js` (Vercel `x-vercel-ip-country`), rewrite `/api/geo` placed before the `/api` catch-all in `vercel.json`. Keep that order when merging with the referral server's Vercel config.
- **Sign-out**: no notice for a manual sign-out.
- **Welcome** (`/welcome`, new accounts only): a message and "Let's get started"; the profile gate that redirected to it is removed.

## Phase 7g (Dec 16)

- **Loader** (`ui/components.tsx` `Loader`): the ResQ mark turning slowly; `Skeleton` now renders it (large) or a small inline mark. `lib/pageLoading.ts` counts screen downloads and the shell shows a small mark at the top meanwhile.
- **Pen icon** for every Edit.
- **Date of birth** (`ui/forms.tsx`, `ui/forms.css`): Month and Year are type-or-pick comboboxes.
- **Safety questions** are defined in `refer/model.ts` (`SAFETY`, `safetyQuestions`); not yet clinically signed off or stored by a server (decisions O30).

## Phase 7h (Dec 16)

- **Names**: First and Last name fields for the patient (`refer/model.ts` `nameParts`, `joinName`; draft keeps `name` joined for the server) and on the profile form.
- **Safety questions optional**: no answer required (`validateSafety`).
- **Loader**: skeletons are back everywhere; the rolling ResQ mark (`Loader`, styles in `pages/profile.css`) shows only between the welcome page and Home while Home downloads.

## Pre-launch audit (Dec 16)

See the project doc `claude/doctor-app-launch-audit.md`. Code changes:
- `data/store.ts`: failed requests wait 15 s before an automatic retry (`failedAt`, `RETRY_MS`), ending a request loop on any error.
- `lib/env.ts`: `isMock` is a build-time constant, so preview-only code is dropped from the live build.
- `lib/features.ts` + `api/mock/server.ts`: `VITE_SIM_LIVE=1` live simulation for testing (real switches, 404 for endpoints not live today).
- Live dead ends removed (settings rows, password reset by code, signature, licence row, notifications, help link, profile completeness); bank and earnings respect `phase7Api`.
- `lib/csv.ts`: payments CSV export.

## Quick fixes (Dec 16, evening)

- Patients are messaged automatically: no link-channel choice, no Send again, no "Tell the patient"; one **Share link** on a sent referral.
- Codes after sign-in go to phone and email with no choice (bank: one code, contract changed; password reset: both endpoints, either code).
- Scan type uses the body-part picker style. Centre list is its own page (`/refer/:id/facility`) after "I'll choose the centre". "Check and send" → "Review".
- Patient page "Refer again" → `/refer?patient=<key>` (prefilled). Referral page patient card: Call only.

## Release check (Dec 16, late)
- **Everything ships at launch** (D65). The backend handoff is one editable doc with three tabs: Handoff, Contract (generated from `contract.ts`) and Build and test. The per-phase backend docs stay as they are.
- **Contract**: removed endpoints the app no longer calls; the centre page moved to the booking group; `consent` removed; proposed `screeningQuestions` on the catalog (O30).
- **Deploy**: now on Netlify (`netlify.toml`, build-time proxy rule, geo function); `api/index.js` keeps a Vercel option; `api/geo.js` no longer relies on Vercel's response helpers; `.env.example` lists every setting.
- **Fix**: signing out while the session check was still running could sign the doctor back in. Late answers are now ignored (`session.tsx`); `e2e/edge.py` checks it.
- **Tests ship**: `bash e2e/run.sh` runs the 16 browser suites against the preview and live-simulation builds. Fixed waits that made `edge` and `edge3` flaky.
