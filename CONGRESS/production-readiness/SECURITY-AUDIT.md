# Security audit — v0.22.5

> **Historical packet — v0.22.5, 13 December 2026.** Current release is v0.23.1 on `main` (`c834740`, PR #23), merged and live at https://duemate-5gbr.onrender.com (free, demo-grade hosting; migrations through 0022; suite at v0.23.1: 1014 tests, 1013 passed / 0 failed / 1 skipped). Version, test-count and migration statements below describe v0.22.5 and are kept as dated evidence; for current instructions see `README.md`, `DEPLOY.md`, `docs/archive/PRODUCTION-DEPLOYMENT.md` and `CHANGELOG.md`. Never deploy below v0.22.5, and once migration 0021/0022 data exists never below v0.23.1.

Current release: v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed, 0 failed, 1 skipped, hosted cash-allocation browser journey passed). Deploy v0.22.5 or later, never earlier; v0.22.3 and earlier reopen the legacy-allocation double-count hole fixed in v0.22.4 (legacy allocation now refuses receipts with split-allocation history, regression-tested). A free demo deployment is live on Render + external Neon; no external security assessment has been done. The audit record below was written for the v0.22.0–v0.22.2 packet and is kept as history.

Method: read every new route and the dashboard rendering path, then attack each as signed-out, SR, staff, accountant, another workspace's owner and the database directly. Findings were confirmed with tests or live HTTP against the production build.

## Findings fixed in this release

| # | Severity | Finding | Fix | Proof |
|---|---|---|---|---|
| S1 | **High** | An SR requesting any `/dashboard/*` page received a 307 whose body still carried the page's server-rendered data: on `/dashboard/settlement`, 362 shop names and 93 amounts of the **whole workspace**, beyond the SR's routes. Cause: Next.js renders the layout (which redirects) and the page **in parallel**. Signed-out visitors were safe only because pages scoped rows to tenant −1. | `app/dashboard/tenant.ts` `dashboardSession()` gives no tenant to SR, must-change and signed-out sessions; every dashboard page reads its tenant through it, and TopBar counts are gated too. | Live: the SR redirect body now has 0 shop names (browser check "SR redirect body carries no workspace data"); `tests/sr-dashboard-leak-0220.test.ts` pins that no page reads the session itself. |
| S2 | Medium | Import validated outside the write transaction: concurrent imports could 500 on a unique violation or both pass the trial limit. | One transaction under a per-workspace advisory lock. | `import-batches-0220` concurrency tests |
| S3 | Medium | (Introduced and fixed in this release before merge.) The credited-total check judged the trigger's `NEW` snapshot and only fired on `invoices`: approving a note by raw SQL without moving the balance was not caught. | The check re-reads the committed row and fires on both tables. | `adjustments-0220` |
| S4 | Low | Spreadsheet formula injection in exports and row reports. | `csvCell` prefixes `'` to text starting with `= + - @`, tab or CR. | `roles-routes-0220`, `import-batches-0220` |
| S5 | Low | Production could boot with demo flags, a half-configured bKash, short or identical secrets, or non-https URLs. | `lib/env-check.ts` refuses to boot (names only, never values). | `deploy-readiness-0220` |

## Controls verified for the new surface

- **SR isolation:** `requireStaff` allow-lists `/api/sr/*` and `/api/auth/*` for SRs, so every other staff API, including future ones, is closed to them by default. SR endpoints reload the scope on every request, and a shop off the route is out of scope immediately. "Not on your routes" and "does not exist" give the same 404 (no probing). An invoice from a different shop cannot be attached to a visit. Tests cover cross-SR, cross-tenant and staff-API refusal.
- **Roles:** export is owner/accountant only; field-visit review is owner/accountant; route and credit-limit management is owner only; approval follows policy and forbids self-approval. Unknown roles are refused at invite and user creation.
- **Tenant isolation:** every new query is scoped by `distributor_id`. Triggers refuse cross-workspace route membership and non-SR route owners. Another owner's request answers 404 (routes, visits, credit limits, adjustments, import batches). The export contains only the caller's workspace (checked by test and in the browser).
- **CSRF** on every new state-changing route (`requireCsrf`). **Readiness** endpoint returns no configuration or data.
- **Append-only:** `adjustment_events`, `field_visits` (one review update only), `import_batches`. Survives backup/restore (drill).

## v0.22.2 follow-up

Base v0.22.1 is on `main` (`ba06be8074c1c8bc841e1806a11c37edb0afb2e7`, PR #10, GitHub CI run #109: 941 tests passed, 0 failed, 0 skipped). (Historical, at v0.22.1: staging and production were not yet deployed.) The remaining deployment blocker was that import confirmation trusted the browser guards: a direct API caller could send an unbounded JSON body, more than 10,000 rows, wrong types, unsupported fields or extremely long shop/invoice strings. `lib/importConfirmValidation.ts` now caps body bytes while streaming before JSON parsing, caps rows, and strictly validates fields before any database write; rejected structural batches leave shops, invoices, balances and `import_batches` unchanged, proven by snapshot-hash tests in `tests/import-confirm-security-0222.test.ts`.

## Residual risks (accepted or for the owner)

| Risk | Note |
|---|---|
| **Credentials shared in chat** (Neon production URL, Groq key, bKash sandbox, HMAC secrets) | Not used and not in the repo. **Rotate all of them before deploying.** |
| `/api/health` is public and reports whether Groq, Twilio and bKash are configured and reachable | Pre-existing. No secrets. Consider restricting it at the proxy. |
| SR link minting is not rate-limited per SR | Links are single-use and 24-hour, for the SR's own shops only. |
| Field-visit notes are free text and may contain personal data | Visible to the workspace only. Covered by the retention policy for workspace data, not by transcript scrubbing. |
| Credit limits are advisory | By design: shown, never blocking. |
| No external penetration test | This audit is internal. |
