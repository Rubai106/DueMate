# Security and privacy (summary)

The full audit is [CONGRESS/production-readiness/SECURITY-AUDIT.md](../../CONGRESS/production-readiness/SECURITY-AUDIT.md). The published policies are at `/privacy` and `/terms`.

- **Workspaces are isolated.** Every query is scoped to the signed-in user's workspace. Database triggers refuse a shop on another workspace's route, a route owned by a non-SR, and a credited amount that disagrees with approved notes. Cross-workspace requests answer "not found" and do not reveal that the record exists.
- **Roles are checked on the server for every request.** SR accounts are limited to the field API by an allow-list (`/api/sr/*`, `/api/auth/*`), so a new endpoint is closed to SRs by default. Dashboard pages load nothing for an SR or must-change-password session.
- **Sessions:** hashed tokens. A password change ends other sessions, and suspension ends live sessions. Login attempts are limited per username and client address.
- **CSRF:** double-submit token plus an Origin check on state-changing requests from a browser. Provider callbacks, the partner API and the AI-call computer use other checks ([Security](../SECURITY.md)).
- **CSP and headers:** a per-request nonce in `script-src` (no `unsafe-inline`), `frame-ancestors 'none'`, and no-referrer on retailer and invite pages.
- **Financial records are append-only:** payments, allocations and reversals, credit-note history, field visits, import batches and status events. Corrections are new records, never edits.
- **Exports** are owner/accountant only and safe against spreadsheet formula injection.
- **Secrets:** validated at boot and never logged. Retailer links and receipts are HMAC-signed, and links are single-use with a 24-hour expiry.
- **Personal data held:** shop names, phone numbers, invoice amounts, staff names and mobile numbers, consent records, and field notes. Call transcripts are scrubbed by the retention job; telephony is off in this release.
- **Not in this release:** SMS/OTP, automated phone calls and live bKash.
