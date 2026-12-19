# DueMate

**Current release v0.24.0, December 2026.** Start with the [product overview](docs/PRODUCT-OVERVIEW.md), [user guide](docs/USER-GUIDE.md), [test results](docs/TESTING.md), [research and validation](docs/RESEARCH-AND-VALIDATION.md) and [known limitations](docs/KNOWN-LIMITATIONS.md). Migrations 0001–0032.

v0.24.0 makes the retailer the only one who can confirm a commitment: staff record *proposals*, and the retailer confirms or declines them on their link or in person. Calls use the **Call Companion** (identity → willingness → disclosure → recorded outcome; your own phone dials, DueMate places no calls). Disputes are cases with a reference, partial amount, evidence from both sides, an assigned reviewer and a permanent decision. The distributor's own commitments to retailers are tracked too. Each retailer has a profile page with every record on both sides. Use synthetic data to practise.

**Trade-credit resolution for FMCG distributors in Bangladesh, with Bangla-enabled retailer negotiation.** The retailer journey (link, bills, promise, dispute, consent) is Bangla with an English toggle; the staff dashboard is primarily English and its Bangla copy is draft, not independently reviewed. DueMate helps a distributor and a retailer agree what is owed, what can be paid, and when — with every commitment and payment carrying its own evidence.

[![CI](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml/badge.svg)](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml)

**Live demo:** https://duemate-5gbr.onrender.com — free-tier hosting; the instance sleeps after ~15 minutes idle and takes about a minute to wake.

## What it does

Small and mid-sized FMCG distributors sell to retailers on short-term trade credit, tracked in paper *khata* books and chased by phone. DueMate replaces that chase with a shared, checkable record: the distributor records shops and invoices (balances are always derived from records, never typed over); the retailer opens a secure one-time link — no login, no app — checks the bill in Bangla or English, and confirms it, disputes it, asks for a person, or proposes a repayment date and amount. A promise is locked only within the retailer's own weekly capacity (**Promise Lock**); cash counts only when the owner confirms it; disputes pause collection pressure first (**dispute-first gate**).

DueMate is a record and agreement tool. It does not hold money, does not score creditworthiness, and a confirmed promise is an agreement record, not a payment. The retailer is never shown a capacity-dependent offer list — there is no capacity-dependent offer list to infer the retailer's room from; a proposal is answered yes/no, with the reason when refused.

## Core features

- **Ledger, invoices & overdue ageing** — per-shop balances; not due / 1–7 / 8–15 / 16–30 / >30 days, disputed and pending amounts kept separate; ledger export.
- **Retailer one-time links** — signed, single-use, 24-hour links (copy, QR, WhatsApp share). The retailer's phone number alone never opens their bills.
- **Promise Lock & commitment lifecycle** — discussion → proposal → retailer confirmation → confirmed → due → kept/missed. Only the retailer's own act confirms (database-enforced); capacity, balance, dispute and date checks; verifiable commitment receipts.
- **Two-way commitments** — the distributor's own promises (corrected bill, credit note, replacement, call-back) with owner, due date and retailer visibility.
- **Call Companion** — identity check before any account detail, `tel:` handoff to the user's own phone, in-person and visit modes without a phone number, 13 structured outcomes.
- **Retailer profile** — money split by certainty, invoices, next steps and a full two-sided record.
- **Disputes** — retailer- or staff-raised cases with reference, type, full or partial amount, evidence (notes and photos) from both sides, assigned reviewer, outcome and retailer-visible reason, linked credit note, permanent history and reopen; collection paused until decided.
- **Settlement desk** — owner-confirmed cash, single and split allocation across invoices with append-only audit and per-line reversal; bKash reconciliation view (sandbox only).
- **Credit notes** — returns, damage, expiry, schemes, discounts; approval workflow, no self-approval, never counted as money received.
- **Import** — daily Excel/CSV import with English/Bangla column mapping, per-row outcomes and batch records; handwritten khata photo OCR with an uncertain-row review gate.
- **Roles** — owner, accountant, staff, and sales representatives (SRs) who see only their route shops in a phone workspace at `/sr`.
- **AI-assisted browser negotiation** — staff-led, in-browser Bangla negotiation. Audio starts off. When enabled, voice clips go to Groq (US) for transcription and the speaker can edit the text before sending it. The chat model receives amounts, dates and scrubbed conversation text only — never the shop name, invoice number or phone number — and reply text goes to gTTS for speech. Automated outbound phone calls are **not** offered.
- **Receivables intelligence & responsible collections** — immutable daily snapshots with trend/ageing movement (gaps shown as gaps), a central collection-policy engine (dispute/no-contact/quiet-hours gates enforced server-side), period close-out, workspace export with a SHA-256 manifest, and a read-only partner API with signed webhooks.
- **Self-service registration & platform console** — 30-day trial workspace (20 shops, 100 invoices, enforced server-side); AI negotiation and payment links unlock only after platform-admin approval with a recorded verification; workspace approval/suspension and audited platform-admin grants.

## How it works

1. **Owner/staff** add shops and invoices (manually or by import).
2. **Staff** send the retailer a one-time link for their shop.
3. **Retailer** opens the link, checks the bill, and confirms, disputes (all or part), proposes a repayment within their weekly capacity, or confirms/declines terms staff recorded after talking with them.
4. **Owner** verifies every payment — cash recorded by staff counts only after owner confirmation; allocations are audited and reversible.
5. **Everyone** sees the same balance: outstanding, promised, disputed and collected amounts are separate, and receipts can be verified by code.

## Tech stack

Next.js 15 (App Router) + React 19, TypeScript, Tailwind CSS — a modular monolith; financial rules live in `lib/`, routes in `app/`. PostgreSQL 16 (Neon in the live demo) via `pg`, versioned migrations in `migrations/`. AI: Groq Whisper (Bangla speech-to-text) + gpt-oss-120b (reply drafting), gTTS fallback; Tesseract for khata OCR. The dashboard coin uses vendored three.js r149 (`public/three.min.js`), served locally, never a CDN. Hosting: Docker; Render Blueprint (`render.yaml`) + external Neon PostgreSQL; health at `/api/health/ready`.

## Run locally

Prerequisites: **Node.js 22+** and **PostgreSQL 16**.

```bash
npm ci
cp .env.example .env        # fill in the values below
node --env-file-if-exists=.env scripts/bootstrap.mjs   # migrations + first admin
npm run build && npm start  # http://localhost:3000  (or: npm run dev)
```

Required environment variables (full list: [.env.example](.env.example), [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md)): `DATABASE_URL` (PostgreSQL connection string) · `DUEMATE_ADMIN_PASSWORD` (creates the first `admin` at bootstrap; change on first sign-in) · `RETAILER_LINK_SECRET` (signs retailer links) · `RECEIPT_HMAC_SECRET` (signs receipts) · `NEXT_PUBLIC_APP_URL` (public HTTPS address; takes precedence when generating links). Optional: `GROQ_API_KEY`, `BKASH_*` (sandbox), `DUEMATE_PLATFORM_ADMIN_USERNAMES`, call-window and trial-cap settings. Telephony variables exist but automated calling is off by default and refused unless explicitly enabled.

Notes: `npm ci` downloads the spreadsheet parser (SheetJS CE 0.20.3) from the official SheetJS CDN tarball pinned in `package.json` — install hosts must reach `cdn.sheetjs.com`; do not switch to the npm registry `xlsx` package (frozen at a vulnerable version). Bootstrap creates an empty workspace; demo data is opt-in (`DUEMATE_SEED_DEMO_STAFF`, `DUEMATE_DEMO_DATASET`) and refused outside a disposable demo database. A `docker-compose.yml` is included for a local app + database stack.

## Deployment

The live demo deploys from `render.yaml` (Render Blueprint, free web service) with an external Neon PostgreSQL database supplied through Render environment variables. Set `NEXT_PUBLIC_APP_URL` to the public HTTPS address — retailer links are generated from it. Migrations run at boot; `/api/health/ready` reports database and migration state. Guides: [DEPLOY.md](DEPLOY.md) · [Production deployment](docs/PRODUCTION-DEPLOYMENT.md) · [Install](docs/INSTALL.md) · [Migration and recovery](docs/MIGRATION-AND-RECOVERY.md) — read the rollback section first: rollback means restoring a backup, never running migration `down()` against production data, and never deploying below v0.22.5 — and once migration 0021–0023 data exists, never below v0.23.2; restore a backup instead.

## Testing

`npm test` uses a loopback PostgreSQL test database. See [QA and performance](AUDIT/QA-AND-PERFORMANCE.md) for branch results, limitations and browser fixtures. Lint: `npm run lint` (ESLint 9). CI (`.github/workflows/ci.yml`) runs on every branch push and on pull requests to main: lint, typecheck, migrations applied twice to a fresh database, tests and build, with no secrets. Results: [docs/TESTING.md](docs/TESTING.md).

## Project structure

`app/` Next.js routes and UI (dashboard, retailer, admin, sr, api) · `lib/` domain logic (ledger, promises, allocation, auth, AI, import) · `migrations/` versioned PostgreSQL migrations (0001–0032) · `scripts/` bootstrap, seed, drills, reviews · `tests/` unit + database-backed suite · `docs/` install, environment, deployment, security and role guides · `CONGRESS/` competition submission packet and dated release records.

Role guides: [Distributor onboarding](docs/guides/DISTRIBUTOR-ONBOARDING.md) · [Accountant](docs/guides/ACCOUNTANT.md) · [SR](docs/guides/SR.md) · [Retailer (বাংলা)](docs/guides/RETAILER.md) · [Payment verification](docs/guides/PAYMENT-VERIFICATION.md) · [Credit notes](docs/guides/CREDIT-NOTES.md) · [CSV import](docs/guides/CSV-IMPORT.md) · [Trial](docs/guides/TRIAL.md) · [Security and privacy](docs/guides/SECURITY-AND-PRIVACY.md)

## Competition evidence closure

The five remaining human-evidence gaps have current, actionable protocols: [distributor interviews and willingness to pay](CONGRESS/evidence-closure/DISTRIBUTOR-DISCOVERY.md), [a permissioned pilot](CONGRESS/evidence-closure/PILOT-PROTOCOL.md), [independent Bangla evaluation](CONGRESS/evidence-closure/BANGLA-EVALUATION.md), [external application-security assessment](CONGRESS/evidence-closure/EXTERNAL-SECURITY-ASSESSMENT.md), and [NRB expert contribution](CONGRESS/evidence-closure/NRB-COLLABORATION.md). These are preparation documents, **not completed evidence**. See the [master plan](CONGRESS/evidence-closure/README.md).

## Limitations

Honest current state, kept current in [known limitations](docs/KNOWN-LIMITATIONS.md): **no real-customer pilot yet** and no independent external application-security assessment (internal reviews and automated testing are not a substitute); **hosting is demo-grade** (free-tier sleep/wake, not dependable customer-facing production hosting); **bKash is sandbox-only** — live merchant settlement has not been demonstrated, and owner-confirmed cash recording is the settlement flow; **no automated outbound calls, no SMS/OTP** (a signup mobile number is unverified until the team confirms it before approval); Bangla copy has not yet had a full native-speaker review and AI accuracy figures are not claimed.

## Status

Current release: v0.24.0 (product overhaul on v0.23.17: retailer-confirmed commitment lifecycle, two-way commitments, Call Companion, dispute cases, retailer profile; migrations through 0032; suite TESTCOUNT tests locally — see [docs/TESTING.md](docs/TESTING.md) for the exact results, including the one environmental failure in the build sandbox). Not yet deployed: the demo at the URL above serves the last release the owner deployed (free-tier, demo-grade hosting). Deploy v0.24.0 once verified ([upgrade notes](docs/DEPLOYMENT.md#upgrading-to-v0240)); never below v0.22.5, once migration 0021–0023 data exists never below v0.23.2, and once 0032 data exists never below v0.24.0 — rollback means restoring a backup. Release history: [CHANGELOG.md](CHANGELOG.md). Competition packet and evidence: [CONGRESS/](CONGRESS/one-page-summary.md). Private project — no license granted; all rights reserved.
