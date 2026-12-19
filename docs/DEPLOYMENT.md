# Deployment

Install and environment: [INSTALL.md](INSTALL.md), [ENVIRONMENT.md](ENVIRONMENT.md). Detailed runbook from the production-readiness release: [PRODUCTION-DEPLOYMENT.md](PRODUCTION-DEPLOYMENT.md), [MIGRATION-AND-RECOVERY.md](MIGRATION-AND-RECOVERY.md), `CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md`.

## What runs

- One Node 22 process: `npm ci && npm run build && npm start` (or the `Dockerfile` / `render.yaml` Render Blueprint). Stateless; sessions are in PostgreSQL.
- PostgreSQL 16 with TLS. Migrations run at start or with `npm run migrate`.
- Health: `/api/health/ready` (database + no pending migrations; 503 otherwise) for readiness, `/api/health` for liveness.
- The server refuses to start in production on an unsafe configuration (missing or short secrets, demo flags on a non-`_demo` database, half-configured bKash, non-https public URL) and names the variable, never its value.

## Install note — SheetJS

`package.json` pins the spreadsheet parser to the official SheetJS CDN tarball (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, integrity-pinned), because the npm-registry `xlsx` package is frozen at a vulnerable version. **The install host must reach `cdn.sheetjs.com`.** The build sandbox used for v0.24.0 could not, so its local runs substituted registry `xlsx@0.18.5` without changing the committed manifests (one test that pins 0.20.3 fails there for that reason); CI and real deployments install 0.20.3.

## Upgrading to v0.24.0

1. Back up the database (`pg_dump --format=custom`) and keep it off the host.
2. Deploy; migration `0032_commitments_disputes_contact` applies at start. It is additive: existing disputes get references (`DSP-000123`) and an "opened" event; existing promises and follow-up reports are untouched (pre-v0.24 follow-up rows have no channel, so the identity rule does not apply to them retroactively).
3. Check `/api/health/ready` → 200, `pendingMigrations: 0`.
4. Tell staff: dashboard "Lock this promise" is now **Record proposal for the retailer to confirm**; retailers confirm on their link or in person.

## Rollback

Never run a migration `down()` against real data ([DATABASE.md](DATABASE.md)). Rolling the application back below v0.24.0 after proposals, distributor commitments or new dispute data exist would hide that data and re-enable staff-locked commitments; restore the pre-upgrade backup into a new database instead, and reconcile records created after it from the append-only tables.

## Backup and restore

Daily `pg_dump --format=custom`; monthly restore test with `npm run drill:backup` (disposable local databases only; checks balances, roles, audit counts, triggers and tenant isolation after restore).

## Not deployed by this work

No production or staging deployment, data migration or live integration was performed for v0.24.0. The public demo (Render free tier + Neon) serves whatever was last deployed by the owner.
