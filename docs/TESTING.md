# Testing (v0.24.0)

All results below come from local runs in the build sandbox on 19 December 2026: 2 CPU cores, PostgreSQL 16 on loopback, Node 22. **No GitHub Actions run exists for this branch.** It could not be pushed from the build environment, so the CI workflow has not run on it.

## How to run

```bash
npm run lint                     # ESLint 9 (0 errors required; warnings allowed)
npx tsc --noEmit
DATABASE_URL=postgres://…/duemate_test npm test   # node:test, DB-backed, refuses non-local DBs
npm run build
```

CI (`.github/workflows/ci.yml`) runs on every branch push and on PRs to `main`, with these steps:
1. `npm ci`
2. lint
3. typecheck
4. migrate a fresh database twice and check that the applied count equals the file count
5. `npm test`
6. build

It uses only throwaway CI database credentials and no secrets.

## Results

| Check | Result |
|---|---|
| Typecheck | clean |
| ESLint | 0 errors, 424 warnings (mostly `any`, unused variables in older files) |
| Production build | succeeds |
| Full suite, baseline main `004a0c2` (v0.23.17) | 1,149 tests: 1,148 pass, 1 fail (SheetJS pin, see below) |
| Full suite, v0.24.0 (extracted release ZIP) | 1,171 tests: 1,170 pass, 1 fail (SheetJS pin, see below) |
| Fresh migration (disposable DB) | 32 applied; second run applies 0 |

**The one expected failure.** `parser is SheetJS 0.20.3 from the official CDN tarball` fails only in the sandbox. That environment cannot reach `cdn.sheetjs.com`, so `npm ci` was replaced by an install with registry `xlsx@0.18.5` standing in, and the committed manifests were restored. On a normal install host (CI or production) the pinned 0.20.3 tarball installs and the test passes.

### Final suite run

This run used a clean extraction of `DueMate-Final.zip`, a fresh install, the stand-in described above, and `DATABASE_URL=…/duemate_test npm test`.

- 1,171 tests: 1,170 passed, 1 failed (the SheetJS pin), 0 skipped, 0 cancelled, in 187 s.
- The tests that need network access (speech synthesis) were refused by the sandbox proxy, as intended. They pass because they test graceful failure.
- From the same extraction: typecheck clean, lint 0 errors, production build OK.
- The server started on an empty `_demo` database, applied 32 migrations, and `/api/health/ready` reported `ready`, version 0.24.0, 0 pending.
- `/`, `/login`, `/retailer` and `/docs` returned 200; signed-out `/dashboard` returned a 307 redirect to sign-in.

An earlier run in the working tree (1,171 tests) found 5 failures besides the SheetJS pin, all fixed before release:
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

`scripts/journeys-0240.mjs` runs a production build, real Chrome and a fresh disposable `_demo` database. The browser is blocked from every origin but the app. Result: **50 checks, 0 failed** ([evidence/journeys/journeys.json](evidence/journeys/journeys.json), screenshots in the same folder).

1. **Retailer profile**: money by certainty, timeline, links from the ledger, queue and ageing.
2. **Call Companion**: phone channel opens `tel:+880…`; identity must be verified before the bill is shown; in person works with no phone; a proposal is recorded, not a commitment.
3. **Retailer confirmation**: the retailer link lists the proposal and confirms it, creating the commitment with source `retailer-link`; declining another changes nothing.
4. **Dispute**: the retailer disputes part of a bill with a note; staff add evidence; an accountant is assigned and decides; the decision is visible to the retailer and permanent.
5. **Payment**: the accountant cannot verify cash; owner verification counts once.
6. **Permissions**: another workspace gets 404 everywhere; an SR is refused, with no data in the redirect body; staff cannot confirm for a retailer.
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
- Not measured: a hosted database over the network, or concurrent load. The earlier 20-user profile is in `AUDIT/QA-AND-PERFORMANCE.md`.
