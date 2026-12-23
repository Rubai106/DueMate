# Security

Policy and reporting: [../SECURITY.md](../SECURITY.md). Earlier audit detail: [SECURITY-AUDIT.md](archive/SECURITY-AUDIT.md) and `CONGRESS/production-readiness/SECURITY-AUDIT.md`.

## Controls

| Area | Control |
|---|---|
| Authentication | Hashed session tokens (indexed lookup), scrypt password hashes, forced change on first sign-in, per (username, client IP) login lockout, session revocation on password change and workspace suspension. |
| Authorisation | Server-side on every route; roles owner / accountant / staff / SR; SR allow-list (`/api/sr/*`, `/api/auth/*` only); platform admin separate and audited. Dashboard pages take their tenant through `app/dashboard/tenant.ts`, which gives none to SR, must-change and signed-out sessions. |
| Tenant isolation | `distributor_id` from the session on every query; cross-tenant objects answer 404; database triggers back this up on some cross-table links (for example routes), not on all of them. |
| Financial actions | Cash verification owner-only; dispute decisions owner/accountant (assignee or owner); credit-note approval by policy, never self-approval; commitments only from the retailer's answer on their own link or a staff-attested in-person answer with the retailer present (typed amount required to confirm or decline; DueMate cannot verify who typed it, so the retailer's own link is the stronger proof) (DB guard on source); proposals withdrawable by staff, with no staff confirm action. |
| CSRF | Double-submit token + Origin check on state-changing requests from a browser. Provider callbacks, the partner API and the AI-call computer have no browser session; they use a provider check, an API key or a shared secret instead. |
| Input | Parameterised SQL only; length and type checks per field; uploads type-sniffed from bytes (PNG/JPEG evidence ≤ 2 MB; spreadsheet guard and size caps on import); CSV export formula-neutralised. |
| Headers | Per-request CSP nonce, `frame-ancestors 'none'`, no-referrer on retailer and invite pages, HSTS behind TLS. |
| Secrets | Validated at boot, never logged; retailer links and receipts HMAC-signed; one-time links expire in 24 h; synthesised audio ids HMAC-keyed (v0.24.0). |
| Webhooks | bKash callbacks verified by querying bKash; Twilio (off) by signature; partner webhooks signed, SSRF-guarded with DNS pinning. |
| Privacy | Account details disclosed on the follow-up page only after the staff member records a verified identity (UI gate + server rule + DB constraint). Retailer pages receive only the fields the retailer may see (no staff names, assignment or internal events). AI requests exclude shop name, invoice number and phone. Partner API/webhook payloads carry ids and money identity only — no shop name or phone. |
| Contact rules | Opt-out and the one contact window (default 09:00–20:00 Asia/Dhaka, owner-set) are enforced server-side on every staff-started call, visit and bill link; buttons merely mirror the server. A phone correction preserves a real retailer withdrawal (migration 0039) — staff cannot clear an opt-out by editing the number. |

## Fixed in v0.28.0

| Severity | Issue | Fix |
|---|---|---|
| High | Staff could cancel a retailer's own opt-out with one switch. | Refused on the server; only the retailer, or the owner recording what the retailer said. |
| High | Password guesses sent in parallel escaped the lockout. | Each attempt is reserved before the password is checked. |
| Medium | Preflight and retention endpoints accepted any workspace owner. | Platform admin only. |
| Medium | Adding a shop revealed whether another distributor had that number. | The answer covers the caller's own workspace only. |
| Medium | A recorded delivery photo could be replaced. | Refused once a photo is on record. |
| Medium | Sample accounts with published passwords stayed active on an upgraded real database. | Switched off at startup. |
| Low | Retailer links worked again after a suspension; snapshots showed office totals to staff; the receipt-check limit trusted a forged address. | Links and sessions end on suspension; owner and accountant only; trusted proxy address. |

This was an internal review. There has been no independent audit.

## Fixed in v0.24.0

| Severity | Issue | Fix |
|---|---|---|
| High (principle) | Any staff user could create a confirmed commitment (`POST /api/promises` locked with `confirmation_source = 'staff'`). | Staff entries are proposals; a commitment needs the retailer's answer on their link or a staff-attested in-person answer; DB guard. |
| Medium | The Call Companion's opening line disclosed the invoice and balance before identity was established. | Identity → willingness → disclosure sequence; server and DB refuse account outcomes without a verified identity. |
| Medium | Any staff role could resolve a dispute. | Owner/accountant only; assignment respected; outcome and reason required. |
| Low | Synthesised audio ids were an unkeyed hash of the text, publicly cacheable (existence/fetch oracle for guessed phrases). | HMAC-keyed ids, private cache. |
| Low | Retailer dispute data on the bill page could have carried staff names and internal events into the client payload. | Mapped to retailer-safe fields only. |

## Residual risks

No external penetration test. Field-visit and dispute notes are free text and may contain personal data (staff are told to omit private details). Evidence photos are stored in the database (2 MB cap) without malware scanning beyond type sniffing. Bangladesh's Personal Data Protection Act 2026 (Act 63 of 2026, which replaced the 2025 Ordinance and its 2026 amendment) applies to personal data processing; DueMate has **not** had a legal review against it — see [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

## v0.25.0 changes

- **Contact rules on the server.** `saveReview` refuses with 403 a phone conversation started by staff without the retailer's call permission. It also refuses contact with a retailer who withdrew permission, unless the retailer started it. "Stop contacting" from a call or visit is recorded as the retailer's own withdrawal.
- **Practice cannot commit.** `/api/call/respond` refuses `commit: true` outside a disposable sample dataset.
- **In-person answer is staff-attested.** It runs in a staff session and the amount to type is shown on the same screen, so it does not prove the retailer typed it. It requires the typed amount for both confirm and decline, goes through the same decision function as the link, and is recorded by staff name as `retailer-in-person`. Treat it as weaker evidence than the retailer's own link; a dishonest staff member with physical access could fake it, which is why the record names them.
- **Change logs.** Retailer renames, contact-preference changes and workspace-detail changes are append-only (`shop_changes`, `workspace_changes`, refused by trigger on UPDATE/DELETE).
- **Retailer page wording.** The retailer page no longer claims an "automated assistant" calls them. It states that DueMate never calls.
- **Diagnostics.** `npm run doctor` and the Settings integration table report states and variable names only, never values.

## v0.26.0 changes

- **Opt-out enforced everywhere.** Retailers who asked not to be contacted are flagged on every list; follow-up, visit recording and bill links are disabled with the reason and refused server-side (403; 409 for bill links). Only a retailer-started conversation can still be recorded.
- **One contact window.** Calls, visits and bill links share the workspace window (default 09:00–20:00); the owner sets it in Settings → Contact rules and every change is logged. Bill links are no longer exempt.
- **Phone correction cannot erase an opt-out.** Migration 0039 ends permission for a corrected number as `contact-change`, but a real retailer withdrawal survives the correction in both the trigger and the relabel backfill.
- **Dispute opening needs explicit confirmation.** Category, whole/part, explanation and `confirmed: true` are required server-side, with ownership checked before validation (another shop's invoice is 404, not 400).
- **Groq failures are classified, never masked.** Auth/rate-limit/server/timeout/network kinds are recorded and shown with the fix; the key is never echoed or logged, and a provider 401 is never returned to the browser as a session 401.

