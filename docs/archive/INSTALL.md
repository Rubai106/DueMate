# Installing DueMate (v0.24.0)

## Requirements

- Node.js 22 (tested on 22.23.5) and npm.
- PostgreSQL 16 (tested on 16.x). Any managed PostgreSQL 16 works; the app needs one database and a role that owns it.
- Optional, for the khata photo import: Tesseract with the `ben` and `eng` language data.
- No paid service is required. Groq (AI phrasing and voice), Twilio (frozen telephony) and bKash (sandbox) are optional and off unless their variables are set.

## Steps

```bash
npm ci
cp .env.example .env            # then fill in the values — see docs/ENVIRONMENT.md
openssl rand -hex 32            # run twice: RETAILER_LINK_SECRET and RECEIPT_HMAC_SECRET
node --env-file-if-exists=.env scripts/bootstrap.mjs   # applies migrations, creates the first admin
npm run build
npm start                       # or: npx next start -p <port>
```

Then:

- `GET /api/health/ready` must answer `200 {"status":"ready"}` (database reachable, no migration pending).
- Sign in at `/login` as `admin` with `DUEMATE_ADMIN_PASSWORD`. You are asked to change the password first.
- A distributor can also self-register at `/register` (trial workspace). See [guides/DISTRIBUTOR-ONBOARDING.md](guides/DISTRIBUTOR-ONBOARDING.md).

At boot the server checks the environment. In production (`next start`) it **refuses to start** on a configuration error and names the variable (never the value). Warnings are logged and do not stop the server.

## Local demo database (optional)

A rehearsal database must be named `*_demo`. Only for that database set `DUEMATE_DEMO_DATASET=true` and `DUEMATE_SEED_DEMO_STAFF=true`, then run `npm run seed`. Synthetic persona data for testing at scale:

```bash
DATABASE_URL=postgres://…/duemate_x_demo node --experimental-strip-types scripts/seed-personas.ts [--scale 2500 --invoices 50000]
```

Everything it creates is generated and labelled "Synthetic". It refuses any database whose name does not end in `_demo`.

## Tests

Tests need a dedicated local database named `duemate_test`, and a role that can create schemas in it:

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/duemate_test npm test
npx tsc --noEmit
npm run build
```

Current release: v0.24.0 (product overhaul on v0.23.17 — retailer-confirmed commitment lifecycle, Call Companion, dispute cases, two-way commitments, retailer profile; suite results in [docs/TESTING.md](TESTING.md); migrations through `0032_commitments_disputes_contact`); the demo at https://duemate-5gbr.onrender.com serves the last deployed release, which may lag v0.24.0 until deployed and verified. Install v0.24.0; never install below v0.22.5 (v0.22.4 and earlier mint retailer links with the internal proxy host behind a reverse proxy; v0.22.3 and earlier reopen the legacy-allocation double-count hole), once migration 0021–0023 data exists never below v0.23.2, and once migration 0032 data exists never below v0.24.0. History: v0.22.1 security/deployment gate (PR #10, CI run #109, 941 tests); v0.22.2 server-side import-confirmation protection; v0.22.3 split cash allocation (migration `0020_cash_split_allocations`, PR #13, CI run #123, 962 tests); v0.22.4 fixes the legacy-allocation double-count hole; v0.22.5 retailer-link proxy fix (PR #18); v0.23.0 snapshots/policy engine/plans/close-out/export (migration 0021); v0.23.1 evidence timeline, partner API + signed webhooks, funnel events (migration 0022, PR #23); v0.23.2 audit fix pass (migration 0023); v0.23.3 hardening-audit pass. A free demo deployment is live at https://duemate-5gbr.onrender.com (free Render + external Neon, sleeps after ~15 minutes idle); dependable production hosting is not yet in place. Two preflight tests contact `api.groq.com` and `translate.google.com`; in a network-restricted environment they can fail environmentally, and that is reported, not hidden.
