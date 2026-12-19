# Architecture

A modular monolith, deliberately kept: one Next.js 15 (App Router, React 19, TypeScript) process and one PostgreSQL 16 database. No queue, cache or microservice is required at the scales tested (see [TESTING.md](TESTING.md#performance)).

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
PostgreSQL 16   migrations/ (0001–0032), views, guard and audit triggers
```

## Layers and responsibilities

| Layer | Where | Rule |
|---|---|---|
| Routes | `app/api/**/route.ts` | Resolve the session (`requireStaffUser`, `requireAdminUser`, `requireRetailer`, `requireSr`, partner key), check CSRF, check the role, validate input, call one domain function. Tenant always from the session. |
| Pages | `app/dashboard/**/page.tsx` | Server components; take the tenant only through `dashboardSession()` / `dashboardDistributorId()`, which give **no tenant** to SR, must-change-password and signed-out sessions (the layout's redirect does not stop a page from rendering in parallel). Pinned by a test. |
| Client components | `app/*.tsx` | Collect input, show the server's answer. Never compute money or permissions. |
| Domain | `lib/db.ts` (ledger, payments, promises, disputes core), `lib/commitments.ts` (proposals, two-way commitments), `lib/disputes.ts` (assignment, evidence, decisions), `lib/follow-up.ts` (Call Companion outcomes), `lib/shop-profile.ts`, `lib/intelligence-db.ts` (collection policy, snapshots), `lib/browser-turns.ts` (in-person read-back), `lib/import*.ts`, `lib/ocr.ts`, `lib/groq.ts` | Every financial transition is one transaction with row locks in a fixed order (shop → business → invoice). Idempotency keys for commands. |
| Database | `migrations/` | Balances derived in views; history tables append-only by trigger; guard triggers freeze terms of proposals, commitments and credit notes; cross-table invariants as deferred constraint triggers. See [DATABASE.md](DATABASE.md). |

## Key flows

**Proposal → commitment.** `recordProposal` runs the full `lockPromiseAtomic` inside a `SAVEPOINT` and rolls it back — so a proposal is never offered that could not lock — then stores only the proposal (superseding older open ones). `decideProposalAsRetailer` (retailer link) or the in-person read-back (`lib/browser-turns.ts`) runs the lock for real with `source = retailer-link | retailer-in-person` and links the promise to the proposal. The guard trigger rejects any other path to `confirmed`.

**Dispute.** `openDispute` (staff, retailer or follow-up) locks the invoice, records the disputed amount, links a reopened case, moves the invoice to `DISPUTED` and writes an event — one transaction. `decideDispute` checks role and assignment, then `resolveDispute` re-checks state under lock, writes the permanent decision with outcome and linked credit note, and returns the invoice to `OPEN`, `DELIVERY_REVIEW`, `ALLOCATION_REVIEW` or settled as the ledger requires.

**Money.** Cash recorded by staff/SR is an unmatched payment (pending). Owner confirmation allocates it (single or split), writing allocation and receipt rows; reversal is a new row with a reason. bKash (sandbox) is allocated only after execute + query verification.

## AI boundary

`lib/browser-turns.ts` interprets the retailer's typed (or transcribed) Bangla with deterministic rules first; the model (Groq) is used only to phrase clarifying replies and transcribe speech when audio is switched on. The model never receives the shop name, invoice number or phone; it never creates a commitment, verifies a payment or decides a dispute — those are server functions requiring the retailer's explicit act or a person's decision. If Groq is unavailable, typing and every workflow continue.

## Integrations

| Integration | State |
|---|---|
| Groq (speech-to-text, reply phrasing) | Optional; off without `GROQ_API_KEY`. |
| gTTS (speech synthesis) | Optional, for the browser demo voice. Audio ids are HMAC-keyed. |
| bKash | Sandbox only; live merchant use needs a contract and testing. |
| Twilio telephony | Code present, **frozen and off**; dispatch is refused unless an operator explicitly enables it. Not part of the supported workflow. |
| Phone calls | The Call Companion's `tel:` link opens the user's own dialler. DueMate cannot observe the call. |
