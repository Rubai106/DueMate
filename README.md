# DueMate · v0.22.5

DueMate helps a Bangladesh distributor and retailer agree what is owed, what can be paid and when. Staff open an overdue invoice. The retailer can confirm the current balance, dispute it, decline collection, request a person or propose different terms in Bangla. A commitment receipt and a later payment allocation carry distinct evidence.

### v0.22.5 — retailer links behind a reverse proxy (live)

- Minted retailer/SR links now use the public app URL (`NEXT_PUBLIC_APP_URL` wins, then forwarded proxy headers) instead of the internal `localhost:10000` host Render presents, and the one-time-link confirmation redirects with a relative `/retailer` path instead of consuming the token and landing on that dead internal address (PR #18, found on the live service).
- Live since 13 December 2026 at https://duemate-5gbr.onrender.com — free Render web service (Singapore) with external Neon PostgreSQL (`duemate-staging`), staging/demo-grade: the free instance sleeps after ~15 minutes idle and takes about a minute to wake, so it is not dependable customer-facing production hosting. Health endpoint verified green (`pendingMigrations: 0`); retailer one-time-link journey verified end to end on the live service. `NEXT_PUBLIC_APP_URL` must be set to the public HTTPS address — it takes precedence over forwarded proxy headers when generating retailer links (PR #18 fixed links using Render's internal `localhost:10000` host and the post-confirmation redirect to that host; links now use the public URL and a relative `/retailer` redirect). No real-customer pilot and no external security assessment yet; bKash is sandbox-only and automated calling is unavailable.

### v0.22.4 — allocation integrity fix

- The legacy single-invoice cash-allocation request now **refuses any receipt that already has split allocations**. Before this fix it only checked whether the receipt was linked to an invoice, so an old-format request after a split could link the whole receipt again and count the same money twice. Split receipts stay on the split path, which handles remainders and reversals correctly. Regression tests split first, then fire the old request and prove balances and records are unchanged.
- Public copy now says **AI-assisted browser negotiation** everywhere (landing trial terms, registration, dashboard, approval messages) instead of "AI calling" — automated outbound calls remain unavailable and disclosed as such.

### v0.22.3 — split cash allocation

- Confirmed cash can now be **split across several same-shop invoices**, or partially allocated leaving a remainder unallocated for later. The owner enters every amount; nothing is allocated automatically. Each line is atomic with the rest of the request, idempotent on retry, receipted, and reversible line by line through the existing review flow.
- Linked cash now reads **Matched** in Settlement as soon as any of it is allocated — including partial allocations — instead of staying "Confirmed" until the invoice settled.
- `scripts/cash-review.mjs` runs in GitHub Actions against a disposable demo database, so the allocation journey is a repeatable hosted check.

### v0.22.2 — final deployment blocker fix

- Import confirmation is now bounded on the server as well as in the browser: request bytes are capped while streaming before JSON parsing, at most 10,000 rows are accepted, and field types/lengths are strictly validated before any database write. Structurally invalid batches leave shops, invoices, balances and import batches unchanged.
- Spreadsheet import uses SheetJS CE **0.20.3** from the official SheetJS CDN tarball (pinned in `package.json`, sha512 integrity in `package-lock.json`). The npm registry copy of `xlsx` is frozen at the vulnerable 0.18.5 (CVE-2023-30533, CVE-2024-22363) — do not switch back to a registry range; updates are manual. Browser import bounds (5 MB file, 10,000 rows, 32 columns, zip-bomb caps) live in `lib/spreadsheetGuard.ts`; server confirmation bounds live in `lib/importConfirmValidation.ts`. Dependency audit: [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md).
- The preceding v0.22.1 release is merged to `main` (`ba06be8074c1c8bc841e1806a11c37edb0afb2e7`) via PR #10; GitHub CI run #109: 941 tests passed, 0 failed, 0 skipped. (Historical, at v0.22.1: staging and production deployment had not yet been completed; the free demo deployment went live 13 Dec 2026, see v0.22.5 above.)

### v0.22.0 — production readiness

- **Credit notes** (returns, damage, expiry, schemes, discounts) with an approval workflow: no self-approval, and never counted as money. [Guide](docs/guides/CREDIT-NOTES.md)
- **Daily Excel/CSV import** with column mapping (English and Bangla headings), per-row outcomes, a batch record, a row report, and safe retries. [Guide](docs/guides/CSV-IMPORT.md)
- **Overdue ageing** by due date (not due / 1–7 / 8–15 / 16–30 / >30), with disputed and pending amounts kept separate, plus a **ledger export**.
- **Roles:** owner, accountant, staff and **SR**. SRs work on a phone at `/sr` and see only the shops on their routes. Routes, credit limits and a field-visit review.
- **Deployment:** environment validation at boot, `/api/health/ready`, a backup/restore/upgrade drill (`npm run drill:backup`) and a runbook.

Docs: [Install](docs/INSTALL.md) · [Environment](docs/ENVIRONMENT.md) · [Production deployment](docs/PRODUCTION-DEPLOYMENT.md) · [Migration and recovery](docs/MIGRATION-AND-RECOVERY.md) · Guides: [Distributor onboarding](docs/guides/DISTRIBUTOR-ONBOARDING.md), [Accountant](docs/guides/ACCOUNTANT.md), [SR](docs/guides/SR.md), [Retailer (বাংলা)](docs/guides/RETAILER.md), [Payment verification](docs/guides/PAYMENT-VERIFICATION.md), [Trial](docs/guides/TRIAL.md), [Security and privacy](docs/guides/SECURITY-AND-PRIVACY.md).

**Release packet:** [CONGRESS/production-readiness/](CONGRESS/production-readiness/RELEASE-NOTES.md): baseline, implementation, financial integrity, security audit, test results, deployment readiness, runbook, known limitations. Earlier packets under `CONGRESS/` are historical records.

### Run locally

Use Node 22 and PostgreSQL 16. Install with `npm ci`. Configure an application database and private session/receipt secrets per [.env.example](.env.example). Apply migrations and provision the first administrator with `node --env-file-if-exists=.env scripts/bootstrap.mjs`. Then run `npm run build` and `npm start`. An operational bootstrap creates zero sample shops. For disposable fixture setup, rehearsal and rollback, see the [deployment runbook](CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md).

### What decides a financial action

- Each distributor has a scoped shop relationship. Equal phone numbers start separate. Two authenticated retailer relationships can explicitly link a self-declared weekly limit.
- PostgreSQL locks the policy and invoice while validating the remaining balance, active week and one active commitment. Staff receive no capacity-dependent offer list. A yes/no decision can still reveal information through repeated attempts.
- Delivery relief uses the original dates. A destination week with insufficient capacity sends the item to review. Unconfirmed cash, simulation and unallocated claims stay outside paid totals.
- Consent has a source and version. The default demonstration uses the browser. Configured voice can send speech to Groq (US) for transcription and text to Google for synthesis. Local release evidence used controlled substitutes for online services.
- Legacy PromiseProofs attest the original fulfillment record. Typed references identify a commitment or a reconciled allocation, amount, date, provenance, environment and amendments.

The locally served three.js r149 asset is at `public/three.min.js`, never a CDN. The maintained implementation is a Next.js modular monolith with PostgreSQL via pg. [CHANGELOG.md](CHANGELOG.md)

Self-service: a distributor can register a 30-day trial workspace (20 shops, 100 invoices, enforced on the server). AI negotiation and bKash links unlock only after the platform administrator records how the owner was verified. There is no SMS code, so a signup mobile number is treated as unverified.

[RC4 packet (v0.21.1): security, scorecard, competitors, costs, validation](CONGRESS/rc4/README.md) · [Congress summary](CONGRESS/one-page-summary.md) · [Release handoff and evidence](CONGRESS/evidence-register.md) · [Pilot protocol](CONGRESS/pilot.md)

**Current state and evidence:** [CONGRESS/production-readiness/](CONGRESS/production-readiness/RELEASE-NOTES.md) (v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed / 0 failed / 1 skipped, hosted cash-allocation browser journey passed); deploy v0.22.5 or later, never earlier; live at https://duemate-5gbr.onrender.com on free Render + external Neon, demo-grade). Historical: [CONGRESS/final-audit/](CONGRESS/final-audit/README.md) — what works today, what is disabled (automated phone calls), what the AI does and does not decide, the verification run and the remaining human-validation gaps. Historical release packets (RC1–RC4) are kept under `CONGRESS/` as dated records.

### What is off on this release

- **Automated phone calls are not offered.** The telephony code is present but frozen: the server refuses dispatch unless `DUEMATE_ALLOW_REAL_DISPATCH=true`, and no call button is shown while it is off. Follow-up is the retailer's one-time link and the staff-led browser negotiation.
- **bKash** runs against the sandbox; live merchant settlement has not been demonstrated.
- **No SMS/OTP.** A signup mobile number is unverified until the DueMate team confirms it before approval.

[Privacy](app/privacy/page.tsx) and [terms](app/terms/page.tsx) are served at `/privacy` and `/terms`.
