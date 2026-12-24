# API

DueMate's HTTP API is the Next.js route handlers under `app/api/`. It is the same API the screens use; there is no separate private API. JSON in and out, amounts in whole taka (BDT integers), dates `yyyy-mm-dd` (Asia/Dhaka calendar).

## Rules every route follows

- **Authorisation is server-side.** Each handler resolves the session from the cookie and checks the role itself; hiding a button is never the control. Workspace (tenant) comes from the session, never from the request body. Another workspace's object answers **404**, exactly like a missing one.
- **CSRF.** Every state-changing request from a browser needs the `x-csrf-token` header matching the `duemate_csrf` cookie, and a same-origin `Origin`. Provider callbacks, the partner API and the AI-call computer use their own checks.
- **SR accounts** may call only `/api/sr/*` and `/api/auth/*` (an allow-list in `lib/auth.ts`); every other staff route refuses them with 403.
- **Idempotency.** Commands that create records accept a client key (`idempotencyKey`, or `key` as a UUID). Repeating the same request returns the first result and creates nothing new; reusing a key with different details is a 409.
- **Errors** are `{"error": "plain sentence"}` with 400 (invalid input), 401 (no session), 403 (role or rule), 404 (not found in your workspace), 409 (state changed or conflict — refresh), 413/415 (upload size/type), 429 (rate limit).

## Contracts added in v0.24.0

| Route | Contract |
|---|---|
| `POST /api/follow-up` | `{key, invoiceId, version, result, channel, identity, …}`. `result` is one of the Call Companion outcomes. `channel` = `phone` / `in_person` / `visit`; `identity` = `verified` / `not_verified` / `wrong_party`. Account outcomes (`discussed`, `proposed`, `accepted`, `dispute`, `payment_reported`) are refused unless `identity` is `verified`. `proposed`/`accepted` need `amount` and `proposedDate` and create a **proposal awaiting the retailer**, never a commitment. `payment_reported` records a report only. |
| `POST /api/promises` | Staff record terms → **201 `{proposalId, state: "awaiting_retailer"}`**. Every Promise Lock rule is checked first (balance, retailer weekly capacity, dispute gate, dates, one active commitment); a refusal is 400/409 with the reason. No promise is created. |
| `GET /api/proposals`, `POST /api/proposals/:id` | List proposals; the only staff action is `{action: "withdraw"}`. Any other action is **403** — there is no staff confirm action here; the retailer answers on their link or via the staff-attested in-person route below. |
| `GET/POST /api/retailer/proposals` | The retailer's own answer: `{proposalId, decision: "confirm" | "decline"}`. Confirming runs every lock rule again and creates the commitment with `confirmation_source = retailer-link`. |
| `GET/POST /api/commitments`, `POST /api/commitments/:id` | The distributor's own commitments (two-way). Create `{shopId, kind, description, dueDate, invoiceId?, disputeId?, assignedTo?, visibleToRetailer?, key?}`; update `{action: done | cancel | assign | reschedule, note, …}` — cancel and reschedule need a reason. |
| `GET/POST /api/disputes/:id` | Case record (events, evidence, decision). Actions: `assign {userId}` (owner/accountant; assignee must be owner/accountant), `evidence {note}`, `decide {outcome, reason, adjustmentId?}` — owner or accountant; if assigned, that reviewer or the owner. Decisions are permanent and never move money. |
| `POST /api/disputes/:id/evidence`, `POST /api/retailer/disputes/:id/evidence` | multipart `photo` (PNG/JPEG, ≤ 2 MB, type checked from the bytes) and/or `note`. Retailers only on their own shop's open dispute. |
| `POST /api/disputes`, `POST /api/retailer/dispute` | Optional `disputedAmount` (whole taka, ≤ remaining) records a partial dispute. |

## Contracts added in v0.25.0

| Route | Contract |
|---|---|
| `POST /api/proposals/:id/in-person` | Staff session and CSRF. `{decision: "confirm" \| "decline", typedAmount}`. Both decisions need `typedAmount` (Bangla digits accepted) to equal the proposal amount; otherwise **400** and nothing is decided. This is staff-attested: it runs in a staff session and DueMate cannot verify who typed the amount. It calls the same `decideProposalAsRetailer` as the retailer's link, with source `retailer-in-person`, and records an `in_person_decision` contact naming the staff member. Tenant-scoped (**404** for another workspace's proposal). |
| `POST /api/follow-up` (changed) | New `initiatedBy: "us" \| "retailer"` (default `us`). When `us`, and the outcome is not "stop": a retailer who withdrew permission is refused (**403**) unless the channel is in person, and a phone call needs call permission on record (**403**). "Stop" records the withdrawal with channel `retailer-phone` or `retailer-in-person`. |
| `POST /api/shops/:id/details` | Rename (owner or accountant), contact preference and contact note (any staff role). Each change is logged in append-only `shop_changes`. |
| `POST /api/workspace/details` | Owner only. Business name and owner's name (optional). Logged in append-only `workspace_changes`. |
| `POST /api/call/respond` (changed) | `commit: true` returns **403** except on a disposable sample dataset. The practice conversation never creates a commitment on real data. |

## Contracts added or changed in v0.26.0

| Route | Contract |
|---|---|
| `POST /api/workspace/contact-rules` | Owner session + CSRF. `{openHour, closeHour}` whole hours (open 06:00–12:00, close 18:00–23:00; otherwise 400). Sets the workspace's one contact window (default 09:00–20:00 Asia/Dhaka when unset, else `CALL_HOURS_*`), stored on the collection-policy row and logged in `workspace_changes`. The window gates every staff-started call, visit and bill link — buttons and server checks read the same value. |
| `POST /api/workspace/groq-test` | Owner session + CSRF + AI rate limit. Sends one fixed ping (no shop or retailer data), counts 1 against the monthly AI cap, and records the outcome. Success: 200 `{ok: true}`. No key: 409 `kind: "not_configured"`. Provider failure: 502 `{ok: false, kind, providerStatus}` where `kind` is `auth` / `rate_limit` / `server` / `timeout` / `network` / `bad_response` — never 401, and the key is never returned. Settings, Practice and `/docs` derive the same AI status from these recorded outcomes. |
| `POST /api/retailer/dispute` (changed) | Review-and-confirm: the body must carry a chosen `category`, whole-or-part (`disputedAmount` for part, ≤ remaining), an `explanation`, and `confirmed: true`. Anything missing is refused and nothing opens; ownership is checked first, so another shop's invoice is 404. A repeat does not open a second dispute. |
| `POST /api/follow-up`, `POST /api/retailer/links`, `POST /api/sr/visits`, `POST /api/sr/links` (changed) | Opt-out and the contact window are enforced server-side on every staff-started contact route: an opted-out retailer is refused (403, or 409 for bill links under the collection policy), and contact outside the window is refused with the window named. A conversation the retailer started (`initiatedBy: "retailer"`) can still be recorded. Recorded calls against an invalid phone number are refused (409) until the number is corrected. |
| `POST /api/promises/close` (changed v0.28.0) | `KEPT` needs verified money behind the promise; otherwise 409 with `{error, promised, covered, missing, reported}`. |
| `POST /api/payments/reverse` (changed v0.28.0) | With `action: "review"`, optional `remainder`: `"received"` returns the unused amount to unallocated cash, `"not_received"` records that it never arrived. Left out, it stays as history only. |
| `POST /api/permissions` (changed v0.28.0) | Staff cannot grant contact to a retailer who opted out (409, or 403 by role). The owner can record the retailer's agreement with what they said. |
| `POST /api/sr/visits` (changed v0.28.0) | Optional `idempotencyKey`; a repeat returns the first visit. Past dates and amounts above the bill are refused. |
| `POST /api/sr/cash` (changed v0.28.0) | A repeated key answers 200 with `duplicate: true` and a message that says nothing was added. |
| `POST /api/disputes/resolve` (changed v0.28.0) | On a bill left in delivery review with no delivery case and no open dispute, releases the hold. |
| `POST /api/escalations/resolve` | Staff session + CSRF. `{escalationId}` closes a human-review case so the bill is no longer paused for human review. Tenant-scoped (another workspace's case is 404); idempotent on an already-closed case. |
| `GET /api/close-out` (changed) | Reversed, same-day, future or malformed periods are refused (400) with no summary and no download. |

## Route inventory

Generated from `app/api/**/route.ts` (v0.26.0).

| Route | Methods | Who may call |
|---|---|---|
| `/api/adjustments/[id]` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/adjustments` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/admin/preflight` | GET | Owner (admin) session |
| `/api/admin/retention/run` | POST | Owner (admin) session |
| `/api/ageing` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/auth/change-password` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/auth/demo` | GET,POST | Disposable sample databases only |
| `/api/auth/login` | POST | Public (rate-limited) |
| `/api/auth/logout` | POST | Session |
| `/api/auth/me` | GET | Session (any) |
| `/api/auth/register` | POST | Public (rate-limited, trial workspace) |
| `/api/auth/status` | GET | Public |
| `/api/call/asr` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/call/audio` | GET | Keyed audio id (HMAC); private cache |
| `/api/call/media-twiml` | POST,GET | Twilio signature (telephony off) |
| `/api/call/outbound` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/call/respond` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/call/status` | POST | Twilio signature (telephony off) |
| `/api/call/tts` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/call/twiml` | POST | Twilio signature (telephony off) |
| `/api/calls/auto/recent` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/calls/auto/settings` | GET,POST | Owner (admin) session, Staff session (owner, accountant, staff; SR refused) |
| `/api/calls/auto/tick` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/calls` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/close-out` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/commitments/[id]` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/commitments` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/deliveries/[id]/photo` | POST,GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/deliveries/confirm` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/disputes/[id]/evidence` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/disputes/[id]` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/disputes/evidence/[id]` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/disputes/resolve` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/disputes` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/escalations/assign` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/escalations/resolve` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/escalations` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/export/calls` | GET | Owner or accountant session; call history as CSV, without the conversations |
| `/api/export/ledger` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/export/workspace` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/find` | GET | Staff session (owner, accountant, staff; SR refused); `?q=` returns up to 8 shops and 8 bills of that workspace |
| `/api/follow-up` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/health/ready` | GET | Public (readiness, no data) |
| `/api/health` | GET | Public (liveness, no data) |
| `/api/import/batches/[id]` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/import/batches` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/import/confirm` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/import/ocr` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/import/khata` | POST | Staff session (owner, accountant, staff; SR refused), approved workspace, `GROQ_API_KEY` set. Multipart `photo` (JPG/PNG/WebP, ≤ 3 MB). Returns the rows it read; saves nothing. 422 page too long, 429 more than 40 pages in a day for one business, 503 free plan used up, 502 no answer |
| `/api/import/template` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/invites/accept` | GET,POST | Invite token |
| `/api/invites` | GET,POST,DELETE | Owner (admin) session |
| `/api/invoices/lookup` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/invoices` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/partner/v1/invoices` | GET | Partner API key (Bearer), scope invoices:read |
| `/api/partner/v1/webhooks` | GET,POST | Owner (admin) session |
| `/api/payments/bkash/callback` | POST,GET | bKash callback; verified by querying bKash |
| `/api/payments/bkash/reconcile` | POST | Owner (admin) session |
| `/api/payments/bkash/status` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/payments/bkash/trx-note` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/payments/cash/allocate` | POST | Owner (admin) session |
| `/api/payments/cash/confirm` | POST | Owner (admin) session |
| `/api/payments/cash/reject` | POST | Owner (admin) session |
| `/api/payments/cash` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/payments/cash/unreferenced` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/payments/history/reconcile` | POST | Owner (admin) session |
| `/api/payments/history` | POST | Owner (admin) session |
| `/api/payments/reverse` | POST | Owner (admin) session |
| `/api/payments/simulate` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/permissions` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/platform/docs-settings` | GET,PUT | Platform administrator |
| `/api/platform/plans` | GET,POST | Platform administrator |
| `/api/platform/rate-cards` | GET,POST | Platform administrator |
| `/api/platform/workspaces/[id]/plan` | GET,POST | Platform administrator |
| `/api/platform/workspaces/[id]` | GET,POST | Platform administrator |
| `/api/platform/workspaces` | GET | Platform administrator |
| `/api/promises/close` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/promises/delay` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/promises` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/proposals/[id]/in-person` | POST | Staff session (owner, accountant, staff; SR refused); staff-attested in-person answer, typed amount required |
| `/api/shops/[id]/details` | POST | Staff session; rename needs owner or accountant |
| `/api/workspace/details` | POST | Owner |
| `/api/proposals/[id]` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/proposals` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/receipts/verify` | GET | Public (receipt code only) |
| `/api/retailer/agreement` | POST | Retailer session from a one-time link |
| `/api/retailer/cap` | POST | Retailer session from a one-time link |
| `/api/retailer/capacity-link` | POST | Retailer session from a one-time link |
| `/api/retailer/confirm` | POST | Retailer session from a one-time link |
| `/api/retailer/consent` | POST | Retailer session from a one-time link |
| `/api/retailer/delete-calls` | POST | Retailer session from a one-time link |
| `/api/retailer/dispute` | POST | Retailer session from a one-time link |
| `/api/retailer/disputes/[id]/evidence` | POST | Retailer session from a one-time link |
| `/api/retailer/links` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/retailer/payments/bkash/create` | POST | Retailer session from a one-time link |
| `/api/retailer/proposals` | GET,POST | Retailer session from a one-time link |
| `/api/routes/[id]` | PATCH | Owner (admin) session |
| `/api/routes/assign` | POST | Owner (admin) session |
| `/api/routes` | GET,POST | Owner (admin) session, Staff session (owner, accountant, staff; SR refused) |
| `/api/shops/[id]/credit-limit` | POST | Owner (admin) session |
| `/api/shops` | GET,POST,PATCH | Owner (admin) session, Staff session (owner, accountant, staff; SR refused) |
| `/api/shops/rule` | GET,POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/snapshots` | POST,GET | POST: staff session. GET: owner or accountant (v0.28.0) |
| `/api/sr/cash` | POST | SR session (own routes only) |
| `/api/sr/links` | POST | SR session (own routes only) |
| `/api/sr/tasks` | GET | SR session (own routes only) |
| `/api/sr/visits` | POST | SR session (own routes only) |
| `/api/users/[id]` | PATCH | Owner (admin) session |
| `/api/users` | GET,POST | Owner (admin) session |
| `/api/visits/[id]/review` | POST | Staff session (owner, accountant, staff; SR refused) |
| `/api/visits` | GET | Staff session (owner, accountant, staff; SR refused) |
| `/api/workspace/adjustment-policy` | GET,POST | Owner (admin) session, Staff session (owner, accountant, staff; SR refused) |
| `/api/workspace/contact-rules` | POST | Owner (admin) session |
| `/api/workspace/groq-test` | POST | Owner (admin) session |
| `/api/workspace/onboarding-dismiss` | POST | Owner (admin) session |

## Partner API

Read-only, versioned at `/api/partner/v1`. See [PARTNER-INTEGRATION.md](PARTNER-INTEGRATION.md) and [openapi-partner.yaml](openapi-partner.yaml).
