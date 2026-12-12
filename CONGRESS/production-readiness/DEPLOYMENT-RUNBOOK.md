# DueMate v0.22.2 — deployment runbook

This runbook is for the operator. **Nothing below has been run against production.** No production credentials were available to this work, and none were used. Every step was rehearsed locally on disposable databases (see [TEST-RESULTS.md](TEST-RESULTS.md)). Each step that changes production needs the owner's explicit approval at the moment it runs.

## 0. Before the window

1. **Rotate every secret that has ever been shared in a chat, file or ticket.** That includes the Neon database password, the Groq key, the bKash sandbox credentials, `RETAILER_LINK_SECRET` and `RECEIPT_HMAC_SECRET`. When rotating `RECEIPT_HMAC_SECRET`, move the old value into `RECEIPT_PREVIOUS_KEYS` so issued receipts still verify.
2. Confirm the base release commit is `main` `ba06be8074c1c8bc841e1806a11c37edb0afb2e7` (v0.22.1, PR #10, GitHub CI run #109: 941 tests passed, 0 failed, 0 skipped), then confirm the v0.22.2 import-protection commit/PR being deployed against [RELEASE-NOTES.md](RELEASE-NOTES.md). Staging and production deployment have not yet been completed.
3. Read [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md) and accept it.
4. Prepare the environment per [docs/ENVIRONMENT.md](../../docs/ENVIRONMENT.md). Production must **not** set `DUEMATE_DEMO_DATASET`, `DUEMATE_SEED_DEMO_STAFF` or `DUEMATE_ALLOW_REAL_DISPATCH`.

## 1. Rehearse on a copy (staging)

**First rehearsal (nothing deployed yet):** there is no production backup to restore. Create a fresh staging database, set the environment per [docs/ENVIRONMENT.md](../../docs/ENVIRONMENT.md) (including `DUEMATE_ADMIN_PASSWORD` for the first administrator), start the service the way Render does — `node server/start.mjs`, which migrates, bootstraps the operator account, and only then starts Next.js — and check `/api/health/ready` is 200 with `pendingMigrations: 0`. Starting with bare `npm start` applies migrations (instrumentation) but does **not** bootstrap an administrator. Do not route traffic to the service until readiness is 200: if a boot migration fails, the process logs it and keeps serving, and readiness (503) is the gate that shows it.

**Later rehearsals (production exists):**

```bash
# a. restore the latest production backup into a NEW database (never the live one)
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$STAGING_URL" prod-latest.dump
# b. point a staging app at it and start it — migrations 0015–0018 apply at boot
DATABASE_URL="$STAGING_URL" npm start
# c. readiness must be 200 with pendingMigrations 0
curl -fsS https://staging…/api/health/ready
```

Then compare, per workspace, invoice count, face value, verified allocations and collectible before and after the upgrade (`scripts/backup-restore-drill.ts` shows the exact queries). The upgrade must not change any of them. Migrations 0015–0018 only add columns, tables, triggers and indexes: `credited_total` defaults to 0 and the balance view is unchanged for invoices without credit notes. This was proven locally from the v0.21.3 schema (migrations 0001–0014) with 100 invoices.

## 2. Production window (needs approval)

1. **Backup:** `pg_dump --format=custom --no-owner --no-privileges --file duemate-$(date +%F-%H%M).dump "$PROD_URL"`. Copy it off the host and record its size and SHA-256.
2. **Large tables:** if `payments` has more than ~1M rows, build the new index first, outside the deploy:
   `CREATE INDEX CONCURRENTLY payments_unmatched_by_invoice ON payments(invoice_id) WHERE NOT matched;`
   Migration 0018 then skips it (`IF NOT EXISTS`).
3. **Deploy** the current v0.22.2 build (base v0.22.1 `ba06be8` plus the import-protection follow-up) with the prepared environment. The server applies pending migrations at start. To apply them as a separate step instead, run `npm run migrate` before starting.
4. **Verify:**
   - `GET /api/health/ready` → `200`, `pendingMigrations: 0`.
   - `GET /api/health` → `status: ok` (provider reachability only).
   - Sign in as the owner. Overview, Ageing and Settlement load. The ledger totals equal the pre-deploy totals (same queries as step 1).
   - Sign in as an SR (if any exist) → lands on `/sr`. `/dashboard` redirects.
5. **Smoke test the new write paths** on a test shop in a test workspace, never on real retailer data. Draft a credit note and withdraw it. Import a one-row CSV into the test workspace.

## 3. Roll back

- **Application only** (no data written by new features): redeploy v0.21.3. The added columns and tables are ignored by the old code. One caveat: v0.21.3 does not know `credited_total`, so it would compute balances without approved credit notes. If any credit note was approved after the upgrade, do not roll back the application alone.
- **Application and data:** stop writes. Restore the pre-deploy dump into a new database. Point v0.21.3 at it. Reconcile events recorded after the snapshot by hand, from the append-only audit tables (`adjustment_events`, `payments`, `field_visits`, `import_batches`).
- Migrations have no `down`. Rolling back is a restore, never a destructive migration.

## 4. After deploy

- Take a backup daily and run a restore test monthly with `npm run drill:backup`, which uses only local, disposable databases. Write the evidence to `CONGRESS/production-readiness/evidence/`.
- Watch `/api/health/ready` from an uptime monitor.
- Review `maintenance_runs` (retention) weekly.
