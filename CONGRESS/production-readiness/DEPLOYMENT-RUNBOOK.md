# DueMate v0.22.5 — deployment runbook

> **Historical packet — v0.22.5, 13 December 2026.** Current release is v0.23.1 on `main` (`c834740`, PR #23), merged and live at https://duemate-5gbr.onrender.com (free, demo-grade hosting; migrations through 0022; suite at v0.23.1: 1014 tests, 1013 passed / 0 failed / 1 skipped). Version, test-count and migration statements below describe v0.22.5 and are kept as dated evidence; for current instructions see `README.md`, `DEPLOY.md`, `docs/archive/PRODUCTION-DEPLOYMENT.md` and `CHANGELOG.md`. Never deploy below v0.22.5, and once migration 0021/0022 data exists never below v0.23.1.

**Deploy v0.22.5 or later — never earlier.** v0.22.5 fixes retailer links behind a reverse proxy (PR #18: public host via `NEXT_PUBLIC_APP_URL`/forwarded headers, relative `/retailer` redirect); v0.22.4 closed a financial-integrity hole (legacy cash allocation could double-count a split receipt) that v0.22.3 and earlier reopen. Current release: v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed / 0 failed / 1 skipped, hosted cash-allocation browser journey passed). Migrations run through `0020_cash_split_allocations` (0019 `cash_assignments`, 0020 split allocations). Live since 13 December 2026 at https://duemate-5gbr.onrender.com — free Render web service (Singapore) with external Neon PostgreSQL (`duemate-staging`), staging/demo-grade: the free instance sleeps after ~15 minutes idle and takes about a minute to wake, so it is not dependable customer-facing production hosting. Health endpoint verified green (`pendingMigrations: 0`); retailer one-time-link journey verified end to end on the live service. `NEXT_PUBLIC_APP_URL` must be set to the public HTTPS address — it takes precedence over forwarded proxy headers when generating retailer links (PR #18 fixed links using Render's internal `localhost:10000` host and the post-confirmation redirect to that host; links now use the public URL and a relative `/retailer` redirect). No real-customer pilot and no external security assessment yet; bKash is sandbox-only and automated calling is unavailable.

This runbook is for the operator. **Nothing below has been run against production.** No production credentials were available to this work, and none were used. Every step was rehearsed locally on disposable databases (see [TEST-RESULTS.md](TEST-RESULTS.md)). Each step that changes production needs the owner's explicit approval at the moment it runs.

## 0. Before the window

1. **Rotate every secret that has ever been shared in a chat, file or ticket.** That includes the Neon database password, the Groq key, the bKash sandbox credentials, `RETAILER_LINK_SECRET` and `RECEIPT_HMAC_SECRET`. When rotating `RECEIPT_HMAC_SECRET`, move the old value into `RECEIPT_PREVIOUS_KEYS` so issued receipts still verify.
2. Confirm the commit being deployed is `main` `e2ba1b5` or later (v0.22.5, PR #18, GitHub CI run #137: 970 tests, 969 passed, 0 failed, 1 skipped) against [RELEASE-NOTES.md](RELEASE-NOTES.md). Do not deploy v0.22.4 or earlier: those builds mint retailer links with the internal proxy host, and v0.22.3 and earlier also lack the legacy-allocation double-count fix. The free demo deployment is live at https://duemate-5gbr.onrender.com; set `NEXT_PUBLIC_APP_URL` to the public HTTPS address on any deployment (it takes precedence over forwarded headers for link generation).
3. Read [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) and accept it.
4. Prepare the environment per [docs/archive/ENVIRONMENT.md](../../docs/archive/ENVIRONMENT.md). Production must **not** set `DUEMATE_DEMO_DATASET`, `DUEMATE_SEED_DEMO_STAFF` or `DUEMATE_ALLOW_REAL_DISPATCH`.

## 1. Rehearse on a copy (staging)

**First rehearsal (nothing deployed yet):** there is no production backup to restore. Create a fresh staging database, set the environment per [docs/archive/ENVIRONMENT.md](../../docs/archive/ENVIRONMENT.md) (including `DUEMATE_ADMIN_PASSWORD` for the first administrator), start the service the way Render does — `node server/start.mjs`, which migrates, bootstraps the operator account, and only then starts Next.js — and check `/api/health/ready` is 200 with `pendingMigrations: 0`. Starting with bare `npm start` applies migrations (instrumentation) but does **not** bootstrap an administrator. Do not route traffic to the service until readiness is 200: if a boot migration fails, the process logs it and keeps serving, and readiness (503) is the gate that shows it.

**Later rehearsals (production exists):**

```bash
# a. restore the latest production backup into a NEW database (never the live one)
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$STAGING_URL" prod-latest.dump
# b. point a staging app at it and start it — pending migrations (through 0020) apply at boot
DATABASE_URL="$STAGING_URL" npm start
# c. readiness must be 200 with pendingMigrations 0
curl -fsS https://staging…/api/health/ready
```

Then compare, per workspace, invoice count, face value, verified allocations and collectible before and after the upgrade (`scripts/backup-restore-drill.ts` shows the exact queries). The upgrade must not change any of them. Migrations 0015–0020 are additive: 0015–0018 add columns, tables, triggers and indexes (`credited_total` defaults to 0; balance view unchanged for invoices without credit notes — proven locally from the v0.21.3 schema, migrations 0001–0014, with 100 invoices); 0019 adds the append-only `cash_assignments` audit table; 0020 extends it for split allocations (one row per line). Neither 0019 nor 0020 changes existing balances; the 0019→0020 upgrade was proven with a legacy assignment preserved.

## 2. Production window (needs approval)

1. **Backup:** `pg_dump --format=custom --no-owner --no-privileges --file duemate-$(date +%F-%H%M).dump "$PROD_URL"`. Copy it off the host and record its size and SHA-256.
2. **Large tables:** if `payments` has more than ~1M rows, build the new index first, outside the deploy:
   `CREATE INDEX CONCURRENTLY payments_unmatched_by_invoice ON payments(invoice_id) WHERE NOT matched;`
   Migration 0018 then skips it (`IF NOT EXISTS`).
3. **Deploy** the current v0.22.5-or-later build (`main` `e2ba1b5` or later) with the prepared environment. Never deploy v0.22.3 or earlier — see the warning at the top. The server applies pending migrations at start. To apply them as a separate step instead, run `npm run migrate` before starting.
4. **Verify:**
   - `GET /api/health/ready` → `200`, `pendingMigrations: 0`.
   - `GET /api/health` → `status: ok` (provider reachability only).
   - Sign in as the owner. Overview, Ageing and Settlement load. The ledger totals equal the pre-deploy totals (same queries as step 1).
   - Sign in as an SR (if any exist) → lands on `/sr`. `/dashboard` redirects.
5. **Smoke test the new write paths** on a test shop in a test workspace, never on real retailer data. Draft a credit note and withdraw it. Import a one-row CSV into the test workspace.

## 3. Roll back

- **Never roll back below v0.22.5.** v0.22.4 and earlier mint retailer links with the internal proxy host behind Render; v0.22.3 and earlier also reopen the legacy-allocation double-count hole: an old-format allocation request after a split can count the same cash twice. There is no safe application-only rollback to those versions, even if no split allocation has happened yet — the hole is in the code path, not the data.
- **Application only** (within v0.22.5 or later, no data written by newer features): redeploy the previous v0.22.5-or-later build. Never run migration `down()` against production data — 0001 drops core tables CASCADE, 0002 deletes seed distributors, 0003 drops consent columns; 0004–0020 refuse (see docs/archive/MIGRATION-AND-RECOVERY.md). Rollback of data is restore-from-backup only. Added columns and tables are ignored by older code in that range. Caveat for any pre-credit-note code (v0.21.3 and earlier — do not use, per above): it does not know `credited_total` and would compute balances without approved credit notes.
- **Application and data:** stop writes. Restore the pre-deploy dump into a new database. Point a v0.22.5-or-later build at it. Reconcile events recorded after the snapshot by hand, from the append-only audit tables (`adjustment_events`, `payments`, `cash_assignments`, `field_visits`, `import_batches`).
- Migrations have no `down` (every `down()` refuses). Rolling back the schema is a restore, never a destructive migration; restoring a pre-0020 dump also discards split-allocation history recorded after it, so reconcile those receipts by hand before reopening Settlement.

## 4. After deploy

- Take a backup daily and run a restore test monthly with `npm run drill:backup`, which uses only local, disposable databases. Write the evidence to `CONGRESS/production-readiness/evidence/`.
- Watch `/api/health/ready` from an uptime monitor.
- Review `maintenance_runs` (retention) weekly.
