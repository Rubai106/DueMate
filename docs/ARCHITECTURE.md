# Architecture

A modular monolith, deliberately kept: one Next.js 15 (App Router, React 19, TypeScript) process and one PostgreSQL 16 database. No queue, cache or microservice is used. What was tested and what breaks as it grows: [SCALING.md](SCALING.md).

```
browser (staff dashboard, SR /sr, retailer /retailer)
   │  HTTPS, cookie session, CSRF header
   ▼
Next.js route handlers  app/api/**/route.ts      ← authorisation + input validation
Next.js server pages    app/dashboard/**/page.tsx ← read-only, tenant from app/dashboard/tenant.ts
   │
   ▼
domain modules  lib/*.ts   (financial rules, all writes in transactions)
   │  pg, parameterised SQL
   ▼
PostgreSQL 16   migrations/ (0001–0044), views, guard and audit triggers
```

## Layers and responsibilities

| Layer | Where | Rule |
|---|---|---|
| Routes | `app/api/**/route.ts` | Resolve the session (`requireStaffUser`, `requireAdminUser`, `requireRetailer`, `requireSr`, partner key), check CSRF, check the role, validate input, call one domain function. Tenant always from the session. |
| Pages | `app/dashboard/**/page.tsx` | Server components; take the tenant only through `dashboardSession()` / `dashboardDistributorId()`, which give **no tenant** to SR, must-change-password and signed-out sessions (the layout's redirect does not stop a page from rendering in parallel). Pinned by a test. |
| Client components | `app/*.tsx` | Collect input, show the server's answer. Never compute money or permissions. |
| Domain | `lib/contact-window.ts` (the one contact window), `lib/contact-status.ts` (opt-out/permission status), `lib/worklist.ts` (queue order), `lib/db.ts` (ledger, payments, promises, disputes core), `lib/commitments.ts` (proposals, two-way commitments), `lib/disputes.ts` (assignment, evidence, decisions), `lib/follow-up.ts` (follow-up outcomes and contact rules), `lib/follow-up-case.ts` (the pre-call brief and named blocks), `lib/money.ts` (the one money definition), `lib/today.ts` (the Today action counts), `lib/nav.ts` (the six destinations, by role), `lib/integrations.ts` (honest integration states), `lib/shop-profile.ts`, `lib/intelligence-db.ts` (collection policy, snapshots), `lib/browser-turns.ts` (practice conversation), `lib/import*.ts`, `lib/ocr.ts`, `lib/groq.ts` | Every financial transition is one transaction with row locks in a fixed order (shop → business → invoice). Idempotency keys for commands. |
| Database | `migrations/` | Balances derived in views; history tables append-only by trigger; guard triggers freeze terms of proposals, commitments and credit notes; cross-table invariants as deferred constraint triggers. See [DATABASE.md](DATABASE.md). |

## Key flows

**Proposal → commitment.** `recordProposal` runs the full `lockPromiseAtomic` inside a `SAVEPOINT` and rolls it back — so a proposal is never offered that could not lock — then stores only the proposal (superseding older open ones). `decideProposalAsRetailer` runs the lock for real with `source = retailer-link` (retailer's own link) or `retailer-in-person` (staff-attested answer recorded in a staff session with the retailer present; typed amount required for confirm and decline, but DueMate cannot verify who typed it) and links the promise to the proposal. The guard trigger rejects any other source for `confirmed`.

**Dispute.** `openDispute` (staff, retailer or follow-up) locks the invoice, records the disputed amount, links a reopened case, moves the invoice to `DISPUTED` and writes an event — one transaction. `decideDispute` checks role and assignment, then `resolveDispute` re-checks state under lock, writes the permanent decision with outcome and linked credit note, and returns the invoice to `OPEN`, `DELIVERY_REVIEW`, `ALLOCATION_REVIEW` or settled as the ledger requires.

**Money.** Cash recorded by staff/SR is an unmatched payment (pending). Owner confirmation allocates it (single or split), writing allocation and receipt rows; reversal is a new row with a reason. bKash (sandbox, sample workspace only) is allocated only after execute + query verification; pending attempts are shown on the retailer page and never counted as paid.

**Contact.** One window (`lib/contact-window.ts`: workspace setting → `CALL_HOURS_*` → 09:00–20:00 Asia/Dhaka) and one contact status (`lib/contact-status.ts`: permission, opt-out, invalid phone) gate every staff-started call, visit and bill link, in the buttons and on the server alike. A retailer-started conversation can still be recorded. Correcting a phone number ends permission for the new number but preserves a real opt-out (migration 0039).

**Reported cash.** An SR or staff member reports it (`recordCashPaymentAtomic`) and the balance stays. The shop's bill shows the same entry (`app/retailer/page.tsx`). If the shop objects, `openDispute` pauses the bill, and the owner sees both accounts (`app/SettlementBlocks.tsx`). The owner or an accountant decides the dispute, then the owner confirms or rejects the entry; the balance falls once. Tests: `tests/reported-cash.test.ts`, `tests/offline-cash.test.ts`.

**AI call (sample data, our own test phone only).**

```
staff schedule → station takes the call → last check (permission, hours, limits) → phone rings
   → station sends back only the words it heard → DueMate works out the result itself
   → staff approve on Today → the shop confirms on its own link
```

The station can never send a result, only words. Two stations cannot take one call, and a call that was taken is never repeated. Code: `lib/ai-call/`, `labs/ai-call/`. Tests: `tests/ai-calls.test.ts`, `labs/ai-call/test/unit.test.mjs`.

## AI boundary

`lib/browser-turns.ts` interprets the retailer's typed (or transcribed) Bangla with deterministic rules first; the model (Groq) is used only to phrase clarifying replies and transcribe speech when audio is switched on. The model never receives the shop name, invoice number or phone; it never creates a commitment, verifies a payment or decides a dispute — those are server functions requiring the retailer's explicit act or a person's decision. If Groq is unavailable, typing and every workflow continue.

## Integrations

| Integration | State |
|---|---|
| Groq (speech-to-text, reply phrasing) | Optional; off without `GROQ_API_KEY`. Failures are classified (auth, rate limit, server, timeout, network) and recorded (`provider_usage_events.error_kind`, migration 0038); Settings, Practice and `/docs` show the one derived status, never "configured" for a rejected key. |
| gTTS (speech synthesis) | Optional, for the browser practice voice. Audio ids are HMAC-keyed. |
| bKash | Sandbox only; live merchant use needs a contract and testing. |
| Twilio telephony | Code present, **frozen and off**; dispatch is refused unless an operator explicitly enables it. Not part of the supported workflow. |
| Phone calls | The follow-up page's **Call retailer** `tel:` link opens the user's own dialler. DueMate cannot observe the call. |

## v0.25.0 simplification

- **Navigation is data.** `lib/nav.ts` lists six destinations and the pages under each, with the roles that may see them. The sidebar, the section tabs and the tests all read it, so a page cannot be in the navigation for a role that the route itself refuses.
- **One money definition.** `lib/money.ts` (`moneyByShop`, `totalPosition`) computes owed, can be collected, overdue, disputed (partial-aware), on hold, reported, committed and proposed from the ledger views. Today, Retailers and the profile all use it, so the figures agree.
- **One follow-up page per bill.** `/dashboard/follow-up/:invoiceId` loads its case through `lib/follow-up-case.ts`, which reuses the collection-policy engine (`policyStatesForInvoices`) and permission records rather than adding new rules. Saving goes through the existing `saveReview`, which now also enforces the contact rules: withdrawn permission, call permission for calls we start, and the retailer-initiated exception.
- **In-person answer** (`POST /api/proposals/:id/in-person`) calls the same `decideProposalAsRetailer` that the retailer's link uses, with channel `retailer-in-person`. It is staff-attested — a staff session, the amount visible on screen — so it is weaker evidence than the link and is recorded by staff name. No new source was added to the database guard.
- **Removed UI only.** The queue's embedded companions, the automated-call panel and the old ledger cards were deleted. Their server routes and rules are unchanged.
- **Migration 0033** is additive: `follow_up_reviews.initiated_by`, plus append-only `shop_changes` and `workspace_changes`.

## v0.26.0 audit and redesign

- **One contact window, one contact status, one queue order.** `lib/contact-window.ts`, `lib/contact-status.ts` and `lib/worklist.ts` are the single sources the pages, buttons and server checks read, so the stated rule and the enforced rule cannot drift apart. Opt-out disables follow-up, visits and bill links with the reason and is refused server-side; the queue groups now / waiting / do not ask, ordered by due date, amount, kept-all, name, number.
- **Review-and-confirm disputes.** Nothing is pre-chosen; the route requires category, whole/part, explanation and `confirmed: true`, checks ownership before validation, and a repeat opens no second case. Agreement receipts stay apart from dispute decisions. Human-review cases can be closed (`POST /api/escalations/resolve`).
- **Pending bKash is visible** on the retailer page (pending / failed / abandoned / stale / confirmed) and never counted; a bill with a payment in flight waits in the queue.
- **Honest AI status.** Groq failures carry a kind (migration 0038); `aiAssistanceStatus()` is the one derivation behind Settings, Practice and `/docs`, and the owner-only groq-test route records a fresh outcome.
- **Migrations 0038–0039** are additive: contact-window change logging + AI error kinds; the phone-change trigger marks `contact-change` instead of a false opt-out, while preserving a real retailer withdrawal across a phone correction.
- **Redesign.** A shared kit (`app/dashboard/kit.tsx`) — figures, status chips and cards instead of paragraphs; buttons disabled with the reason.
- Merged to `main` via PR #53 (`eb504b5`) and live; CI green (suite 1,322, nine journeys / 119 checks).
