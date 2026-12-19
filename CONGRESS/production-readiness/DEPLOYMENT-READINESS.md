# Deployment readiness — v0.22.5

> **Historical packet — v0.22.5, 13 December 2026.** Current release is v0.23.1 on `main` (`c834740`, PR #23), merged and live at https://duemate-5gbr.onrender.com (free, demo-grade hosting; migrations through 0022; suite at v0.23.1: 1014 tests, 1013 passed / 0 failed / 1 skipped). Version, test-count and migration statements below describe v0.22.5 and are kept as dated evidence; for current instructions see `README.md`, `DEPLOY.md`, `docs/archive/PRODUCTION-DEPLOYMENT.md` and `CHANGELOG.md`. Never deploy below v0.22.5, and once migration 0021/0022 data exists never below v0.23.1.

## Decision

**Deployed as a free demo; dependable production hosting remains an owner step.** Live since 13 December 2026 at https://duemate-5gbr.onrender.com — free Render web service (Singapore) with external Neon PostgreSQL (`duemate-staging`), staging/demo-grade: the free instance sleeps after ~15 minutes idle and takes about a minute to wake, so it is not dependable customer-facing production hosting. Health endpoint verified green (`pendingMigrations: 0`); retailer one-time-link journey verified end to end on the live service. `NEXT_PUBLIC_APP_URL` must be set to the public HTTPS address — it takes precedence over forwarded proxy headers when generating retailer links (PR #18 fixed links using Render's internal `localhost:10000` host and the post-confirmation redirect to that host; links now use the public URL and a relative `/retailer` redirect). No real-customer pilot and no external security assessment yet; bKash is sandbox-only and automated calling is unavailable. The current release is v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed / 0 failed / 1 skipped, hosted cash-allocation browser journey passed); it includes server-side import-confirmation bounds (v0.22.2), split cash allocation (v0.22.3, migration 0020), the legacy-allocation double-count fix (v0.22.4) and the retailer-link reverse-proxy fix (v0.22.5, PR #18). Deploy v0.22.5 or later, never earlier. No known Critical or High defect remains open. The one High defect found during the v0.22.0 work (S1, SR data in redirect bodies) is fixed and pinned.

## Prerequisites and status

| Prerequisite | Status |
|---|---|
| Builds offline (`npm ci`, `npm run build`) | ✅ |
| Fresh migration 0001–0020 | ✅ (every test schema) |
| Upgrade from v0.21.3 schema without balance change | ✅ (drill, 100 invoices) |
| All migrations additive; no destructive `down` | ✅ |
| Backup and restore demonstrated with verification | ✅ (drill: balances, row hash, roles, routes, audit counts, triggers, isolation) |
| Environment validated at boot; refuses unsafe production config | ✅ |
| Readiness endpoint (database + migrations) | ✅ `/api/health/ready` |
| Secrets absent from repo | ✅ (scanned; see RELEASE-NOTES) |
| Tests / typecheck / browser | ✅ v0.22.5 GitHub CI run #137: 970 tests, 969 passed / 0 failed / 1 skipped, hosted cash-allocation browser journey passed; live retailer-link journey verified 13 Dec 2026; earlier local verification is recorded in TEST-RESULTS |
| Tested at expected customer scale (95–480 shops, ≤ ~2,800 invoices/month) | ✅ pages < 0.35 s |
| Tested at engineering scale (2,500 shops / 50k invoices) | ✅ pages < 1.9 s (single host) |
| Staging deployment | ❌ **not done** yet |
| Production deployment | ❌ **not done**: needs owner approval |

## Blocking items for the owner

1. **Rotate the credentials shared earlier in chat** (Neon database URL and password, Groq key, bKash sandbox credentials, HMAC secrets) and set the new values only in the host's secret store.
2. ~~Push the branch~~ — **done**: v0.22.5 merged to `main` (`e2ba1b5`) via PR #18; GitHub CI run #137 green (970 tests, 969 passed, 0 failed, 1 skipped); deployed live on free Render + external Neon (demo-grade, sleeps when idle).
3. **Approve and run the staging rehearsal** ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md) §1). Nothing is deployed yet, so the first rehearsal uses the fresh-database path in the runbook, not a restored production backup.
4. **Approve the production window** (runbook §2).

## Approvals required by policy (unchanged by this release)

Live calling (`DUEMATE_ALLOW_REAL_DISPATCH`), live bKash, and any SMS/OTP or paid provider stay off until explicitly approved and separately verified.
