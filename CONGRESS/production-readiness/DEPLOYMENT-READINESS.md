# Deployment readiness — v0.22.0

## Decision

**The code is ready for a staging rehearsal and, after it, a production deployment run by the owner. It has not been deployed.** No known Critical or High defect remains open. The one High defect found during this work (S1, SR data in redirect bodies) is fixed and pinned. Production deployment is blocked only by steps that need the owner's credentials or approval, listed below. No engineering work is outstanding for them.

## Prerequisites and status

| Prerequisite | Status |
|---|---|
| Builds offline (`npm ci`, `npm run build`) | ✅ |
| Fresh migration 0001–0018 | ✅ (every test schema) |
| Upgrade from v0.21.3 schema without balance change | ✅ (drill, 100 invoices) |
| All migrations additive; no destructive `down` | ✅ |
| Backup and restore demonstrated with verification | ✅ (drill: balances, row hash, roles, routes, audit counts, triggers, isolation) |
| Environment validated at boot; refuses unsafe production config | ✅ |
| Readiness endpoint (database + migrations) | ✅ `/api/health/ready` |
| Secrets absent from repo | ✅ (scanned; see RELEASE-NOTES) |
| Tests / typecheck / browser | ✅ GitHub CI run #105: 930 passed / 0 failed / 0 skipped; restricted local: 928 passed / 2 environment-dependent failures; 94 local browser checks, 0 failures (see TEST-RESULTS) |
| Tested at expected customer scale (95–480 shops, ≤ ~2,800 invoices/month) | ✅ pages < 0.35 s |
| Tested at engineering scale (2,500 shops / 50k invoices) | ✅ pages < 1.9 s (single host) |
| Staging deployment | ❌ **not done** yet |
| Production deployment | ❌ **not done**: needs owner approval |

## Blocking items for the owner

1. **Rotate the credentials shared earlier in chat** (Neon database URL and password, Groq key, bKash sandbox credentials, HMAC secrets) and set the new values only in the host's secret store.
2. ~~Push the branch~~ — **done**: v0.22.0 merged to `main` (`1333148ade9bb5efce5bf52f1cf3c54d89332309`) via PR #9; GitHub CI run #105 green (930 passed, 0 failed, 0 skipped).
3. **Approve and run the staging rehearsal** ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md) §1). Nothing is deployed yet, so the first rehearsal uses the fresh-database path in the runbook, not a restored production backup.
4. **Approve the production window** (runbook §2).

## Approvals required by policy (unchanged by this release)

Live calling (`DUEMATE_ALLOW_REAL_DISPATCH`), live bKash, and any SMS/OTP or paid provider stay off until explicitly approved and separately verified.
