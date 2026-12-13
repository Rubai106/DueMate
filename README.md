# DueMate

**Bangla-first trade-credit resolution for FMCG distributors in Bangladesh.**
DueMate helps a distributor and a retailer agree what is owed, what can be
paid, and when — with every commitment and payment carrying its own evidence.

[![CI](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml/badge.svg)](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml)

**Live demo:** https://duemate-5gbr.onrender.com
Free-tier hosting: the instance sleeps after ~15 minutes idle and takes about
a minute to wake. Open it once before a demo.

## What it does

Small and mid-sized FMCG distributors sell to retailers on short-term trade
credit, tracked in paper *khata* books and chased by phone. DueMate replaces
that chase with a shared, checkable record:

- The distributor records shops and invoices; balances are always derived
  from records, never typed over.
- The retailer opens a secure one-time link — no login, no app — checks the
  bill in Bangla or English, and confirms it, disputes it, asks for a person,
  or proposes a repayment date and amount.
- A promise is locked only within the retailer's own weekly capacity
  (**Promise Lock**). Requests above capacity are refused with the reason,
  not silently accepted.
- Cash counts only when the owner confirms it. Confirmed cash can be
  allocated to one invoice or split across several, with an append-only
  audit trail and per-line reversal.
- Disputes stop collection pressure first (**dispute-first gate**): a
  disputed bill leaves the follow-up queue until it is resolved.

DueMate is a record and agreement tool. It does not hold money, does not
score creditworthiness, and a confirmed promise is an agreement record, not
a payment.

## Core features

- **Ledger & invoices** — per-shop balances, open/overdue views, ledger export.
- **Overdue ageing** — not due / 1–7 / 8–15 / 16–30 / >30 days, with disputed
  and pending amounts kept separate.
- **Retailer one-time links** — signed, single-use, 24-hour links (copy, QR,
  WhatsApp share). The retailer's phone number alone never opens their bills.
- **Promise Lock & promise board** — capacity-checked commitments with
  kept/broken/expired tracking and verifiable commitment receipts.
- **Disputes** — retailer-raised, collection paused until resolved.
- **Settlement desk** — owner-confirmed cash, single and split allocation,
  bKash reconciliation view (sandbox only, see Limitations).
- **Credit notes** — returns, damage, expiry, schemes, discounts; approval
  workflow, no self-approval, never counted as money received.
- **Import** — daily Excel/CSV import with English/Bangla column mapping,
  per-row outcomes and batch records; handwritten khata photo OCR with an
  uncertain-row review gate.
- **Roles** — owner, accountant, staff, and sales representatives (SRs) who
  see only their route shops in a phone workspace at `/sr`.
- **AI-assisted browser negotiation** — staff-led, in-browser Bangla
  negotiation (speech-to-text, reply drafting, text-to-speech). Automated
  outbound phone calls are **not** offered.
- **Self-service registration** — 30-day trial workspace (20 shops,
  100 invoices, enforced server-side). AI negotiation and payment links
  unlock only after platform-admin approval with a recorded verification.
- **Platform console** — workspace approval/suspension, staff accounts,
  audited platform-admin grants.

## How it works

1. **Owner/staff** add shops and invoices (manually or by import).
2. **Staff** send the retailer a one-time link for their shop.
3. **Retailer** opens the link, checks the bill, and confirms, disputes, or
   proposes a repayment within their weekly capacity.
4. **Owner** verifies every payment — cash recorded by staff counts only
   after owner confirmation; allocations are audited and reversible.
5. **Everyone** sees the same balance: outstanding, promised, disputed and
   collected amounts are separate, and receipts can be verified by code.

## Tech stack

- **App:** Next.js 15 (App Router) + React 19, TypeScript, Tailwind CSS —
  a modular monolith; financial rules live in `lib/`, routes in `app/`.
- **Database:** PostgreSQL 16 (Neon in the live demo), accessed with `pg`;
  schema changes are versioned migrations in `migrations/`.
- **AI:** Groq Whisper (Bangla speech-to-text) + gpt-oss-120b (reply
  drafting), gTTS fallback; Tesseract for khata OCR.
- **Hosting:** Docker image; Render Blueprint (`render.yaml`) + external
  Neon PostgreSQL. Health endpoint: `/api/health/ready`.

## Run locally

Prerequisites: **Node.js 22+** and **PostgreSQL 16**.

```bash
npm ci
cp .env.example .env        # fill in the values below
node --env-file-if-exists=.env scripts/bootstrap.mjs   # migrations + first admin
npm run build
npm start                   # http://localhost:3000
```

For development with hot reload, use `npm run dev` instead of build/start.

Required environment variables (see [.env.example](.env.example) and
[docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) for the full list):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `DUEMATE_ADMIN_PASSWORD` | Creates the first `admin` account at bootstrap (change it on first sign-in) |
| `RETAILER_LINK_SECRET` | Signs retailer one-time links |
| `RECEIPT_HMAC_SECRET` | Signs commitment/payment receipts |
| `NEXT_PUBLIC_APP_URL` | Public HTTPS address; takes precedence when generating links |

Optional: `GROQ_API_KEY` (AI negotiation), `BKASH_*` (sandbox payments),
`DUEMATE_PLATFORM_ADMIN_USERNAMES`, call-window and trial-cap settings.
Telephony variables exist but automated calling is off by default and
refused unless explicitly enabled — see Limitations.

Notes:

- `npm ci` downloads the spreadsheet parser (SheetJS CE 0.20.3) from the
  official SheetJS CDN tarball pinned in `package.json` — install hosts
  must be able to reach `cdn.sheetjs.com`. Do not switch to the npm
  registry `xlsx` package; it is frozen at a vulnerable version.
- Bootstrap creates an empty workspace — no sample shops. Demo data is
  opt-in (`DUEMATE_SEED_DEMO_STAFF`, `DUEMATE_DEMO_DATASET`) and refused
  outside a disposable demo database.
- A `docker-compose.yml` is included for a local app + database stack.

## Deployment

The live demo deploys from `render.yaml` (Render Blueprint, free web
service) with an external Neon PostgreSQL database supplied through
Render environment variables. Set `NEXT_PUBLIC_APP_URL` to the public
HTTPS address — retailer links are generated from it. Migrations run at
boot; `/api/health/ready` reports database and migration state.

Full guides: [DEPLOY.md](DEPLOY.md) ·
[Production deployment](docs/PRODUCTION-DEPLOYMENT.md) ·
[Install](docs/INSTALL.md) ·
[Migration and recovery](docs/MIGRATION-AND-RECOVERY.md) — read the
rollback section before operating: rollback means restoring a backup,
never running migration `down()` against production data, and never
deploying below v0.22.5.

## Testing

```bash
npm test        # node --test against a loopback PostgreSQL (duemate_test)
```

970 tests (969 passing, 1 skipped where Tesseract is absent), plus a
hosted browser journey for cash allocation. GitHub Actions runs install,
tests, typecheck and production build on every push and pull request to
`main`.

## Project structure

```
app/          Next.js routes and UI (dashboard, retailer, admin, sr, api)
lib/          Domain logic: ledger, promises, allocation, auth, AI, import
migrations/   Versioned PostgreSQL migrations (0001–0020)
scripts/      Bootstrap, seed, drills, reviews, evaluation harnesses
tests/        Node test suite (unit + database-backed)
docs/         Install, environment, deployment, security, role guides
CONGRESS/     Competition submission packet and dated release records
```

Role guides: [Distributor onboarding](docs/guides/DISTRIBUTOR-ONBOARDING.md) ·
[Accountant](docs/guides/ACCOUNTANT.md) · [SR](docs/guides/SR.md) ·
[Retailer (বাংলা)](docs/guides/RETAILER.md) ·
[Payment verification](docs/guides/PAYMENT-VERIFICATION.md) ·
[Credit notes](docs/guides/CREDIT-NOTES.md) ·
[CSV import](docs/guides/CSV-IMPORT.md) ·
[Trial](docs/guides/TRIAL.md) ·
[Security and privacy](docs/guides/SECURITY-AND-PRIVACY.md)

## Limitations

Honest current state, kept current in
[known limitations](CONGRESS/production-readiness/KNOWN-LIMITATIONS.md):

- **No real-customer pilot yet** and no external security assessment.
  Validation so far is desk research and automated testing.
- **Hosting is demo-grade**: free-tier sleep/wake delays; not dependable
  customer-facing production hosting.
- **bKash is sandbox-only** — live merchant settlement has not been
  demonstrated. Cash recording with owner confirmation is the settlement
  flow.
- **No automated outbound calls, no SMS/OTP.** A signup mobile number is
  unverified until the team confirms it before approval.
- Bangla copy has not yet had a full native-speaker review; AI accuracy
  figures are not claimed.

## Status

v0.22.5, live since 13 December 2026. Release history:
[CHANGELOG.md](CHANGELOG.md). Competition packet and evidence:
[CONGRESS/](CONGRESS/one-page-summary.md). Private project — no license
granted; all rights reserved.
