# Deployment

One Node 22 process and one PostgreSQL 16 database. Sessions live in the database, so the app process is stateless. Configuration: [CONFIGURATION.md](CONFIGURATION.md). Operations runbook (incidents, ledger audit, platform admin): [../DEPLOY.md](../DEPLOY.md).

## Local setup

```bash
npm ci                                  # needs access to cdn.sheetjs.com (see below)
cp .env.example .env                    # fill in DATABASE_URL and the two secrets
docker compose up -d                    # optional: a local PostgreSQL 16
npm run migrate                         # applies migrations 0001–0036
DUEMATE_ADMIN_PASSWORD=… npm run seed   # first owner: user "admin", must change the password
npm run doctor                          # checks the setup; fix anything it marks
npm run build && npm start              # http://localhost:3000
```

**Sample data, for practice only.** Use a database whose name ends in `_demo`. Set `DUEMATE_DEMO_DATASET=true` (and `DUEMATE_SEED_DEMO_STAFF=true` for sample logins), then run `npm run seed`. To load larger synthetic personas, run `node --experimental-strip-types scripts/seed-personas.ts`. Every screen then shows the "Sample data" banner.

## Production

1. Create a PostgreSQL 16 database with TLS, and a host that runs Node 22. The `render.yaml` Render Blueprint and the `Dockerfile` both work.
2. Set the required variables ([CONFIGURATION.md](CONFIGURATION.md)) in the host's secret settings. Keep the sample-data flags unset.
3. Deploy. Migrations run at start (or run `npm run migrate`). The server refuses to start on an unsafe configuration and names the variable.
4. Check `/api/health/ready`. It should return 200 with `"pendingMigrations": 0` and the version. `/api/health` is the liveness check. Run `npm run doctor` on the host.
5. Sign in as `admin`, change the password, and follow the four setup steps on Today.

**SheetJS.** `package.json` pins the spreadsheet parser to the official SheetJS CDN tarball (0.20.3, integrity-pinned) because the npm-registry `xlsx` is frozen at a vulnerable version. The install host must reach `cdn.sheetjs.com`. (The sandbox used to build v0.24.0 and v0.25.0 could not reach it. Its local runs used registry `xlsx@0.18.5` as a stand-in without changing the committed manifests, so the one test that pins 0.20.3 fails there. CI installs 0.20.3.)

## Upgrading to v0.25.6

Deploy v0.25.6; no new migration. Third live-E2E defect fixes D1–D10 (Practice stop/thamun, retailer error wording, stale retailer/Money UI, bKash reconciliation counts, queue order, assigned count, dispute remaining, routes credit validation, invalid retailer link 404).

## Upgrading to v0.25.4

Deploy v0.25.4; migration `0036_sample_workspace_names` applies at start (additive: renames only the exact seeded sample distributors to business-facing sample names). bKash settlement verification retries not-yet-visible provider answers instead of failing a completed payment, and the owner can re-check a stuck attempt from Settlement. Never below v0.25.4 once 0036 data exists.

## Upgrading to v0.25.2

Deploy v0.25.2; migration `0035_bkash_checkout_reuse` applies at start (additive: `payment_attempts.bkash_url`, so a Pay retry returns the same open checkout). Never below v0.25.2 once 0035 data exists.

## Upgrading to v0.25.0

1. Back up the database (`pg_dump --format=custom`) and keep the copy off the host.
2. Deploy. Migration `0033_follow_up_initiator_shop_changes` applies at start. It is additive: existing follow-up records are marked as started by staff, and two empty change-log tables are created.
3. Check `/api/health/ready`: version 0.25.0, `pendingMigrations: 0`.
4. Tell staff:
   - The navigation has six destinations.
   - The Call Queue is now **Follow-up → Who to contact**. Each bill opens its own follow-up page.
   - The AI conversation moved to **Practice**.
   - Old links redirect: `/dashboard/ledger`, `/dashboard/onboarding`, and `/admin` (for owners).

## Rollback

Never run a migration's `down()` against real data. Newer ones refuse to run ([DATABASE.md](DATABASE.md)). To go back below v0.25.0, restore the pre-upgrade backup into a new database. Then reconcile anything recorded after the backup from the append-only tables.

## Backup and restore

Take a daily `pg_dump --format=custom`. Test a restore every month with `npm run drill:backup`. It runs on disposable local databases only, and after the restore it checks balances, roles, audit counts, triggers and tenant isolation.

## Deployment status

As of 19 December 2026, the public deployment at `https://duemate-5gbr.onrender.com` reported version **0.24.0** on `/api/health/ready`. v0.25.0 has **not** been deployed. No production or staging deployment, data migration or live integration was performed for this release.
