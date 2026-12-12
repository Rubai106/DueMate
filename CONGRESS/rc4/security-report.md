# Security report — v0.21.1 (12 December 2026)

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Scope: the v0.21.0 self-service registration surface, platform administration, tenant isolation, approval gates and financial controls. Everything below was checked on a local production build with disposable PostgreSQL 16 databases. Nothing was deployed. No production credentials were used, and no live database was touched.

## Defects found and fixed

| # | Severity | Defect (as found on `main` 0d5273d) | Fix | Regression evidence |
|---|---|---|---|---|
| S1 | **Critical** | Migration 0011 ran `UPDATE users SET is_platform_admin = true WHERE role = 'admin'`. Before v0.21.0, `admin` was already scoped to one distributor (v0.11.16), and the deployer could create admins for several distributors. Every one of them gained platform-wide authority: list all workspaces, approve, suspend and unsuspend. | Migration `0012_platform_admin_and_identity.js` keeps the flag only on the bootstrap account (`admin`, created from `DUEMATE_ADMIN_PASSWORD`) and on any username explicitly listed in `DUEMATE_PLATFORM_ADMIN_USERNAMES`. Every retained and revoked flag is written to the append-only `platform_admin_audit`, whose triggers refuse UPDATE and DELETE. Later changes go through `scripts/platform-admin.mjs`, which writes the change and its audit row in one transaction and refuses to revoke the last platform admin. | `tests/platform-admin-0211.test.ts`: an upgrade fixture with two distributors, three admins and a staff user reproduces the 0011 defect, then shows that 0012 leaves only `admin`. The override case is tested, including rejection of malformed names. |
| S2 | High | Signup rate limiting counted attempts and inserted the new one as two separate statements. 12 simultaneous requests from one address admitted 7, not 5: measured by removing the fix. | `admitSignupAttempt` runs the count and the insert in one transaction under `pg_advisory_xact_lock`. | Test: 12 concurrent attempts admit exactly 5. With the lock removed, the same test fails, admitting 7. |
| S3 | High | The client IP came from the **first** `X-Forwarded-For` entry, which the client writes, so a script got a fresh "address" on every request. | `lib/client-ip.ts` trusts only the last `DUEMATE_TRUSTED_PROXY_HOPS` entries (default 1) and rejects malformed values. A global hourly cap (`DUEMATE_SIGNUP_GLOBAL_HOURLY_CAP`, default 60) bounds abuse when the address is unknown. | Test: 7 signups with spoofed first entries and the same proxy-appended address → 201×5, then 429×2. Unit tests for 0, 1 and 2 hops. |
| S4 | High | Invoice numbers were globally unique. With self-service signup, a workspace could not use `INV-001` if any other workspace had it. The 409 response, and the khata import's "already exists" message, revealed which numbers another distributor used. A malicious signup could also reserve common numbers. Found by the browser journey. | Migration `0013_invoice_number_per_workspace.js` adds `invoices.distributor_id`, derived from the shop by trigger and never taken from input, and changes uniqueness to `(distributor_id, number)`. The import checks only the caller's invoices. | Platform test: two workspaces each create `INV-001`, an own duplicate is refused, and a foreign number imports without being touched. The tenant-isolation test is updated to the corrected rule and still asserts the foreign invoice is never overwritten. |
| S5 | Medium | `/api/call/asr` (Groq Whisper) and `/api/call/tts` had no approval gate. An unapproved trial workspace could spend the speech budget and send audio or text to external providers, while `/api/call/respond` was gated. | Both routes call `callingGate` before reading audio or text. | Test: trial workspace → 403 with the approval message on both routes. |
| S6 | Medium | Approval left no record of *how* the owner was verified, and status changes had no actor trail. | Approval requires a verification record (method: phone call-back, in person or trade document, plus a note) in `workspace_verifications`. Every approve, suspend, unsuspend and release goes to `workspace_status_events` with the acting platform admin. Both tables are append-only by trigger. | Tests and browser: approval without a record → 400. The browser approval form records the method, and the decision history reads "approve by admin, suspend by admin, unsuspend by admin". |
| S7 | Medium | A mobile number typed at signup became the sign-in name with no possession check (OTP was removed by owner decision). Anyone could squat a number and lock out its holder. | The number is reported and displayed as **unverified** (`contact.verified: false`; "(not verified)" in the console) until a platform admin records a verification at approval. A new `release_mobile` action is allowed only for never-approved, unverified workspaces. It moves the squatter's sign-in name aside (`released-<id>-<mobile>`), suspends the workspace and ends its sessions, so the real holder can register. Nothing is deleted. No password recovery by phone exists, and none was added. | Test: squat → genuine signup refused with guidance → release with reason → squatter's session ends and the number no longer signs in → genuine signup 201. Release on an approved workspace → 409. |
| S8 | Low | The retailer page showed "← Back to the distributor view" to retailers, linking to staff sign-in. | Shown only when a staff session is present. | Browser screenshots `retailer-*-360.png`. |

## Verified unchanged controls

- **Platform admin cannot read another tenant through ordinary routes.** `/api/shops` as the platform admin returns only distributor 1's shops (test).
- **Ordinary workspace admins** (self-registered owners and a distributor-scoped admin) get 403 on list, history, approve, suspend, unsuspend and release (test).
- **Suspension** deletes live sessions in the same transaction. Verified in the browser: the owner's next API call returns 401.
- **Trial limits are enforced server-side.** The 21st shop → 403 with nothing written (browser: 20 before, 20 after). Invoice and import limits were already covered by `tests/registration-0210.test.ts`.
- **Gate coverage** for AI calling is consistent across manual outbound (`lib/phone.ts`), browser negotiation (`/api/call/respond`), auto-call tick (`lib/auto-call.ts`), ASR and TTS (new). bKash link creation is gated by `bkashGate`.
- **CSRF** double-submit on every new mutating route (`requireCsrf`).

## Gate coverage table

| Entry point | Gate | Evidence |
|---|---|---|
| POST /api/shops | `shopLimitGate` | registration test, browser |
| POST /api/invoices | `invoiceLimitGate` | registration test |
| POST /api/import/confirm | `confirmImportAtomic` limits, in transaction | registration test |
| POST /api/call/respond | `callingGate` | registration test, browser |
| POST /api/call/outbound | `callingGate` + `callLimitGate` (lib/phone.ts) | registration test |
| Auto-call tick | `callingGate` + `callLimitGate` | registration test |
| POST /api/call/asr | `callingGate` (**new**) | platform-admin test |
| POST /api/call/tts | `callingGate` (**new**) | platform-admin test |
| POST /api/retailer/payments/bkash/create | `bkashGate` | registration test |
| /api/platform/* | `requirePlatformAdmin` | platform-admin test, browser |

## Remaining risks (not fixed)

1. **The proxy hop count is an assumption.** Render's documented behaviour was not verified from here. A deployment behind two proxies (for example Cloudflare in front of Render) must set `DUEMATE_TRUSTED_PROXY_HOPS=2`, or the per-IP cap keys on the proxy.
2. **The global signup cap can itself be used to block signups** for up to an hour by someone willing to rotate real addresses. Approval and the release action limit the damage; a CAPTCHA would be the next step and was not added (new dependency).
3. **A sign-in name is still a mobile number.** Separating login ID from contact number was judged unnecessary once release exists. It remains an option if squatting proves common.
4. **No password recovery exists at all.** Recovery is a platform-admin manual process. That is honest, but it is an operational cost.
5. **The preflight tests that call api.groq.com fail without network egress.** They are environmental and failed identically on the untouched baseline.
