# Plan administration

Platform-admin plan assignment, entitlement enforcement, and AI
provider cost reporting. Implementation: `lib/plans.ts` (catalogue,
assignment, rate cards, cost report), `lib/workspace.ts` (the gates
every route shares), `app/api/platform/plans|rate-cards|workspaces/[id]/plan`,
the plan section of the platform console at `/admin`
(`app/admin/WorkspaceConsole.tsx`), schema in migration `0021`.

## What exists, and what deliberately does not

- **Pricing is configurable and may stay unset.** A plan's
  `price_minor` is integer minor units (paisa for BDT) or `NULL` =
  "Pricing not yet set" — never shown as ৳0. **There is no billing
  integration**: no checkout, no plan invoice, no charge. Assigning
  a plan is an entitlement decision by the platform admin.
- **Plans are versioned.** A price/limit change creates a new
  version row (`POST /api/platform/plans`); workspaces keep the
  version they were assigned until reassigned. The two seeded plans
  are `trial` (20 shops / 100 invoices / 20 AI calls a month, AI
  negotiation and bKash links off) and `approved` (unlimited, all
  features on), both with pricing unset.
- **Assignment is audited.** `POST /api/platform/workspaces/:id/plan`
  writes `workspace_plans` + a `plan_assignment_audit` row (actor,
  reason, old → new) in one transaction. There is no unassign:
  assign `trial`/`approved` to return a workspace to status-like
  terms, so the audit always names the governing plan.
- **Unassigned workspaces behave exactly as before plans existed:**
  the effective plan derives from status (`trial` → latest `trial`
  plan, otherwise latest `approved` plan). Editing the `trial` or
  `approved` plan therefore changes terms for unassigned workspaces
  of that status; assigned workspaces are unaffected.

## Entitlement enforcement audit

Caps and features come from the effective plan; two things a plan
can never do are unlock AI calling/bKash links for an unapproved
trial (approval is the abuse gate) and override suspension.

| Entitlement | Enforced server-side at |
|---|---|
| `max_shops` | `POST /api/shops`, import confirm (atomic, judged on shops the batch would create) |
| `max_invoices` | `POST /api/invoices`, import confirm (atomic) |
| `max_staff` | `POST /api/users` and `POST /api/invites`, both counting pending invites as held seats (acceptance is not re-gated — the seat was counted at invite time) |
| `max_ai_per_month` | `callLimitGate` in manual call, auto-call tick (counts recorded calls in the Dhaka calendar month) |
| `ai_negotiation` feature | `callingGate`: call respond/ASR/TTS routes, manual + auto call paths. Trial status still blocks first, with the approval message |
| `bkash_links` feature | `bkashGate` in the retailer bKash create route; the refusal is retailer-safe and never names the plan |
| `retailer_links` feature | Staff and SR link-mint routes, before the collection-policy evaluation |
| `bookkeeping` feature | `bookkeepingGate` at **every** ledger-mutation route (v0.23.5): shops, invoices, imports, cash record/confirm/allocate/reject/unreferenced, reversals/review, credit notes, promises close/delay, deliveries, disputes, historical decisions, routes/credit limits/delivery rules, SR cash/visits, visit review, adjustment policy, retailer agreement/confirm/cap/dispute/capacity-link, bKash reconcile/trx-note. Every seeded/status-derived plan has it on (trial included), so it only refuses on a plan with bookkeeping explicitly off, or suspension. Reads, exports, sign-in/password, staff/invite management, consent grant/withdrawal, transcript deletion, escalation hand-off and snapshot capture are never blocked; refusal never deletes or hides records. Suspension additionally revokes staff sessions, retailer sessions and unused retailer links, and pauses partner keys and webhook delivery until restored |

Downgrading below current usage never deletes or hides data:
existing shops/invoices/accounts keep working; only new creation
past the cap is refused, with the plan named in the message (the
trial keeps its historical "Trial limit reached … Approval lifts
the limit" wording).

## AI cost reporting completeness

Usage is metered into `provider_usage_events` at the provider call
sites: Groq chat (success **and** failure — a failed turn records
unknown token counts), Groq ASR (success and failure, provider
audio duration or unknown), and gTTS synthesis (known-free
provider, labelled as such). Local Tesseract OCR has no provider
cost and Twilio telephony is not AI usage; both are excluded and
the report says so.

`aiCostReport` (platform-wide on `GET /api/platform/plans`, per
workspace on `GET /api/platform/workspaces/:id/plan`, summarised in
the `/admin` console) prices an event only from metered usage ×
the rate card attached **at event time**:

- Configure pricing with `POST /api/platform/rate-cards`
  (provider, model, currency, per-million-token and/or per-hour
  audio rates in integer minor units, and a `source` recording
  where the rates came from — rates are operator-entered facts,
  never invented by the app). A new card is a new version and
  applies to usage recorded from then on; earlier events stay
  unpriced rather than being repriced after the fact.
- Events with no rate card, unknown token counts, unknown audio
  duration, or a missing rate component are counted as
  **unpriced/unknown** and excluded from totals — never costed as
  zero. The report carries `complete: false` and a note until
  every non-free event is priced.
- Totals are grouped **per currency**; no cross-currency sum is
  ever produced.
