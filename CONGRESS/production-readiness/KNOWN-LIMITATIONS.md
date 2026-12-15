# Known limitations — v0.23.15

## Not available in this release (do not promise)
- **Automated phone calls**: the telephony code is frozen and off. Follow-up runs through the retailer link, staff-led browser negotiation and SR visits.
- **SMS / OTP**: none. Signup numbers are unverified until the DueMate team verifies the owner.
- **Live bKash**: sandbox only. Live merchant settlement has not been demonstrated.
- **AI**: a deterministic interpreter decides every action, and the model only phrases clarifying questions. The safety set is synthetic and AI-written; there is no measured accuracy on real retailer conversations.

## Product gaps
- **Snapshot history starts when snapshots start.** Immutable daily receivables snapshots exist since v0.23.0, with trend/ageing movement; days before the first snapshot (or with no capture) are shown as gaps, never reconstructed or back-filled.
- **Credit limits are advisory.** They are shown in ageing and route views and never block an invoice.
- **Credit notes apply to one invoice.** A shop-level note spread across invoices is not supported; prepare one note per invoice.
- **Opening balances** are entered as invoices. There is no separate opening-balance object.
- **Reports**: ledger CSV export, ageing/snapshot views, period close-out and a complete workspace export (every tenant financial/audit table, secrets excluded) with a SHA-256 manifest and data dictionary. No PDF statements and no scheduled reports.
- **Field visits** have no photo attachment; the supporting reference is a text field.
- **The SR workspace** needs a connection. It has no offline mode, though retries are safe.

## Scale (measured locally, single host)
At 2,500 shops / 50,000 invoices, every page renders in under 1.9 s. Two pages are still heavy:
- `/dashboard/disputes`: about 1.8 s and 9.5 MB, because it renders every shop's calling-policy row.
- `/dashboard/queue`: about 1.2 s and 1.2 MB.
Pickers on Settlement, Promises and Disputes hold the 500 most overdue open invoices, with a search for the rest. Not tested beyond 50k invoices per workspace, or with more than one app process.

## Deployment and evidence
- **Deployed only as a free demo.** Live at https://duemate-5gbr.onrender.com on a free Render web service (Singapore) with external Neon PostgreSQL; the instance sleeps after ~15 minutes idle (~1 minute wake), so this is staging/demo-grade, not dependable customer-facing production hosting. Health endpoint and the retailer one-time-link journey were verified live on 13 December 2026 (v0.22.5); the live demo serves the last deployed release, which may lag the current release v0.23.15 until it is deployed and verified. Local results are from a local container (Node 22, PostgreSQL 16, Chrome).
- **No real customers, distributor interviews, willingness-to-pay study or pilots** are behind these results. Personas A/B/C are synthetic data shaped by the brief. The [evidence-closure pack](../evidence-closure/README.md) contains protocols only; no human-evidence gate is marked complete.
- **No external application-security assessment.** The dependency review and automated tests are not an independent penetration test. See the [external security assessment plan](../evidence-closure/EXTERNAL-SECURITY-ASSESSMENT.md).
- **Current release v0.23.15** (final polish on v0.23.11 UI/UX alignment audit / v0.23.10 simplification pass; suite 1,135 tests, 1,135 passed / 0 failed / 0 skipped locally (CI skips 2 where Tesseract/network fixtures are absent); migrations through `0028_scalability_indexes`); the demo serves the last deployed release. Split cash allocation is migration `0020_cash_split_allocations` (v0.22.3, PR #13); v0.22.4 fixes the legacy-allocation double-count hole; v0.22.5 (PR #18) fixes retailer links behind Render's reverse proxy; v0.23.0 adds snapshots/policy engine/plans/close-out/export (migration 0021), v0.23.1 the evidence timeline and partner API + signed webhooks (migration 0022, PR #23), v0.23.2 the audit fix pass (migration 0023), v0.23.10 the simplification pass, v0.23.11 the UI/UX alignment audit, v0.23.12 final polish, v0.23.14 load-test evidence fix (no new migration) — deploy v0.23.15 once verified, never below v0.22.5, and once 0021–0023 data exists never below v0.23.2. Dependable production hosting, a real-customer pilot and an external security assessment remain open.
- **Historical restricted-local note:** two preflight tests failed in the v0.22.0 restricted local environment (928 passed / 2 environment-dependent failures) because `api.groq.com` and `translate.google.com` were blocked there. The v0.22.1 base passed GitHub Actions run #109 (941 passed, 0 failed, 0 skipped).
- **Load evidence is local and small.** `scripts/load-20-users.mjs` (v0.23.14) provisioned 20 distinct users in a disposable demo database, verified 20/20 logins and authenticated data, then ran 480 reads + 20 writes mixed concurrent against the local production build: 0 errors, read p50 720 ms / p95 1,249 ms, write p95 891 ms (shared-CPU sandbox). The earlier v0.23.12 profile is withdrawn — it used a non-existent `owner-demo` account and counted only 5xx as errors, so it never proved 20 authenticated users. No load test has run against the live free instance; large tenants still load whole tables on some pages (see above), and a paid instance is the upgrade path.
- **No external security test.**
