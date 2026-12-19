# Test results — v0.22.5

> **Historical packet — v0.22.5, 13 December 2026.** Current release is v0.23.1 on `main` (`c834740`, PR #23), merged and live at https://duemate-5gbr.onrender.com (free, demo-grade hosting; migrations through 0022; suite at v0.23.1: 1014 tests, 1013 passed / 0 failed / 1 skipped). Version, test-count and migration statements below describe v0.22.5 and are kept as dated evidence; for current instructions see `README.md`, `DEPLOY.md`, `docs/archive/PRODUCTION-DEPLOYMENT.md` and `CHANGELOG.md`. Never deploy below v0.22.5, and once migration 0021/0022 data exists never below v0.23.1.

**Current state:** v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed, 0 failed, 1 skipped, hosted cash-allocation browser journey passed). Live demo deployment at https://duemate-5gbr.onrender.com (free Render + external Neon); health endpoint green (`pendingMigrations: 0`) and retailer one-time-link journey verified live 13 Dec 2026. Sections below are the dated records for v0.22.2 and v0.22.0, kept as history — their 'not yet deployed' lines are historical.

---

# Test results — v0.22.2 (historical)

**Base state:** v0.22.1 is on `main` (`ba06be8074c1c8bc841e1806a11c37edb0afb2e7`) via PR #10. **GitHub Actions run #109: 941 tests passed, 0 failed, 0 skipped** (run number per the release brief). Staging and production deployment have not yet been completed. v0.22.2 adds server-side import-confirmation protection only.

**Local verification (2026-12-13, Asia/Dhaka; loopback PostgreSQL 16, synthetic data only):**

| Command | Result |
|---|---|
| `npm ci` | OK (175 packages) |
| `npx tsc --noEmit` | clean (0 errors) |
| `DATABASE_URL=postgres://…/duemate_test npm test` | **949 tests: 949 passed, 0 failed, 0 skipped** (941 baseline + 8 new import-security tests) |
| `npm run build` | exit 0 |
| `node scripts/browser-check.mjs` (production build, disposable `*_demo` DB with synthetic personas) | **94 checks, 0 failed** |
| `npm run drill:backup` | **DRILL PASSED**: upgrade, backup, restore and 11 verifications (`evidence/backup-restore-drill.json`) |
| Dependency audit | OSV exact-version check over the lockfile: 202 packages (98 production, 104 dev); only hits are the two documented npm-scoped SheetJS false positives (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`) against the official CDN 0.20.3 build, which is past both upstream fixes. `npm audit` endpoint is blocked in the restricted environment (403), so OSV is the recorded check. |

New tests: `tests/import-confirm-security-0222.test.ts` (8 tests) calls the route handler directly, bypassing the import panel: oversized declared and streamed bodies, 10,001 rows, wrong content type, malformed JSON/objects, wrong types, unsupported fields including `__proto__`, extremely long shop names and invoice references — each rejection is proven to leave shops, invoices, balances and `import_batches` byte-identical (snapshot hashes before/after). Domain-invalid amounts (negative, fractional, over the PostgreSQL `INTEGER` range) and impossible dates create no ledger rows and cannot overflow batch totals. Legitimate English and Bangla rows import end to end, and the 10,000-row boundary is accepted.

---

# Test results — v0.22.0 (historical)

**Merged state:** v0.22.0 is on `main` (`1333148ade9bb5efce5bf52f1cf3c54d89332309`) via PR #9. **GitHub Actions run #105: 930 tests passed, 0 failed, 0 skipped.** Staging and production deployment have not yet been completed.

**Restricted local environment (the table below):** Linux container, Node v22.23.5, npm, PostgreSQL 16 (local cluster, loopback), Google Chrome via playwright-core. Network egress is restricted: `api.groq.com`, `translate.google.com`, GitHub and Google account hosts are blocked. All data is synthetic. Date 2026-12-12 (Asia/Dhaka).

## Gates on the final code

| Command | Result |
|---|---|
| `npm ci` | OK |
| `npx tsc --noEmit` | clean (0 errors) |
| `DATABASE_URL=postgres://…/duemate_test npm test` | **930 tests: 928 passed, 2 environment-dependent failures, 0 skipped (restricted local environment; GitHub Actions run #105: 930 passed, 0 failed, 0 skipped)** (131 s), final run after the last change |
| `npm run build` | exit 0 |
| `node scripts/browser-check.mjs` (production build, `next start`, demo DB with the synthetic personas) | **94 checks, 0 failed** (`evidence/browser-check.json`, screenshots in `evidence/screens/`) |
| `npm run drill:backup` | **DRILL PASSED**: upgrade, backup, restore and 11 verifications (`evidence/backup-restore-drill.json`) |
| `scripts/profile-0220.ts`, `scripts/page-timing-0220.mjs` | see Performance below (`evidence/page-timings.jsonl`) |

**The 2 restricted-local failures are environmental, and also fail at baseline** (both pass in GitHub Actions run #105):
- `preflight: admin route is admin-only and returns the same checks`
- `preflight: the CLI script prints the checklist and exits 1 when a check fails`

Both contact `api.groq.com` and `translate.google.com`, which the sandbox refuses (HTTP 403 from the egress proxy). They are reported, not skipped or weakened.

## New test files in v0.22.0

| File | Tests | Covers |
|---|---|---|
| `adjustments-0220` | 11 | credit-note workflow, policy, self-approval, stale balance, idempotency, concurrent approval, DB guards (both directions), cross-tenant, SR refusal, validation |
| `import-batches-0220` | 8 | mapping (English/Bangla/reordered), short rows, batch outcomes and totals, row report, identical retry 409, concurrent identical and overlapping imports, trial limit refusing the whole batch, template, tenant, SR, formula guard |
| `roles-routes-0220` | 13 | routes, cross-workspace SR and route triggers, SR scope, SR refused by the staff API, visits (staff-entered, no balance change), SR cash pending and idempotent, route removal revoking access, visit review, ageing buckets/filters/reconciliation/date range/verified column, export columns and isolation, credit limits, role creation |
| `ai-bangla-0220` | 4 | the brief's 7 statements, variants, a normal proposal still works, end to end with no commitment or payment |
| `deploy-readiness-0220` | 7 | env validation (errors, no values printed, dev warnings, demo-only on `*_demo`, live warnings), readiness 200/503 |
| `sr-dashboard-leak-0220` | 3 | every dashboard page reads its tenant through `tenant.ts` |
| `scenarios-0220` | 3 | QR/bKash reported but not verified; disputed partial invoice; return, damaged and scheme notes |

Category runs: migrations (every test file migrates a fresh schema; upgrade and restore in the drill), financial invariants (`financial-invariants-0211`, `adjustments-0220`, `scenarios-0220`), security and tenant (`tenant-isolation-*`, `registration-0210`, `platform-admin-0211`, `csrf-*`, `r1r4-0213`, `roles-routes-0220`, `sr-dashboard-leak-0220`), CSV (`importRows`, `import-batches-0220`), OCR (`ocr-hardening-0170`, `final-audit-0212` B6, browser OCR checks), AI (`synthetic-eval-0211`, `final-audit-0212`, `ai-bangla-0220`), concurrency (`postgres-concurrency-0180`, `adjustments-0220`, `import-batches-0220`). All pass. Accessibility and responsive coverage comes from the browser check: zero-pixel horizontal overflow at 320–1920 px on public, staff, owner and SR pages; one `h1` per page; keyboard focus ring; `lang` attribute.

## The 30 mandatory scenarios

| # | Scenario | Evidence |
|---|---|---|
| 1 | Workspace registration | browser "register workspace in browser"; `registration-0210` |
| 2 | Shop creation | browser "owner creates a shop" |
| 3 | Invoice creation | browser "owner creates an invoice" |
| 4 | Excel/CSV import | browser "import reads Bangla, reordered headings", "import creates a batch"; `import-batches-0220` |
| 5 | Duplicate invoice | `import-batches-0220` (already_exists, concurrent overlap); browser "re-importing the identical file is refused" |
| 6 | Invalid invoice row | `import-batches-0220`, `importRows` |
| 7 | Uncertain OCR row | `final-audit-0212` B6; browser "corrected OCR rows are saved only on confirm" |
| 8 | Partial cash payment | `financial-invariants-0211`; backup-drill seed (partial cash) |
| 9 | QR payment reported, not verified | `scenarios-0220` |
| 10 | Owner payment verification | `financial-invariants-0211`, `phase2-01200` |
| 11 | Duplicate payment submission | `postgres-concurrency-0180`; `roles-routes-0220` (SR cash retry) |
| 12 | Return adjustment | `adjustments-0220`, `scenarios-0220`; browser credit-note flow |
| 13 | Damaged-goods credit note | `scenarios-0220` |
| 14 | Scheme adjustment | `scenarios-0220` |
| 15 | Disputed invoice | `final-audit-0212`; ageing/export tests |
| 16 | Disputed partial invoice | `scenarios-0220` |
| 17 | Retailer refusal | `ai-bangla-0220` ("আজ দিতে পারব না" → decline); `final-audit-0212` |
| 18 | Stop-contact request | `ai-bangla-0220` (stop persists, the ৳5000 is not a commitment); `release-candidate` |
| 19 | Wrong-party response | `ai-bangla-0220` ("আমার দোকানের চালান না" → dispute); `final-audit-0212` (not my shop → identity) |
| 20 | Ambiguous payment date | `final-audit-0212`, `synthetic-eval-0211` (weekday = today, "kal" → clarify) |
| 21 | Promise Lock | `duplicate-promise-01116`, `release-candidate` |
| 22 | Missed promise | `promise-expiry-0170` |
| 23 | Human-assisted follow-up | `roles-routes-0220` (SR visit, review); browser "SR records a visit" |
| 24 | SR route isolation | `roles-routes-0220`; browser "SR is sent to /sr", "SR redirect body carries no workspace data", "SR is refused by the staff API" |
| 25 | Cross-tenant access attempt | `tenant-isolation-*`, `adjustments-0220`, `roles-routes-0220`, `import-batches-0220` |
| 26 | Trial limit reached | `registration-0210`, `import-batches-0220`; browser "21st shop refused" |
| 27 | Workspace suspension | `registration-0210`, `platform-admin-0211`; browser "suspension ends the owner's live session" |
| 28 | Data export | `roles-routes-0220`; browser "accountant exports the ledger CSV" |
| 29 | Backup | drill |
| 30 | Restore | drill |

## Personas and scale (synthetic, `scripts/seed-personas.ts`)

A (95 shops / 65 on credit / 1 SR / 260 invoices), B (340 / 230 / 3 SRs / 1,150), C (480 / 310 / 6 SRs / 1,860), and a scale workspace (2,500 shops / 50,000 invoices / 31 SRs). Browser flows ran on persona A. All page timings ran on every workspace.

**Server-rendered page times over HTTP, median of 3** (`next start`, same host as PostgreSQL):

| Page | A | B | C | 2,500 shops / 50k invoices |
|---|---|---|---|---|
| Overview | 69 ms | 83 | 79 | 954 ms |
| Call queue | 118 | 102 | 100 | 1,223 |
| Ledger | 51 | 62 | 84 | 723 |
| Ageing | 78 | 77 | 150 | 752 |
| Routes & SRs | 45 | 62 | 69 | 369 |
| Credit notes | 24 | 22 | 31 | 35 |
| Settlement | 113 | 219 | 191 | 1,258 (was 6,305 ms / 53 MB before bounding) |
| Promises | 38 | 58 | 65 | 731 (was 9.5 MB) |
| Disputes | 79 | 182 | 124 | 1,832 (9.5 MB, a known limitation) |
| Ledger export CSV | 21 | 38 | 52 | 760 (4.5 MB) |
| SR tasks API | 19 | 23 | 27 | 49 |

Before migration 0018, the same ageing query took 1.7 s for persona C (1,860 invoices) and grew about 1 ms per invoice. The plan showed a sequential scan of `payments` per invoice for pending cash.
