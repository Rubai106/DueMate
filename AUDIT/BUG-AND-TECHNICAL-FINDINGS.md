# Engineering and release findings

| Priority | Failure mode | Change or mitigation | Proof or residual |
|---|---|---|---|
| P0 risk | A withdrawal races an in-flight browser turn | Browser saves now require a non-stopped row. Staff stop uses the same transaction as the report and revokes the shop grant. | Withdrawal under a hold tested. No live carrier cancellation guarantee. |
| P0 risk | Stale dispute resolution could imply collection resumed | Recheck status and tenant under lock, use locked face amount, persist actual status, actor and remainder. | Atomic DB tests and browser decision. Notes cannot approve credits. |
| P1 | A verbal yes sounded saved before durable lock | Separate Bangla confirmation from explicit staff save. Audio transcripts now enter the editable field. | Browser count before and after lock, synthetic input only. |
| P1 | Later cases unreachable and repeated dispute reads | Search and page after full sort, batch latest outcomes and dispute reasons. | Search across 110 bills tested. Remaining memory grows with tenant. |
| P1 | Missed call or request for help had no simple evidence path | Version-checked idempotent staff reports. Hold, escalation, dispute and withdrawal are server actions. | Same-key retries return prior success. Different keys represent distinct reports. |
| P2 | Snapshot test expired after a fixed calendar day | Select current Asia/Dhaka date from PostgreSQL. Preserve immutable history trigger. | Clean suite. |
| P2 | Browser rehearsal expected obsolete landing link and late capacity refusal | Navigate after authenticated response and assert early refusal, no lock action, direct server refusal and successful lower amount. | See QA. |

## Architecture and trust boundaries

Next.js App Router renders tenant data. The client sends CSRF-protected JSON to POST /api/follow-up. Staff identity and distributor come from the session. Route checks bookkeeping access except withdrawal. A sales representative cannot use generic staff APIs. The service validates the outcome, invoice ID, balance version and applicable date or short reason. A transaction serializes duplicate keys, locks the shop then invoice, checks current state, writes the outcome and records contact evidence. The unique key includes tenant and actor. It grants no positive consent and has no money write. An outdated amount cannot veto a stop. Latest scheduled reviews defer normal counted invoice channels. Links and retailer-present conversations have separate policy rules.

Migration 0030 adds follow_up_reviews and an index for latest per-invoice reports. Migration 0031 adds dispute_decisions for staff API resolutions. Both use the existing immutable history trigger. Historical resolutions have no invented actor. Existing integrations may omit a note. The main dispute card requires it. Payment and evidence tables remain authoritative.

## Security review and residual risks

Use private links and protect exported receipts. Do not log link tokens, request bodies, query strings or recordings. Treat staff-entered dispute notes as potentially sensitive and visible to the retailer. Avoid contact details and health information. Review retention with local counsel before accepting real data. Immutable evidence needs a documented controlled archival policy. No automated deletion of provider logs is offered. Search text can appear in access logs and history. Native messaging, external diallers and screenshots are outside application enforcement. No production secrets or new external dependencies were added. Follow [SECURITY.md](../SECURITY.md) for incident handling.
