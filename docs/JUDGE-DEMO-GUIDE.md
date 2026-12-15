# DueMate — Judge Demo Guide

*Congress 2026 · Team SCREWERS · FinSphere. Final format: 1 min transition +
3 min pitch + 1 min scoring, plus a one-hour live build. This guide covers a
**3-minute pitch demo** and a **5-minute extended demo** (for the build hour,
Q&A, or video). Written 14 December 2026.*

> **Read this first — version truth.** Current release is **v0.23.15**
> (final polish on the v0.23.11 UI/UX alignment audit and the
> v0.23.10 simplification pass). The public demo
> https://duemate-5gbr.onrender.com serves the last deployed release on
> free, demo-grade hosting (sleeps after ~15 idle minutes, ~1 minute to
> wake — **open it before the session starts** and confirm which release
> it is serving). That includes the v0.23.0 surfaces (snapshots, policy
> engine, plans/usage, close-out, workspace export, onboarding), v0.23.1
> (evidence timeline, partner API + signed webhooks, funnel events) and
> the v0.23.2/v0.23.3 audit and hardening passes; demo them from the
> live site once deployed, otherwise from a local v0.23.15 build — do
> not claim the live demo is v0.23.15 until its deployed release is
> confirmed. Suite 1,135 tests, 1,135 passed / 0 failed / 0 skipped locally
> (CI skips 2 where Tesseract/network fixtures are absent); migrations through 0028. All demo data is synthetic. There is no pilot,
> no customer, no live bKash (sandbox only), and no automated calling —
> say so before a judge has to ask. The five human-evidence protocols are
> in the [evidence-closure pack](../CONGRESS/evidence-closure/README.md);
> none of those activities is being presented as completed.

## 1. The 3-minute pitch demo (timed)

**0:00–0:30 — Problem + who.** "Bangladeshi FMCG distributors sell to small
shops on credit and chase overdue invoices by phone and paper khata. Both
sides hang up remembering different amounts; part-payments go unrecorded.
DueMate gives distributor, staff and retailer one shared, checkable record.
The retailer needs no app and no account — just a private one-time link."
*(Screen: dashboard ageing — outstanding, promised, disputed, pending kept
separate.)*

**0:30–1:30 — The retailer moment (core).** Open the retailer link
(Bangla-default). Retailer checks a ৳30,000 invoice, confirms the balance.
Then the Promise Lock beat: on a second distributor's invoice, a ৳25,000
commitment is **refused** — it exceeds the weekly capacity the retailer set
for themselves, shared across distributors by consent; staff never see the
figure. ৳20,000 inside the limit is accepted, after a read-back in whole
taka with weekday + absolute date: *"This is a promise, not a payment."*
Say explicitly: "The limit is set by the weaker party, invisible to the
stronger party, and cannot be probed — there is no offer list."

**1:30–2:15 — Verified money.** Collector reports cash → it sits **pending**;
balance does not move. Owner confirms → allocation lands, balance drops,
receipt verifiable by code. "Promises, credit notes and write-offs never
count as collections. Only verified money does."

**2:15–2:45 — The refusal.** Retailer declines further contact / raises a
dispute → next contact attempt is **blocked by the policy engine**, with the
reason and reconsider time shown in the queue. "Dispute-first, quiet hours,
frequency caps, no-contact never bypassed — enforced server-side on every
surface, including link minting."

**2:45–3:00 — Honest close.** "No pilot yet, price not set, bKash sandbox,
no auto-calling by decision. Next: follow the [evidence-closure plan](../CONGRESS/evidence-closure/README.md): distributor interviews with numeric price questions, a permissioned pilot, independent Bangla review, external security assessment and an attributable NRB contribution. The code,
tests and limitations are all inspectable." *(Screen: README limitations /
known-limitations.)*

**If something breaks live:** switch to the recorded walkthrough / screenshots
and narrate the same beats; do not debug on stage. If the demo is asleep,
the wake minute is why you opened it early.

## 2. The 5-minute extended demo (adds, in order)

1. **Registration + trial + approval gate (45s).** Register a trial
   workspace (30 days / 20 shops / 100 invoices, enforced server-side);
   show AI negotiation and payment links locked until platform-admin
   approval with a recorded verification. "A dues tool must not be
   instantly weaponisable."
2. **Import + khata OCR gate (45s).** Excel/CSV import with Bangla/English
   column mapping and per-row outcomes; handwritten khata photo OCR blocked
   until every uncertain row is human-checked.
3. **Receivables intelligence, v0.23.0, live since v0.23.1 (45s).** Immutable daily
   snapshots, trend + ageing movement, explained change with any remainder
   labelled unexplained, gaps shown as gaps. "Snapshot change is not
   collections — the page says so."
4. **Close-out + export (30s).** Period close-out reconciles opening →
   closing and shows the discrepancy; workspace export downloads with a
   SHA-256 manifest, secrets excluded. "No lock-in; expiry never deletes
   data."
5. **Plans/usage + ROI simulator (15s).** Entitlement states, metered AI
   usage with unknown cost shown as unknown, ROI captioned
   assumption-based. "Pricing not yet set — the UI literally says that."

## 3. Architecture in plain language

One Next.js 15 + React 19 + TypeScript application (modular monolith):
financial rules in `lib/`, pages/API routes in `app/`. PostgreSQL 16 holds
everything; balances are **derived** from invoice/allocation records, never
stored as editable totals; commitments and payments are serialised in
database transactions so capacity can't be double-locked in a race;
historical corrections are append-only. Versioned migrations 0001–0025;
rollback means restoring a backup, never running `down()` on production
data. Roles: owner, accountant, staff, SR (route-scoped phone workspace),
platform admin (audited). Retailer links are signed, single-use, 24-hour.
Demo hosting: Render free tier + Neon PostgreSQL, health at
`/api/health/ready` — demo-grade, sleeps when idle; dependable hosting is
an open item, not a claim. Locally measured <1.9s page renders at 2,500
shops / 50,000 invoices; not tested beyond that or multi-process.

## 4. AI: input → process → output

| Stage | What happens | What never happens |
|---|---|---|
| **Input** | Retailer/staff typed proposal, refusal, dispute, human-help request (Bangla/English, Bangla digits & number words); optional browser voice; khata photo | Phone number alone never authenticates; capacity figure never enters any prompt |
| **Process** | Deterministic rules (`lib/browser-turns.ts`) interpret intent and decide; policy engine (`collectionPolicy()`) gates contact; PostgreSQL serialises the commitment against capacity. Groq `whisper-large-v3` transcribes voice; Groq `gpt-oss-120b` phrases clarifying replies; Tesseract OCRs locally behind a human gate. External payload allowlist: intent, amount, date, language, clarification kind only | The model never decides an amount, date or authorisation; no credit scoring; no automated outbound calls (telephony frozen/off) |
| **Output** | Read-back (whole taka, weekday + absolute date, "promise ≠ payment") → fresh confirmation → commitment/payment receipt verifiable by code; blocked actions explained with reason + reconsider time; AI decision traces + metered usage recorded | A promise is never reported as a collection; unknown AI cost/accuracy never shown as zero/claimed |

Retailer voice audio goes to Groq (US) for transcription; the chat model
receives amounts, dates and scrubbed conversation text only (never shop
name, invoice number or phone), structured fields pass the `aiPayload`
allowlist, and reply text goes to gTTS — disclosed in consent copy
(version 2026-12-12). AI safety tests use an AI-written synthetic set: regression
evidence only, no real-conversation accuracy claim.

## 5. Likely judge Q&A — grounded answers

- **"Is this live with customers?"** No. Live demo (current release v0.23.15;
  the demo serves the last deployed release, free hosting,
  synthetic data). No pilot,
  interviews, or willingness-to-pay evidence yet.
- **"How is this different from KarbarX / Hishab / khata apps?"** They
  already do Bangla auto-calls, promise dates, ageing and reminders — we
  claim none of that. Our primitive is retailer-set, consent-shared,
  staff-invisible capacity + dispute-first policy enforcement +
  verified-money evidence. See
  [INNOVATION-AND-DIFFERENTIATION.md](INNOVATION-AND-DIFFERENTIATION.md).
- **"Why no automated calling, if competitors have it?"** Deliberate.
  Telephony code is frozen/off. Ringing shopkeepers at scale is the harm
  surface; we won't enable it without consent infrastructure and pilot
  evidence. Same reason there's no credit score — ever.
- **"What's the market size / price?"** We publish no TAM: public FMCG
  estimates conflict by an order of magnitude by definition (see
  [BUSINESS-MODEL-AND-MARKET-CASE.md](BUSINESS-MODEL-AND-MARKET-CASE.md)).
  Price is literally "not yet set" in the UI; trial + entitlement/metering
  machinery exists so a pilot can price it from evidence. Competitor list
  prices (KarbarX from ৳1,500/mo; Hishab from ৳4,990/yr) are context, not
  our WTP.
- **"Does bKash work?"** Sandbox reconciliation only. Live merchant
  settlement not demonstrated; owner-confirmed cash is the settlement flow.
- **"Can staff see or game the retailer's capacity?"** No figure is shown,
  prompted, or inferable from offers (none exist); yes/no + reason only;
  sharing across distributors is consent- and invitation-based.
- **"What if the retailer disputes or says stop?"** Collection pauses
  (dispute) or stops (no-contact, never bypassed); queue shows reason,
  reconsider condition, human-review flag.
- **"Bangla quality?"** Bangla retailer portal, digits/number words, EN toggle; staff dashboard English, Bangla draft unreviewed — no native-speaker accuracy claim
  — and no native-speaker review yet. It's on the owed list, in the docs.
- **"Security?"** Signed single-use links, workspace isolation, audited
  admin, approval-gated AI features, payload allowlist, secret-free
  exports — and no external security audit yet. Signup numbers unverified
  (no SMS/OTP).
- **"NRB / global?"** No NRB collaborator and no non-Bangladesh evidence.
  Design is portable, localisation is not; we claim inspectability and
  no-lock-in exports, not traction abroad.
- **"Test evidence?"** Suite 1,135 tests, 1,135 passed / 0 failed / 0 skipped
  locally (CI skips 2 where Tesseract/network fixtures are absent),
  typecheck + production build clean, browser checks at 360/1280px, CI per
  push/PR. Synthetic fixtures only.
- **"What do you do in the live-build hour?"** Whatever judges ask within
  the codebase — e.g. a policy parameter, an export field, a Bangla string
  fix — then run the suite and show the result, including failures.

## 6. Pre-flight checklist

- [ ] Open https://duemate-5gbr.onrender.com early; confirm awake + health.
- [ ] Live demo awake with seeded synthetic demo data (current release
      v0.23.15; confirm which release the demo is actually serving)
      (৳30,000 confirm / ৳25,000 refused / ৳20,000 accepted staged);
      local build + recorded walkthrough as fallback only.
- [ ] Retailer link minted fresh (<24h, single-use — mint a spare).
- [ ] Recorded walkthrough + screenshots offline as fallback.
- [ ] Government photo ID, registration ID, laptop + charger, slide deck.
- [ ] Limitations page open in a tab — volunteering limits beats being
      caught by them.
