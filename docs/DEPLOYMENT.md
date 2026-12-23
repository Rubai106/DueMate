# Deployment

One Node 22 process and one PostgreSQL 16 database. Sessions and money live in the database. Three small things live inside the process: the receipt-check limit, bKash recheck timers and the AI call station's status ([what this means for running two copies](SCALING.md#what-breaks-and-what-to-change)). Configuration: [CONFIGURATION.md](CONFIGURATION.md). Operations runbook (incidents, ledger audit, platform admin): [../DEPLOY.md](../DEPLOY.md).

## Local setup

```bash
npm ci                                  # needs access to cdn.sheetjs.com (see below)
cp .env.example .env                    # fill in DATABASE_URL and the two secrets
docker compose up -d                    # optional: a local PostgreSQL 16
npm run bootstrap                       # applies migrations 0001–0044 and creates the first account
                                        # ("admin", from DUEMATE_ADMIN_PASSWORD; it must change the password)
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
6. Set `DUEMATE_SUPPORT_CONTACT` to the phone number or email your customers should use. The home page and Help show it.

**Handing it to a distributor.** They press **Create your workspace** on the home page. You call the number back, then approve them in the Platform console (`/admin`). `node scripts/new-business-check.mjs` walks this whole path on a disposable local database.

**Forgotten passwords.** The owner resets their team in Settings → Team. You reset an owner from the Workspaces list after calling them back. If you forget your own, run `node scripts/admin-reset-link.mjs` on the server.

## Upgrading from v0.28.0 to the next release

Take a backup, then deploy. Migration `0044_password_reset_links` runs on boot and adds one table. No setting has to change; `DUEMATE_SUPPORT_CONTACT` is optional.

**SheetJS.** `package.json` pins the spreadsheet parser to the official SheetJS CDN tarball (0.20.3, integrity-pinned) because the npm-registry `xlsx` is frozen at a vulnerable version. The install host must reach `cdn.sheetjs.com`. (The sandbox used to build v0.24.0 and v0.25.0 could not reach it. Its local runs used registry `xlsx@0.18.5` as a stand-in without changing the committed manifests, so the one test that pins 0.20.3 fails there. CI installs 0.20.3.)

## Upgrading to v0.28.0

1. Take a backup first (`npm run drill:backup` shows the restore works).
2. Deploy v0.28.0. Migrations `0041_promise_money_links` and `0042_consent_evidence_and_visit_keys` run on boot. Both only add columns and widen limits. No environment change is needed.
3. Check `/api/health/ready`: version 0.28.0, `pendingMigrations: 0`.
4. Retailers who opted out and were later switched on by staff become "do not contact" again. If such a retailer did agree since, the owner records it on the retailer page with what they said.
5. Optional: `npm run audit:ledger` lists old records worth a look. It changes nothing.

Unless `DUEMATE_SEED_DEMO_STAFF=true`, startup switches off the old sample logins `demo-staff-d1` and `demo-staff-d2`, whose passwords were published.

## Upgrading to v0.26.0

1. Back up the database (`pg_dump --format=custom`).
2. Deploy v0.26.0. Migrations `0038_contact_window_and_ai_errors` and `0039_phone_change_is_not_opt_out` run on boot. Both are additive. 0039 relabels permission rows that the phone-change trigger had turned off, so those retailers read as "no permission for the new number" instead of "asked not to be contacted"; each relabel is recorded in `consent_events`. A real retailer withdrawal is preserved, never relabelled — an opted-out retailer stays opted out when staff correct the number.
3. Check `/api/health/ready`: version 0.26.0, `pendingMigrations: 0`.
4. **Contact hours now apply to bill links too.** The window is the workspace's own setting (Settings → Contact rules), else `CALL_HOURS_START`/`CALL_HOURS_END` on the server, else 09:00–20:00 Bangladesh time. Check the value in Settings after the upgrade.
5. If Settings shows **AI assistance: Authentication failed**, add a fresh `GROQ_API_KEY` in Render → your service → Environment, redeploy or restart, then press **Retry test**.

## Upgrading to v0.25.8

Deploy v0.25.8; migration 0037 runs on boot. Major/minor live-E2E fixes.

## Upgrading to v0.25.3 / v0.25.4

Deploy v0.25.4 (migration `0036_sample_workspace_names` arrived with v0.25.3 and applies at start (additive: renames only the exact seeded sample distributors to business-facing sample names). bKash settlement verification retries not-yet-visible provider answers instead of failing a completed payment, and the owner can re-check a stuck attempt from Settlement. Never below v0.25.4 once 0036 data exists.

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

The app is live at `https://duemate-5gbr.onrender.com` (free-tier hosting; all data synthetic). `/api/health/ready` gives the running version.
