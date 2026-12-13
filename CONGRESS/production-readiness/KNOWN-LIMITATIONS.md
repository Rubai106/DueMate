# Known limitations — v0.22.4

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
- **Not deployed.** Staging and production deployment have not yet been completed. Local results are from a local container (Node 22, PostgreSQL 16, Chrome); base-release CI results are from GitHub Actions run #123.
- **No real customers, interviews or pilots** are behind these results. Personas A/B/C are synthetic data shaped by the brief.
- **Merged to GitHub.** Current release: v0.22.4 on `main` (`bb2923e`, PR #14, GitHub CI run #129: 966 tests passed, 0 failed, 0 skipped, hosted cash-allocation browser journey passed). Split cash allocation is migration `0020_cash_split_allocations` (v0.22.3, PR #13); v0.22.4 fixes the legacy-allocation double-count hole found in review — deploy v0.22.4 or later, never earlier. Deployment is the remaining step, not the merge.
- **Historical restricted-local note:** two preflight tests failed in the v0.22.0 restricted local environment (928 passed / 2 environment-dependent failures) because `api.groq.com` and `translate.google.com` were blocked there. The v0.22.1 base passed GitHub Actions run #109 (941 passed, 0 failed, 0 skipped).
- **No external security test.**
