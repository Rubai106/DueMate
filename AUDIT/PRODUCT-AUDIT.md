# Product review • 18 December 2026

Base 12b4192, v0.23.16. Inspected the deployed application as an authenticated administrator in connected Chrome. Read-only surfaces included administration, overview, onboarding, queue, ledger, promises, disputes, settlement and close-out. The sidebar exposed 16 destinations. The production credentials, screens and record values are excluded. The exact deployed revision was not independently established.

Evidence codes. L means live screen inspected, B means synthetic Chromium journey including some browser requests, S means repository or suite review. A screen visit proves visibility only. [Journey evidence](QA-AND-PERFORMANCE.md) states the tested operations.

| Area | User and decision | Evidence | Finding and remaining risk |
|---|---|---|---|
| Registration, business settings, trial | Owner creates workspace and chooses approvals | L B S | New first action and link advice. Trial controls remain. Subscription tiers in this packet are proposals. |
| Administration | Platform operator checks workspace state and entitlements | L S | Keep outside daily decisions. No approval or suspension exercised on live accounts. |
| Add records, shops and invoices | Staff identify correct shop, number, date and balance | B S | Confirmed synthetic import. Same phone is insufficient proof of identity. Preserve duplicate and workspace checks. |
| CSV, Excel, khata photos | Staff review extracted fields | S B | Confirmation API exercised. Real handwriting, camera and production upload quality unknown. Reconcile totals and reject uncertain rows. |
| Ledger, history, ageing, export | Accountant compares net debt and applied money | L B S | Distinguish pending, applied, adjusted and reversed. Check exports for sensitive identifiers and formula handling. |
| Queue and conversations | Staff triage blocked bills and eligible next action | L B S | Search before paging, row-specific review, separate report. Ranking is a prioritization aid, never creditworthiness. |
| One-time link, capacity, confirmation | Retailer checks ownership and corrects invoice | B S | Explicit bill and outstanding amount in review. Shared phones require private handover. |
| Promises and plans | Both parties assess dates, current limits and actual performance | L B S | Proposal, confirmed agreement and payment are distinct. Plan rows still need locking. No new compulsory countersignature. |
| Disputes and credit notes | Staff resolve evidence, authorized approver changes balance | L B S | Store decision separately. Evidence attachment, adjudicator independence and reason completeness need further work. |
| Cash, settlement, reversal, close-out | Owner verifies, allocates and reviews exceptions | L B S | Split and reversal checked. Rehearse day-end signoff on a pilot route. |
| Mobile money | Accountant reconciles external references | S | Sandbox and fixtures only. No live bKash settlement claim. |
| SR, routes, delivery, visits | Assigned representative records field evidence | S | Preserve route scoping and review. Real offline device and multi-shift handover untested. |
| Notifications and integrations | Operator checks delivery, retry and failure | S | Internal date appears in queue. No outbound reminder service added. Test signed webhook delivery in a separately authorized environment. |
| Privacy and security | All roles control access, disclosure and withdrawal | L B S | Default text, explicit voice choice, stop and hold. No external processor audit, legal certification or penetration test. |

Owner, staff, accountant and retailer had local sessions. SR and platform privileges were examined through code or test coverage, with the live console viewed read-only. No claim of complete manual coverage.
