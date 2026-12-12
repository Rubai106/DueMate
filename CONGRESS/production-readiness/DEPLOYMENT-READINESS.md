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
| Secrets absent from repo and ZIP | ✅ (scanned; see RELEASE-NOTES) |
| Tests / typecheck / browser | ✅ (2 environmental preflight failures; see TEST-RESULTS) |
| Tested at expected customer scale (95–480 shops, ≤ ~2,800 invoices/month) | ✅ pages < 0.35 s |
| Tested at engineering scale (2,500 shops / 50k invoices) | ✅ pages < 1.9 s (single host) |
| Staging deployment | ❌ **not done**: no staging credentials provided |
| Production deployment | ❌ **not done**: needs owner approval |

## Blocking items for the owner

1. **Rotate the credentials shared earlier in chat** (Neon database URL and password, Groq key, bKash sandbox credentials, HMAC secrets) and set the new values only in the host's secret store.
2. **Push the branch.** This session had no GitHub access. The branch `claude/duemate-final-production-readiness` and its commits are in the ZIP's source, but not on GitHub. Apply the ZIP to a branch and open a PR.
3. **Approve and run the staging rehearsal** ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md) §1) against a restored copy of production.
4. **Approve the production window** (runbook §2).

## Approvals required by policy (unchanged by this release)

Live calling (`DUEMATE_ALLOW_REAL_DISPATCH`), live bKash, and any SMS/OTP or paid provider stay off until explicitly approved and separately verified.
