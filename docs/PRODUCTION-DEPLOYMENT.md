# Production deployment

Current release: v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed / 0 failed / 1 skipped, hosted cash-allocation browser journey passed). It includes server-side import-confirmation protection (v0.22.2), split cash allocation (v0.22.3, migration `0020_cash_split_allocations`), the legacy-allocation double-count fix (v0.22.4) and the retailer-link reverse-proxy fix (v0.22.5, PR #18; see CHANGELOG). **Deploy v0.22.5 or later, never earlier.** Live since 13 December 2026 at https://duemate-5gbr.onrender.com — free Render web service (Singapore) with external Neon PostgreSQL (`duemate-staging`), staging/demo-grade: the free instance sleeps after ~15 minutes idle and takes about a minute to wake, so it is not dependable customer-facing production hosting. Health endpoint verified green (`pendingMigrations: 0`); retailer one-time-link journey verified end to end on the live service. `NEXT_PUBLIC_APP_URL` must be set to the public HTTPS address — it takes precedence over forwarded proxy headers when generating retailer links (PR #18 fixed links using Render's internal `localhost:10000` host and the post-confirmation redirect to that host; links now use the public URL and a relative `/retailer` redirect). No real-customer pilot and no external security assessment yet; bKash is sandbox-only and automated calling is unavailable. This guide remains the path to a dependable production deployment beyond the free demo hosting.

The step-by-step runbook, with backup, rehearsal on a copy, the production window, verification and rollback, is [CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md](../CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md). The readiness assessment is [DEPLOYMENT-READINESS.md](../CONGRESS/production-readiness/DEPLOYMENT-READINESS.md).

What the platform needs:

- **One Node 22 web process.** Start it with `npm start` after `npm run build`. It listens on `$PORT`. The process is stateless; sessions live in PostgreSQL.
- **PostgreSQL 16** with TLS. The app role needs DDL rights for migrations, which run at boot or with `npm run migrate`.
- **Environment** per [ENVIRONMENT.md](ENVIRONMENT.md). The server refuses to boot on a configuration error.
- **Health checks:** `/api/health/ready` for readiness (database plus migrations; 503 when not ready) and `/api/health` for liveness and provider reachability.
- **Reverse proxy:** set `DUEMATE_TRUSTED_PROXY_HOPS` to the number of proxies in front of the app.
- **Backups:** daily `pg_dump --format=custom`, kept off the host. Test a restore monthly (see [MIGRATION-AND-RECOVERY.md](MIGRATION-AND-RECOVERY.md)).

`render.yaml` describes the live Render deployment: free web service (Singapore) plus external Neon PostgreSQL 16 set via dashboard `DATABASE_URL` — no Render-managed database. Live at https://duemate-5gbr.onrender.com since 13 Dec 2026 (demo-grade; sleeps when idle).
