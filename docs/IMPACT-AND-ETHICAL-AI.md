# DueMate — Impact and Ethical AI

*Congress 2026 · Team SCREWERS · FinSphere. Current release v0.23.15
(final polish on the v0.23.11 UI/UX alignment audit / v0.23.10
simplification pass; public demo https://duemate-5gbr.onrender.com
serves the last deployed release, which may lag v0.23.15 until
deployed and verified, free demo-grade hosting). Originally written 14 December 2026
against v0.23.0; privacy disclosures below reflect the current
code (identifier scrubbing v0.23.3, exact-name TTS scrub v0.23.4).
Maps to: Impact + Ethics (20), Innovation (20).*

> **Honest limits, up front.** No real-customer pilot, no interviews, no
> measured impact, no native-speaker review of the Bangla, no external
> security audit, no NRB collaborator. bKash is sandbox-only. There is no
> automated outbound calling. Impact below is therefore stated as
> *mechanisms with measurable KPIs*, never as achieved outcomes. AI safety
> testing so far uses an AI-written synthetic set — useful for regression,
> not evidence about real retailer conversations, and no AI accuracy figure
> is claimed anywhere in this project.

## 1. The harm this design is built to prevent

Trade credit between a distributor and a small retailer is a power-asymmetric
relationship: the distributor controls future supply, the retailer often
cannot pay everything at once, and the current tooling — paper khata, memory,
repeated phone calls — produces disputes about what was even agreed. A
collection tool that optimises only for recovery would make this worse:
more pressure, at worse hours, on people who already said they cannot pay,
with a credit score attached. DueMate's ethical position is that **the
retailer's "no", "not yet", "that's wrong" and "stop contacting me" are
first-class inputs the system must obey**, and that a promise extracted
beyond someone's real capacity is worth less than a smaller promise kept.

## 2. Guardrails that are enforced in code, not promised in prose

**Deterministic decisions; the model never decides.** Typed proposals,
read-backs, refusals, disputes and human-help requests are interpreted by
deterministic rules (`lib/browser-turns.ts`). Groq `openai/gpt-oss-120b`
only phrases clarifying replies; Groq `whisper-large-v3` transcribes
optional browser voice; Tesseract OCR reads khata photos locally and every
uncertain row must be human-checked before import. The model never decides
an amount, a date, or an authorisation.

**Read-back before record.** Before anything is recorded, DueMate reads the
terms back in whole taka with an absolute date including its weekday, and
says explicitly: *"This is a promise, not a payment — your balance only
goes down when the distributor confirms the money was received"*
(`lib/readback.ts`). Changed terms need fresh confirmation. Amounts accept
Bangla digits and number words (সাড়ে, দেড়, লাখ); the retailer portal
defaults to Bangla with an English toggle. (Native-speaker review of this
wording is still outstanding — we say so in the product docs too.)

**Retailer-set capacity (Promise Lock).** A commitment is accepted only
within a weekly limit the retailer sets for themselves. It can be shared
across distributors only by the retailer's consent (`lib/capacity.ts`,
invitation-based, expiring tokens). Staff never see the figure, the AI
prompt never receives it, and there is no capacity-dependent offer list —
a proposal is answered yes/no with the reason when refused, so the limit
cannot be probed by binary search through offers. Equal phone numbers
confer no authority: a retailer's phone number alone never opens their
bills; access is a signed, single-use, 24-hour link.

**Dispute-first gate.** A retailer-raised dispute pauses collection until
resolved. Disputed and pending amounts are kept separate in ageing, never
blended into "overdue" to inflate pressure.

**Central collection-policy engine (v0.23.0).** One policy function
(`collectionPolicy()` in `lib/intelligence.ts`) is wired server-side into
the queue, retailer/SR link minting, browser negotiation and the (frozen)
auto-call path, so no surface can bypass it:

| Condition | Result |
|---|---|
| Explicit no-contact / consent withdrawn | Blocked — "never bypassed"; reconsider only if the retailer re-consents; human review |
| Open dispute | Blocked until dispute resolution; human review |
| Historical-review hold | Blocked until review decision; human review |
| Human help requested | Routed to a person, not automated follow-up |
| Quiet hours (default 20:00–09:00 Asia/Dhaka, minute-precise) | Blocked until quiet hours end |
| Frequency cap (default 3 attempts / 7 days) | Blocked until the window clears |
| Cooldown (default 48h between attempts) | Blocked, with time remaining shown |
| "Cannot pay now" / proposal declined | Not treated as consent withdrawal; respectful follow-up allowed *within the same limits* |

The queue explains every state — allowed / blocked / reason / when to
reconsider / human-review flag — so staff see *why*, not just a greyed
button. Contact history and AI decision traces are recorded.

**Consent is versioned and recorded.** Contact requires a recorded grant
with consent version and timestamp (`lib/consent.ts`); revoked, unknown or
unversioned consent blocks.

**What actually leaves the server for AI (v0.23.5).** Three separate
flows, disclosed in the README and consent copy (consent version
2026-12-12):

- **Speech-to-text (Groq Whisper, US):** when the retailer uses browser
  voice, their **voice audio** is sent to Groq for transcription. Audio
  is the one flow that necessarily carries the retailer's own voice.
- **Reply drafting (Groq chat, US):** the chat model receives **amounts,
  dates and scrubbed conversation text only**. The **shop name, invoice
  number and phone number are never sent** to Groq chat, and neither are
  the retailer's capacity figure or balance history. Structured fields
  pass an **AI payload allowlist** (`aiPayload()` in
  `lib/intelligence.ts`) that permits exactly five fields — intent,
  amount, date, language, clarification kind — and drops everything else
  by construction, so a new caller cannot widen the payload by accident.
- **Text-to-speech (gTTS):** the **reply text** DueMate is about to speak
  is sent to Google TTS to synthesise audio. It contains the same
  amounts/dates the retailer is being read back, and no shop name,
  invoice number or phone number.

AI decision traces record the intent, policy result and a source hash —
not the raw conversation — and provider usage is metered without storing
prompt content. The deterministic interpreter, not any of these models,
decides every amount, date and authorisation.

**No credit scoring, no money holding.** DueMate does not score
creditworthiness (a deliberate, permanent exclusion — the team files under
FinSphere → SME Capital Engine, not credit scoring), does not hold money,
and never counts a promise, a credit note, or a write-off as money
received. Cash counts only when the owner confirms it; allocations are
append-only and reversible per line; commitment and payment receipts are
separately verifiable by code. Historical corrections are append-only —
the past is annotated, not rewritten.

**Anti-abuse gate on the distributor side.** Anyone can register a trial
workspace and do bookkeeping, but AI negotiation and payment links unlock
only after platform-admin approval with a recorded verification; workspaces
can be suspended, and platform-admin grants are audited. A dues tool must
not be instantly weaponisable against arbitrary phone numbers. Signup
mobile numbers are unverified until the team confirms them (no SMS/OTP
exists today — stated, not hidden).

**Data dignity.** Expiry/downgrade never deletes data; the complete
workspace export (v0.23.0, completed in v0.23.3 to cover every tenant
financial and audit table — allocations, reversals, credit-note events,
confirmations, invoice events, AI decision traces, consent and contact
history) carries a SHA-256 manifest, a data dictionary with the
outstanding-reconstruction formula, and explicitly excludes password
hashes, session/token hashes, partner key hashes, webhook secrets,
provider credentials and other secrets. Receivables snapshots show gaps as gaps — "No earlier snapshot —
gaps are shown, never fabricated" — and unexplained change is labelled
unexplained rather than smoothed over.

## 3. Impact hypothesis and how it would be measured

Hypothesis: if both sides share one checkable record, commitments fit
inside self-declared capacity, and pressure stops on dispute/no-contact,
then distributors spend fewer staff-minutes per overdue invoice and
retailers keep more of the promises they make — without increased unwanted
contact. **None of this is measured yet.** Pilot KPIs, each against a
two-week pre-pilot baseline: staff minutes per overdue invoice; share of
balances confirmed by the retailer; commitments kept with *verified* money
(not promises made); disputes raised and time-to-resolution; unwanted
contact events (target zero, and any occurrence is a defect, not a metric
to optimise). Negative indicators we will also report: retailer opt-outs,
dispute rate rising (which may mean the ledger was wrong, a finding, not a
failure to hide), and capacity refusals (evidence the lock is working).

## 4. Inclusion

Retailer side needs no app, no account, no smartphone literacy beyond
opening a link — relevant where BBS (Jul–Sep 2025) finds only 48.9% of
individuals personally use the internet. Bangla retailer journey with English toggle (staff dashboard primarily English; Bangla copy draft, not independently reviewed);
SRs (sales representatives) get a phone workspace scoped to only their
route shops. Known inclusion gaps: no offline mode for the SR workspace
(retries are safe, but a connection is required), no SMS/USSD channel, no
automated calls (frozen by decision, see below), and Bangla wording not yet
native-speaker reviewed.

## 5. Decisions we made against our own feature list

- **Automated outbound calling: frozen and off.** Telephony code exists but
  dispatch is refused unless explicitly enabled, and it is not part of this
  submission. A tool that can ring a shopkeeper in Bangla at scale is
  exactly the harm surface §1 describes; we will not enable it without
  consent infrastructure and pilot evidence we do not yet have. Competitors
  do offer Bangla auto-calls; we accept that disadvantage deliberately.
- **No credit score, ever** — even though scoring is the obvious monetisable
  by-product of this data. Scoring the weaker party from data collected
  under a collection relationship would break the trust the capacity signal
  depends on.
- **No live bKash claim.** Sandbox reconciliation only; owner-confirmed
  cash is the settlement flow. We do not present sandbox success as live
  merchant settlement.
- **Unknowns stay unknown.** AI cost with no rate card, snapshot gaps,
  unexplained balance change, unmeasured accuracy — all labelled, never
  zero-filled or smoothed.

## 6. What would change our minds / open ethical work

Native-speaker review and a held-out Bangla evaluation set built from real
(consented) retailer language; external security assessment; a published
data-retention and deletion policy tested against the export/delete paths;
pilot evidence on whether capacity-sharing across distributors helps
retailers or quietly becomes a de facto shared blacklist — if the latter,
it gets removed. That last risk is real and we name it here so judges can
hold us to it.

Execution protocols for the independent Bangla evaluation, permissioned
pilot and external application-security assessment are in the
[evidence-closure pack](../CONGRESS/evidence-closure/README.md). None has
been completed; the existing synthetic set remains regression evidence only.
