# Security

Policy and reporting: [../SECURITY.md](../SECURITY.md). Earlier audit detail: [SECURITY-AUDIT.md](SECURITY-AUDIT.md) and `CONGRESS/production-readiness/SECURITY-AUDIT.md`.

## Controls

| Area | Control |
|---|---|
| Authentication | Hashed session tokens (indexed lookup), scrypt password hashes, forced change on first sign-in, per (username, client IP) login lockout, session revocation on password change and workspace suspension. |
| Authorisation | Server-side on every route; roles owner / accountant / staff / SR; SR allow-list (`/api/sr/*`, `/api/auth/*` only); platform admin separate and audited. Dashboard pages take their tenant through `app/dashboard/tenant.ts`, which gives none to SR, must-change and signed-out sessions. |
| Tenant isolation | `distributor_id` from the session on every query; cross-tenant objects answer 404; same-workspace triggers on cross-table links. |
| Financial actions | Cash verification owner-only; dispute decisions owner/accountant (assignee or owner); credit-note approval by policy, never self-approval; commitments only by the retailer's own act (DB guard); proposals withdrawable by staff, never confirmable. |
| CSRF | Double-submit token + Origin check on every state-changing request. |
| Input | Parameterised SQL only; length and type checks per field; uploads type-sniffed from bytes (PNG/JPEG evidence ≤ 2 MB; spreadsheet guard and size caps on import); CSV export formula-neutralised. |
| Headers | Per-request CSP nonce, `frame-ancestors 'none'`, no-referrer on retailer and invite pages, HSTS behind TLS. |
| Secrets | Validated at boot, never logged; retailer links and receipts HMAC-signed; one-time links expire in 24 h; synthesised audio ids HMAC-keyed (v0.24.0). |
| Webhooks | bKash callbacks verified by querying bKash; Twilio (off) by signature; partner webhooks signed, SSRF-guarded with DNS pinning. |
| Privacy | Account details disclosed in the Call Companion only after the staff member records a verified identity (UI gate + server rule + DB constraint). Retailer pages receive only the fields the retailer may see (no staff names, assignment or internal events). AI requests exclude shop name, invoice number and phone. |

## Fixed in v0.24.0

| Severity | Issue | Fix |
|---|---|---|
| High (principle) | Any staff user could create a confirmed commitment (`POST /api/promises` locked with `confirmation_source = 'staff'`). | Staff entries are proposals; only the retailer confirms; DB guard. |
| Medium | The Call Companion's opening line disclosed the invoice and balance before identity was established. | Identity → willingness → disclosure sequence; server and DB refuse account outcomes without a verified identity. |
| Medium | Any staff role could resolve a dispute. | Owner/accountant only; assignment respected; outcome and reason required. |
| Low | Synthesised audio ids were an unkeyed hash of the text, publicly cacheable (existence/fetch oracle for guessed phrases). | HMAC-keyed ids, private cache. |
| Low | Retailer dispute data on the bill page could have carried staff names and internal events into the client payload. | Mapped to retailer-safe fields only. |

## Residual risks

No external penetration test. Field-visit and dispute notes are free text and may contain personal data (staff are told to omit private details). Evidence photos are stored in the database (2 MB cap) without malware scanning beyond type sniffing. Bangladesh's Personal Data Protection Ordinance 2025 (gazetted November 2025) applies to personal data processing; DueMate has **not** had a legal review against it — see [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).
