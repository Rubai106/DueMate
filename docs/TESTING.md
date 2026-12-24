# Testing (v0.28.0)

## v0.28.0 results (22 December 2026, local: PostgreSQL 18, production build, disposable databases; never the live database)

| Check | Result |
|---|---|
| `npm test` | 1,476 tests: 1,474 pass, 0 fail, 2 skipped (ffmpeg and Tesseract are not installed on this machine) |
| `npx tsc --noEmit`, `npm run lint`, `npm run build` | clean; 0 lint errors, 446 warnings; build passes |
| Migrations | 42 on an empty database, 0 on the second run, upgrade from v0.27.2 gives the same schema |
| `npm run doctor`, `npm run audit:ledger`, `npm run drill:backup` | ready; clean; drill passed |
| `scripts/journeys-0260.mjs` | 118 of 118, with the fixed contact hour |
| `scripts/uiux-check-0270.mjs` / `scripts/uiux-check-0280.mjs` | 26 of 26 / 32 of 32 |
| `scripts/cash-review.mjs` / `scripts/browser-check-interactions.mjs` / `scripts/browser-check-hardening.mjs` | passed / 20 of 20 / 40 of 40 |
| `scripts/capture-audit-0280.mjs` | 270 captures, 0 problems |

Found and fixed: a React hydration error (#418) seen on some cold starts came from the home page. Its sections reached the browser in separate pieces, and one arriving late made React rebuild the page. With pieces delayed at random it failed in 7 of 50 loads; sent as one component it failed in 0 of 240. The other 15 pages tested the same way had none in 360 loads.

Not run: any real payment, call or message to a retailer. Load was tested on 25 December: [SCALING.md](SCALING.md#what-was-measured).

**Fixed contact hour.** `DUEMATE_TEST_CONTACT_TIME=12:00`, set for both the server and `journeys-0260.mjs`, fixes the hour the contact rule sees. It is ignored unless the database is local and its name ends in `_demo`.

## v0.27.0 results (22 December 2026, UI/UX refresh — local build sandbox: PostgreSQL 16, production build, disposable `duemate_test`, `duemate_j_demo`, `duemate_demo`, `shota_demo`; never the live database)

| Check | Result |
|---|---|
| `npm test` | 1,340 tests — 1,339 pass, 1 fail (the SheetJS 0.20.3 CDN pin, which this sandbox cannot fetch; identical on `main`) |
| `npx tsc --noEmit` / `npm run lint` / `npm run build` | pass / 0 errors, 428 warnings (same as `main`) / pass |
| `scripts/journeys-0260.mjs` | 109 checks, 0 failed (call-only checks skipped: run between 23:00 and 06:00 Dhaka, as on `main`) |
| `scripts/cash-review.mjs` | pass |
| `scripts/browser-check-interactions.mjs` | 20/20 |
| `scripts/browser-check-hardening.mjs` | 40/40 (after the owner's first-run password change) |
| `scripts/uiux-check-0270.mjs` (new: moved/restyled controls, tel: link, follow-up save, language toggle, overflow at 1280/390/360) | 26/26 |

Run the new check against a production build with contact hours open:

```
BASE=http://127.0.0.1:3471 OWNER_PW=<owner password> CHROME=/usr/bin/google-chrome node scripts/uiux-check-0270.mjs
```

Details and the functionality-preservation method: [UIUX-REPORT-0270.md](UIUX-REPORT-0270.md).

## v0.26.0 results (20 December 2026, local build sandbox: PostgreSQL 16, production build, disposable `duemate_test`, `duemate_j_demo`, `duemate_demo`; never the live database)

The table below is the local build-sandbox run. Since then the branch was **merged to `main` via PR #53 (`eb504b5`) and is live, with CI green** — CI installs the pinned SheetJS 0.20.3, so the one local failure below does not occur there. A post-merge blocker fix (a real retailer opt-out survives a phone correction, migration 0039 + regression test 8b) is live on top; it adds one regression test to the counts below.

| Check | Result |
|---|---|
| Full suite (`npm test`, `duemate_test`) | **1,322 tests: 1,321 pass, 1 fail.** The failure is the SheetJS 0.20.3 pin: the sandbox cannot reach `cdn.sheetjs.com`, so it installed `xlsx@0.18.5` without changing the committed manifests. It fails on `main` too. Baseline `main` `d7fb7ae`: 1,308 tests, 1,307 pass, the same 1 fail. |
| New regression tests (`tests/regressions-0260.test.ts`) | 14 tests covering all 13 reported defects, plus the phone-change opt-out bug. All pass. (Post-merge blocker fix adds test 8b: a real opt-out survives a phone correction.) |
| Typecheck (`npx tsc --noEmit`) | clean |
| ESLint | 0 errors, 428 warnings (same count as `main`) |
| Production build | succeeds; `/api/health/ready` reports 0.26.0 with 0 pending migrations |
| Browser journeys (`scripts/journeys-0260.mjs`, journeys 1–9) | **119 checks, 0 failed, 0 skipped**, run at about 22:40 Bangladesh time |
| `scripts/cash-review.mjs` | passed |
| `scripts/browser-check-interactions.mjs` | 20/20 |
| Screenshots | 18 pages × desktop 1280 / tablet 820 / mobile 390, before and after, plus AI-test, Practice and receipt states. No horizontal overflow. |

**Tests changed, with the same intent:**
- **Source pins whose wording or layout changed.** About 30 pins were updated; each change carries a `v0.26.0` comment saying what it now checks.
- **The old one-tap dispute body.** `tests/phase1` and `tests/security` now send the explicit review-and-confirm fields. Their security intent (404 for another shop's invoice, 401 without a session) is unchanged, and the route now checks ownership before validation, so that is guaranteed.
- **Route tests about roles and tenants, not the clock.** `roles-routes-0220` and `tenant-isolation-01116-routes` open the server window all day (`CALL_HOURS_START = CALL_HOURS_END = 00:00`). Bill links and SR visits now respect contact hours. The window itself is pinned in `regressions-0260`.

**Not tested:**
- **A valid key against the real Groq API.** The sandbox has no route to `api.groq.com`. The 401, 429 and 5xx paths and the success path are tested against a local stub server through `GROQ_API_BASE`.
- **bKash.** No live or sandbox bKash calls were made; callback wording is pinned in source.
- **Live site.** No checks were run against it from the build sandbox; it refuses automated fetches. The merged release is live on `main` (`eb504b5`, PR #53) with CI green.


## v0.25.7 results (20 December 2026, local disposable PostgreSQL, production build, disposable `duemate_test` + `duemate_j_demo`; never the live database)

| Check | Result |
|---|---|
| Full suite (`npm test`, `duemate_test`) | **1,279 tests, 1,278 pass, 1 skipped, 0 fail** (first run 1,275 pass / 4 stale pins for the D5 queue copy and D10 invalid-link 404; pins updated, then the full suite re-run clean) |
| Typecheck (`npx tsc --noEmit`) | clean |
| ESLint | 0 errors, 428 warnings (pre-existing) |
| Production build | succeeds; health reports version 0.25.7, pendingMigrations 0 |
| 8 browser journeys (`scripts/journeys-0250.mjs`) | **98 checks, 0 failed** |

## v0.25.5 results (20 December 2026, local PostgreSQL 16, production build, seeded disposable `duemate_demo`)

| Check | Result |
|---|---|
| Full suite (`npm test`, `duemate_test`) | **1,232 tests, 1,232 pass** (first integrated run 1,231/1,232; the one stale import pin was fixed and re-verified, then the full suite re-run) |
| Typecheck (`npx tsc --noEmit`) | clean |
| ESLint | 0 errors, 428 warnings (pre-existing) |
| Production build | succeeds; health reports version 0.25.5, pendingMigrations 0 |
| 8 browser journeys (`scripts/journeys-0250.mjs`) | **89 checks, 0 failed** |
| `scripts/browser-check-hardening.mjs` | 40/40 |
| `scripts/browser-check-interactions.mjs` | 20/20 |
| `scripts/cash-review.mjs` | passed (preview, owner allocation, split+remainder, reversal) |
| Every-page screenshots | 37 routes × desktop 1440 + mobile 390 = 74; no horizontal overflow, no visible "demo" wording |


All results below come from **local runs in the build sandbox on 19 December 2026**: 2 CPU cores, PostgreSQL 16 on loopback, Node 22. **No GitHub Actions run existed for v0.25.0 at the time of these runs** (it was merged later). GitHub was not linked in the build session, so nothing was pushed then. Local success is not a CI result.

## v0.25.0 results

| Check | Result |
|---|---|
| Typecheck (`npx tsc --noEmit`) | clean |
| ESLint | 0 errors, 422 warnings (`main` before: 424) |
| Production build | succeeds |
| Full suite, baseline `main` `a9267c3` | 1,180 tests: 1,179 pass, 1 fail (SheetJS pin, environmental) |
| Full suite, v0.25.0 | **1,177 tests: 1,176 pass, 1 fail** (the same SheetJS pin, environmental; see below) |
| Fresh migration, disposable PG16 | 33 applied; the second run applies 0; `pgmigrations` rows = 33 files |
| `npm run doctor` with only the required variables (CI's journeys environment) | "Result: ready", exit 0 |
| 8 browser journeys (`scripts/journeys-0250.mjs`, production build via `server/start.mjs`, fresh `duemate_j_demo`) | **99 checks, 0 failed**, none skipped. Evidence: [evidence/journeys-0250/](evidence/journeys-0250/) |
| `scripts/cash-review.mjs` (CI job) | passed |
| `scripts/browser-check-interactions.mjs` (CI job) | 20/20 passed |
| Horizontal overflow at 390 px (12 staff screens) and 360 px (retailer) | none ([screenshots](evidence/screenshots-0250/README.md)) |

**Suite size.** The suite fell by 3 tests:
- 2 test files were deleted because they pinned only removed UI: `autocall-live-0160` (the automated-call panel) and `queue-skip-reasons-0160` (the queue's embedded auto-call skip list). Their server-side rules are still covered elsewhere.
- About 30 test pins were retargeted to where the same behaviour now lives. Each change carries a comment, and no assertion was weakened.
- New tests were added: server-side contact rules in `follow-up.test.ts`, and tenant-scoped pins for the profile and follow-up pages.

**Earlier failures found and fixed during this release:**
- **Real regressions caught by existing pins:**
  - delivery evidence dropped from Commitments;
  - the Promise Lock privacy sentence;
  - the "moved because the delivery was late" wording;
  - the collection-policy verdict missing from the new queue;
  - the Team page reading the session directly.
- **Real bugs found by the journeys:**
  - cash recorded against a bill was missing from the retailer profile;
  - an empty owner's name blocked saving business details.
- **A journey-script selector bug:** a credit-note `<select>` matched by option value also matched the reviewer list, and reassigned the dispute. It now targets the field by its label.

### The eight journeys

| # | Journey | What is checked (abridged) |
|---|---|---|
| 1 | First-time distributor (12 checks) | Lands on Today with the four setup steps; business details edited and kept on record; honest integration states; two retailers added (one Bangla name); CSV import with Bangla headings, re-import refused; Retailers and profile show them; Today's owed total equals the ledger; no page errors |
| 2 | Phone follow-up (16) | Quiet-hours row says blocked and when to reconsider; queue row says why and "ready to call"; brief contents; `tel:+880…` with no claim about the call; guide opens without the bill; "No answer" needs no identity; account outcome needs identity; callback date recorded; nothing about money changes; no Call button without permission and the server refuses it (403); a conversation the retailer started is recorded without permission; fits 390 px |
| 3 | Agreement (15) | Terms become a proposal, not a commitment; duplicate submission recorded once; amended terms replace the earlier proposal; review link; retailer sees it in Bangla with "confirming is not paying"; decline changes nothing else; confirm attributed to the retailer's link; commitment is not a payment; fits 360 px; expired proposal cannot be confirmed; visit needs no phone or permission; wrong typed amount does not confirm; Bangla-digit amount confirms in person (staff-attested); decline in person also needs the typed amount; no staff confirm action |
| 4 | Dispute (10) | Partial dispute from the retailer's bill; bill held; Today shows ৳2,500 disputed and ৳12,500 on hold; staff cannot decide; owner assigns the accountant; accountant prepares a credit note and records the decision; the decision moves no money; the balance falls only after the owner approves the credit note; a reopened case links to the old one, whose decision stays |
| 5 | Payment (7) | Double-clicked and retried cash report recorded once; reported cash not counted; staff and accountant cannot verify (owner only); waiting cash at the top of Payments; concurrent verification counts once; profile shows the payment and new balance |
| 6 | Two-way commitment (5) | Owner records what we promised, assigned and visible to the retailer; cancelling needs a reason; accountant marks it done; retailer sees it done |
| 7 | Permissions (8) | Another workspace gets 404 on every object, the profile and the follow-up page; SR refused by staff APIs and receives no data; staff cannot rename a retailer, change business details or approve a credit note; Settings hidden from staff and refused; accountant sees Money but not Settings |
| 8 | Mobile (26) | Ten owner screens fit 360 and 390 px; the blocked reason is visible; the visit outcome and Save are reachable; all six destinations reachable |

Quiet hours: the script sets the test workspace's window to 23:00–06:00. If run inside that window, it records the call-only checks as SKIPPED (never as passed) and exercises "They contacted us" instead. The final run above was in the evening and skipped nothing.

**SheetJS pin.** The sandbox cannot reach `cdn.sheetjs.com`, so local installs used registry `xlsx@0.18.5` as a stand-in without changing the committed manifests. The test `parser is SheetJS 0.20.3 from the official CDN tarball` therefore fails locally by design. CI installs 0.20.3.

## How to run

```bash
npm run lint                     # ESLint 9 (0 errors required; warnings allowed)
npx tsc --noEmit
DATABASE_URL=postgres://…/duemate_test npm test   # node:test, DB-backed, refuses non-local DBs
npm run build
```

CI (`.github/workflows/ci.yml`) runs on pull requests to `main`, and on pushes to `main`, `release/**` and `final/**`. Since v0.25.0 the main job also checks migration idempotency, and a separate `journeys` job runs `npm run doctor` and the nine journeys (`scripts/journeys-0260.mjs`) and the reported-cash check against a built server. The main job's steps are:
1. `npm ci`
2. lint
3. typecheck
4. migrate a fresh database twice and check that the applied count equals the file count
5. `npm test`
6. the AI call's voice rules (`labs/ai-call/test/unit.test.mjs`)
7. build

It uses only throwaway CI database credentials and no secrets.

## v0.24.0 results (history)

| Check | Result |
|---|---|
| Typecheck | clean |
| ESLint | 0 errors, 424 warnings (mostly `any`, unused variables in older files) |
| Production build | succeeds |
| Full suite, baseline main `004a0c2` (v0.23.17) | 1,149 tests: 1,148 pass, 1 fail (SheetJS pin, see below) |
| Full suite, v0.24.0 (defect-fix pass, local Postgres) | 1,180 tests: 1,179 pass, 0 fail, 1 skipped |
| Fresh migration (disposable DB) | 32 applied; second run applies 0 |

**SheetJS pin.** An earlier sandbox run failed `parser is SheetJS 0.20.3 from the official CDN tarball` because that environment could not reach `cdn.sheetjs.com` and used a registry stand-in. The defect-fix re-run with the pinned tarball installed passes it; no expected failure remains.

### Final suite run

This run used a clean extraction of `DueMate-Final.zip`, a fresh install, the stand-in described above, and `DATABASE_URL=…/duemate_test npm test`.

- Defect-fix re-run: 1,180 tests: 1,179 passed, 0 failed, 1 skipped.
- The tests that need network access (speech synthesis) were refused by the sandbox proxy, as intended. They pass because they test graceful failure.
- From the same extraction: typecheck clean, lint 0 errors, production build OK.
- The server started on an empty `_demo` database, applied 32 migrations, and `/api/health/ready` reported `ready`, version 0.24.0, 0 pending.
- `/`, `/login`, `/retailer` and `/docs` returned 200; signed-out `/dashboard` returned a 307 redirect to sign-in.

An earlier run in the working tree (1,180 tests) found 5 failures besides the SheetJS pin, all fixed before release:
- 2 real UI consistency regressions: new inputs without the shared focus ring, and an opacity-only disabled button with no explanation.
- 3 test pins describing the pre-v0.24 contract.
- A README test, after a changelog link was dropped.

## New tests in v0.24.0

`tests/lifecycle-0240.test.ts` (17 tests):

| Area | Covered |
|---|---|
| Promise lifecycle | discussion never creates a proposal or commitment; proposal → retailer confirm → confirmed; decline; amend supersedes; repeated request idempotent; kept and missed outcomes; staff confirm refused (403); DB guard refuses a confirmed proposal without a retailer source; all Lock rules (cap, balance, dispute, dates, one active) apply at proposal and at confirmation |
| Two-way | distributor commitment created, assigned, done, cancel needs a reason; retailer sees only visible items |
| Identity and privacy | account outcomes refused without verified identity (service and DB constraint); in-person review without any phone number; non-disclosing outcomes allowed without identity |
| Disputes | reference assigned; partial amount validated and stored; evidence type and size checks (415/413), refused after decision; only owner/accountant decide; assignment respected; decision permanent with outcome, reason and credit note; reopen links to the earlier case |
| Financial | partially disputed invoice: only the disputed part reported as disputed in ageing and export, the rest stays collectible |

`tests/migration-inventory-0240.test.ts` (4 tests): every migration file is listed in `docs/DATABASE.md`; numbering is consecutive; the README states the range; newer `down()` functions refuse (the legacy exceptions are listed explicitly).

Updated pins: tests that asserted old behaviour now assert the stricter rules. Staff locking became staff proposing, any staff resolving became owner/accountant only, and the dispute card calls the case API. Each change is commented in the test.

## Browser journeys

**Current (v0.26.0):** `scripts/journeys-0260.mjs` (9 journeys, 119 checks, CI) and `scripts/browser-check-hardening.mjs`; `scripts/browser-check-interactions.mjs` also runs in CI. **Superseded — do not trust a red/green from them on v0.26.0:** `scripts/browser-check.mjs` (v0.21.x copy/labels), `scripts/journeys-0240.mjs` (v0.24.0 UI names), `scripts/journeys-0250.mjs` (v0.25.0, 8 journeys) and `scripts/review-browser.mjs` (pre-overhaul). They are kept for history, not deleted. The v0.24.0 record below is history.

`scripts/journeys-0240.mjs` ran a production build, real Chrome and a fresh disposable `_demo` database. The browser is blocked from every origin but the app. Result: **50 checks, 0 failed** ([evidence/journeys/journeys.json](evidence/journeys/journeys.json), screenshots in the same folder).

1. **Retailer profile**: money by certainty, timeline, links from the ledger, queue and ageing.
2. **Call Companion**: phone channel opens `tel:+880…`; identity must be verified before the bill is shown; in person works with no phone; a proposal is recorded, not a commitment.
3. **Retailer confirmation**: the retailer link lists the proposal and confirms it, creating the commitment with source `retailer-link`; declining another changes nothing.
4. **Dispute**: the retailer disputes part of a bill with a note; staff add evidence; an accountant is assigned and decides; the decision is visible to the retailer and permanent.
5. **Payment**: the accountant cannot verify cash; owner verification counts once.
6. **Permissions**: another workspace gets 404 everywhere; an SR is refused, with no data in the redirect body; no staff confirm action; in-person answers are staff-attested and need the typed amount to confirm or decline.
7. **Mobile**: six owner pages fit 360 px with no horizontal scroll.

## Performance

`scripts/perf-compare.mjs` runs two production builds side by side on identically seeded synthetic data: A is main `004a0c2`, B is this branch. Requests alternate between the builds (ABBA order), one warm-up round is discarded, then 7 rounds run, giving 14 samples per cell. Personas: C (a mid-size workspace) and s2500 (2,500 shops, 10,000 invoices). Final run: [evidence/perf-compare-0240-final.jsonl](evidence/perf-compare-0240-final.jsonl). The first run, which found the regressions below, is [evidence/perf-compare-0240.jsonl](evidence/perf-compare-0240.jsonl).

| Persona | Route | Base median (ms) | v0.24.0 median (ms) | Change | HTML size (KB) |
|---|---|---:|---:|---:|---|
| C | /dashboard | 99 | 93 | −6% | 97 → 97 |
| C | /dashboard/queue | 128 | 136 | +6% | 563 → 546 |
| C | /dashboard/ledger | 90 | 90 | 0% | 130 → 131 |
| C | /dashboard/ageing | 118 | 125 | +6% | 104 → 118 |
| C | /dashboard/settlement | 163 | 167 | +2% | 916 → 916 |
| C | /dashboard/promises | 64 | 61 | −5% | 119 → 122 |
| C | /dashboard/disputes | 111 | 97 | −13% | 1,369 → 380 |
| C | /api/export/ledger | 38 | 38 | 0% | 165 → 165 |
| s2500 | /dashboard | 256 | 256 | 0% | 382 → 382 |
| s2500 | /dashboard/queue | 334 | 327 | −2% | 1,365 → 1,349 |
| s2500 | /dashboard/ledger | 183 | 178 | −3% | 132 → 132 |
| s2500 | /dashboard/ageing | 333 | 348 | +5% | 112 → 126 |
| s2500 | /dashboard/settlement | 337 | 342 | +1% | 1,640 → 1,640 |
| s2500 | /dashboard/promises | 145 | 153 | +6% | 127 → 130 |
| s2500 | /dashboard/disputes | 438 | 231 | −47% | 6,758 → 547 |
| s2500 | /api/export/ledger | 139 | 144 | +4% | 973 → 973 |

**Reading it.**
- Differences within about ±6% are inside run-to-run noise on this machine.
- The first run found two regressions, both fixed before this run:
  - The disputes page was 31–38% slower. It rendered every open dispute with its full history, plus a 6.7 MB policy panel. Paging and bounding fixed it.
  - Ageing was 21% slower for persona C. The SQL was not the cause; an unconditional session-user lookup was, and it is now opt-in.
- Not measured: a hosted database over the network. Many businesses at once: [SCALING.md](SCALING.md#what-was-measured).

## Reading khata photos (2026-12-25)

`tests/khata-reading.test.ts` covers the rules and `tests/khata-photo-route.test.ts` the route and saving, against a stand-in for the AI service.

The real model (`qwen/qwen3.8-27b` on Groq's free plan) was also tried by hand. One photographed page (5 rows, total, 2 notes): every table value right; one note was spelled "kottha" for "kotha". The other pages were made up in handwriting fonts:

| Page | Result |
|---|---|
| 28 rows, 9 payments | all values right |
| 14 rows, 5 wrong sums | all 5 wrong sums copied as written; 1 other digit misread, and marked by the row check |
| Bangla, 4 rows | table right; the total misread by a digit, and marked; the note misread in one of two tries |
| One shop's page, 4 rows | right, goods kept as notes |

Asked row by row, the same model quietly "corrected" wrong sums. That is why it is asked column by column, Balance first. This is a small check, not an accuracy figure for real shops' handwriting.
