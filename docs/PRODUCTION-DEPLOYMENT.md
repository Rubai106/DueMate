# Production deployment

Current release: v0.22.4 on `main` (`bb2923e`, PR #14, GitHub CI run #129: 966 tests passed, 0 failed, 0 skipped, hosted cash-allocation browser journey passed). It includes server-side import-confirmation protection (v0.22.2), split cash allocation (v0.22.3, migration `0020_cash_split_allocations`) and the legacy-allocation double-count fix (v0.22.4, see CHANGELOG). **Deploy v0.22.4 or later, never v0.22.3 or earlier.** **Staging and production deployment have not yet been completed.**

The step-by-step runbook, with backup, rehearsal on a copy, the production window, verification and rollback, is [CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md](../CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md). The readiness assessment is [DEPLOYMENT-READINESS.md](../CONGRESS/production-readiness/DEPLOYMENT-READINESS.md).

What the platform needs:

- **One Node 22 web process.** Start it with `npm start` after `npm run build`. It listens on `$PORT`. The process is stateless; sessions live in PostgreSQL.
- **PostgreSQL 16** with TLS. The app role needs DDL rights for migrations, which run at boot or with `npm run migrate`.
- **Environment** per [ENVIRONMENT.md](ENVIRONMENT.md). The server refuses to boot on a configuration error.
- **Health checks:** `/api/health/ready` for readiness (database plus migrations; 503 when not ready) and `/api/health` for liveness and provider reachability.
- **Reverse proxy:** set `DUEMATE_TRUSTED_PROXY_HOPS` to the number of proxies in front of the app.
- **Backups:** daily `pg_dump --format=custom`, kept off the host. Test a restore monthly (see [MIGRATION-AND-RECOVERY.md](MIGRATION-AND-RECOVERY.md)).

`render.yaml` describes a Render deployment (web service plus managed PostgreSQL 16). It has not been deployed in this release.
