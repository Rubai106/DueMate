# Known limitations — v0.22.5

## Not available in this release (do not promise)
- **Automated phone calls**: the telephony code is frozen and off. Follow-up runs through the retailer link, staff-led browser negotiation and SR visits.
- **SMS / OTP**: none. Signup numbers are unverified until the DueMate team verifies the owner.
- **Live bKash**: sandbox only. Live merchant settlement has not been demonstrated.
- **AI**: a deterministic interpreter decides every action, and the model only phrases clarifying questions. The safety set is synthetic and AI-written; there is no measured accuracy on real retailer conversations.

## Product gaps
- **Ageing has no comparison with a previous period.** There are no historical balance snapshots, and the page says so. Adding daily snapshots is the next step.
- **Credit limits are advisory.** They are shown in ageing and route views and never block an invoice.
- **Credit notes apply to one invoice.** A shop-level note spread across invoices is not supported; prepare one note per invoice.
- **Opening balances** are entered as invoices. There is no separate opening-balance object.
- **Reports**: one export (ledger CSV) plus the ageing view. No PDF statements and no scheduled reports.
- **Field visits** have no photo attachment; the supporting reference is a text field.
- **The SR workspace** needs a connection. It has no offline mode, though retries are safe.

## Scale (measured locally, single host)
At 2,500 shops / 50,000 invoices, every page renders in under 1.9 s. Two pages are still heavy:
- `/dashboard/disputes`: about 1.8 s and 9.5 MB, because it renders every shop's calling-policy row.
- `/dashboard/queue`: about 1.2 s and 1.2 MB.
Pickers on Settlement, Promises and Disputes hold the 500 most overdue open invoices, with a search for the rest. Not tested beyond 50k invoices per workspace, or with more than one app process.

## Deployment and evidence
- **Deployed only as a free demo.** Live at https://duemate-5gbr.onrender.com on a free Render web service (Singapore) with external Neon PostgreSQL; the instance sleeps after ~15 minutes idle (~1 minute wake), so this is staging/demo-grade, not dependable customer-facing production hosting. Health endpoint and the retailer one-time-link journey were verified live on 13 December 2026. Local results are from a local container (Node 22, PostgreSQL 16, Chrome).
- **No real customers, interviews or pilots** are behind these results. Personas A/B/C are synthetic data shaped by the brief.
- **Merged and deployed (demo).** Current release: v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed / 0 failed / 1 skipped, hosted cash-allocation browser journey passed). Split cash allocation is migration `0020_cash_split_allocations` (v0.22.3, PR #13); v0.22.4 fixes the legacy-allocation double-count hole; v0.22.5 (PR #18) fixes retailer links behind Render's reverse proxy — deploy v0.22.5 or later, never earlier. Dependable production hosting, a real-customer pilot and an external security assessment remain open.
- **Historical restricted-local note:** two preflight tests failed in the v0.22.0 restricted local environment (928 passed / 2 environment-dependent failures) because `api.groq.com` and `translate.google.com` were blocked there. The v0.22.1 base passed GitHub Actions run #109 (941 passed, 0 failed, 0 skipped).
- **No external security test.**
