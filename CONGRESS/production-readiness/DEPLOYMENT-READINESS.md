# Deployment readiness — v0.22.4

## Decision

**The code is ready for a staging rehearsal and, after it, a production deployment run by the owner. It has not been deployed.** The current release is v0.22.4 on `main` (`bb2923e`, PR #14, GitHub CI run #129: 966 tests passed, 0 failed, 0 skipped, hosted cash-allocation browser journey passed); it includes server-side import-confirmation bounds (v0.22.2), split cash allocation (v0.22.3, migration 0020) and the legacy-allocation double-count fix (v0.22.4). Deploy v0.22.4 or later, never earlier. No known Critical or High defect remains open. The one High defect found during the v0.22.0 work (S1, SR data in redirect bodies) is fixed and pinned. Production deployment is blocked only by steps that need the owner's credentials or approval, listed below.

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
| Tests / typecheck / browser | ✅ v0.22.4 GitHub CI run #129: 966 passed / 0 failed / 0 skipped, hosted cash-allocation browser journey passed; earlier local verification is recorded in TEST-RESULTS |
| Tested at expected customer scale (95–480 shops, ≤ ~2,800 invoices/month) | ✅ pages < 0.35 s |
| Tested at engineering scale (2,500 shops / 50k invoices) | ✅ pages < 1.9 s (single host) |
| Staging deployment | ❌ **not done** yet |
| Production deployment | ❌ **not done**: needs owner approval |

## Blocking items for the owner

1. **Rotate the credentials shared earlier in chat** (Neon database URL and password, Groq key, bKash sandbox credentials, HMAC secrets) and set the new values only in the host's secret store.
2. ~~Push the branch~~ — **done**: v0.22.4 merged to `main` (`bb2923e`) via PR #14; GitHub CI run #129 green (966 passed, 0 failed, 0 skipped).
3. **Approve and run the staging rehearsal** ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md) §1). Nothing is deployed yet, so the first rehearsal uses the fresh-database path in the runbook, not a restored production backup.
4. **Approve the production window** (runbook §2).

## Approvals required by policy (unchanged by this release)

Live calling (`DUEMATE_ALLOW_REAL_DISPATCH`), live bKash, and any SMS/OTP or paid provider stay off until explicitly approved and separately verified.
