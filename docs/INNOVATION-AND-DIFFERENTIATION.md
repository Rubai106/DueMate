# DueMate — Innovation and Differentiation

*Congress 2026 · Team SCREWERS · FinSphere. Written 14 December 2026 against
v0.23.0, since merged and live as v0.23.1 (`main` `c834740`, PR #23);
current release v0.23.12 (final polish on the v0.23.11 UI/UX alignment
audit / v0.23.10 simplification pass; public demo
https://duemate-5gbr.onrender.com serves the last deployed release,
which may lag v0.23.12 until deployed and verified, free demo-grade
hosting; latest GitHub Actions run #176: 1,116 tests passed, 0 failed and 0 skipped; build/typecheck, browser-interactions and cash-review jobs passed).
Maps to: Innovation (20), Technical (20).*

> **Honest limits, up front.** No pilot, no interviews, no measured
> willingness to pay, no NRB collaborator, no native-speaker Bangla review,
> no external security audit. bKash sandbox-only; no automated calling.
> "Innovation" below means mechanisms we built and can point to in code —
> not market novelty claims we cannot support. Where competitors already
> do something, we say so.

## 1. What already exists (so judges don't have to take our word for the gap)

Bangladeshi traders are not waiting for dues software. As of December 2026:
**KarbarX** offers shop ERP/POS/accounting with credit selling, instalments,
a customer portal, WhatsApp/SMS reminders, **automatic Bangla phone calls**
about dues with keypress promise capture, and customer/business scores
(https://karbarx.com/). **Hishab** offers wholesale/trading software with
credit limits, dues ageing in five bands, credit notes and CSV import
(https://www.hishab.com.bd/traders/). Generic khata/accounting apps cover
digital due ledgers and SMS reminders. So: Bangla calls, promise dates,
ageing reports and reminders are **not** our innovation, and we do not
claim them. DueMate also deliberately lacks things competitors have —
automated calling (frozen by decision), customer scoring (refused by
design), POS/stock (out of scope).

## 2. The actual differentiator: from promise to verified evidence

Most dues tools optimise the *ask*: remind, call, record a promise date.
DueMate is built around the step after — **was the commitment realistic,
and did verified money actually arrive?** Five mechanisms, each in code:

1. **Promise Lock with retailer-owned capacity.** The weekly capacity is
   set by the retailer, shared across distributors only by consent
   (expiring invitation tokens, `lib/capacity.ts`), invisible to staff and
   to the AI prompt, and un-probeable: no capacity-dependent offer list
   exists, proposals get yes/no with a reason. A ৳25,000 commitment that
   exceeds the shared limit is refused; ৳20,000 inside it is accepted —
   atomically, serialised in PostgreSQL, so two distributors cannot both
   lock the same capacity in a race. We know of no local competitor whose
   core primitive is a *retailer-set, cross-distributor, privacy-preserving
   commitment budget*; competitors set credit limits *on* the customer.
   That inversion — the weaker party sets the limit, the stronger party
   cannot see it — is the product.
2. **Dispute-first, policy-enforced contact.** One server-side policy
   engine (`collectionPolicy()`, `lib/intelligence.ts`) gates queue, link
   minting, browser negotiation and the frozen auto-call path: no-contact
   never bypassed, open dispute = full hold, human-help = route to a
   person, quiet hours 20:00–09:00 Asia/Dhaka, ≤3 attempts/7 days, 48h
   cooldown — each block explained with reason and reconsider time. Ethics
   as a single auditable function with tests, not as copy.
3. **Verified-money accounting.** Balances are derived, never typed over.
   Staff-reported cash is pending until owner confirmation; split
   allocation across invoices is append-only with per-line reversal;
   credit notes and write-offs reduce debt but are never counted as
   collections; commitment receipts and payment receipts are separate,
   code-verifiable artefacts. The close-out (v0.23.0) reconciles opening +
   new invoices − verified allocations − approved credits + reversals −
   write-offs and **shows the discrepancy** when it doesn't reconcile.
4. **Receivables intelligence that refuses to fabricate (v0.23.0).**
   Immutable daily snapshots (captured in one REPEATABLE READ transaction)
   power trend and ageing-movement views; missing days are gaps, labelled
   as gaps; period change is explained line-by-line from source records
   with any remainder labelled "unexplained from available records"
   (`explainChange()`). Snapshot change is explicitly *not* presented as
   collections. This is the anti-dashboard: every number carries its
   provenance or its uncertainty.
5. **Deterministic core, AI at the edges.** Amounts, dates and
   authorisations are decided by deterministic rules
   (`lib/browser-turns.ts`) with a spoken-style read-back (whole taka,
   weekday + absolute date, "a promise is not a payment") before recording.
   Groq `gpt-oss-120b` only phrases clarifying replies, `whisper-large-v3`
   transcribes optional voice, Tesseract OCRs khata photos behind a human
   uncertain-row gate. An AI payload allowlist (intent, amount, date,
   language, clarification kind) bounds what leaves the building. AI usage
   is metered from provider-reported tokens/audio seconds; unknown cost is
   shown as unknown, never zero.

## 3. Supporting engineering that makes the above credible

- **Stack:** Next.js 15 + React 19 + TypeScript modular monolith (financial
  rules in `lib/`, routes in `app/`), PostgreSQL 16 via `pg`, versioned
  migrations 0001–0025 (0021–0023 additive, 0024 trigger-only; rollback = restore from backup,
  `down()` refuses). Docker; Render Blueprint + Neon for the demo.
- **Roles & isolation:** owner / accountant / staff / SR (route-scoped
  phone workspace at `/sr`); workspace isolation proven in tests;
  self-service registration with server-enforced trial caps (30 days /
  20 shops / 100 invoices / 20 AI per month) and approval-gated AI/payment
  features with audited platform-admin actions.
- **Retailer access:** signed single-use 24-hour links (copy/QR/WhatsApp);
  phone number alone confers nothing; Bangla-default portal, Bangla digits
  and number words.
- **Portability:** complete workspace export with SHA-256 manifest
  (secrets excluded by construction), ledger CSV export, close-out
  CSV/JSON. Guided onboarding derives its checklist from real records, not
  a scripted tour.
- **Verification:** suite 1,116 tests, 1,116 passed / 0 failed / 0 skipped
  in GitHub Actions run #176; typecheck + production build clean, browser-interactions and cash-review workflows passed; browser checks on real
  pages at 360px/1280px, CI on every push/PR. Locally measured: pages
  render <1.9s at 2,500 shops / 50,000 invoices (single host; disputes and
  queue pages are the heavy ones, ~1.8s/9.5MB and ~1.2s/1.2MB — named in
  known-limitations, not hidden). Not tested beyond 50k invoices/workspace
  or multi-process.

## 4. Differentiation summary

| Dimension | Typical dues/ERP tool | DueMate |
|---|---|---|
| Limit-setting | Distributor sets customer credit limit / score | Retailer sets own weekly capacity; invisible, consent-shared |
| Promise handling | Record promise date from call/keypress | Capacity-checked lock + read-back + fresh confirmation on change |
| Collection pressure | More reminders/calls = feature | Policy engine blocks contact (dispute, no-contact, quiet hours, frequency) |
| Money truth | Payment recorded = balance down | Owner-verified allocation only; credits/write-offs ≠ collections |
| Reporting | Ageing snapshot, totals | Immutable snapshots, explained change, discrepancy shown, gaps labelled |
| AI role | AI calls/decides/scores | Deterministic decisions; model phrases/transcribes only; payload allowlist |
| Retailer burden | App/account/SMS | No-install one-time link, Bangla-first |
| Exit | Export if offered | Full workspace export + SHA-256 manifest; expiry never deletes data |

## 5. What is *not* innovative here (and what we still owe)

The stack is conventional; ageing bands, CSV import, QR links and OCR are
table stakes. There is no novel model, no proprietary dataset, and no
measured accuracy claim — the AI safety set is synthetic and AI-written.
The open debts are the ones that would turn mechanism into evidence; the current interview, pilot, Bangla, security and NRB protocols are linked in the [evidence-closure pack](../CONGRESS/evidence-closure/README.md): a
permissioned pilot, native-speaker Bangla review with a held-out
evaluation, external security audit, live bKash merchant settlement
(today sandbox), dependable paid hosting (today free demo-grade), and an
offline-capable SR workspace. Innovation without those is a well-built
hypothesis; we present it as exactly that.
