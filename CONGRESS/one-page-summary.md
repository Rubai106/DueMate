# DueMate — One-Page Summary

**Team SCREWERS · FinSphere → SME CAPITAL ENGINE · International AI Builders Congress 2026**
**Status: v0.17.0 · Working prototype, seeded demo data only — not production-ready.**
*This is a leave-behind for the live final (26 December 2026, DIU Ashulia: 1 min transition + 3 min pitch + 1 min scoring). The final round requires a live pitch, not a second video or summary. Verified 9 December 2026: 797 automated tests passing (1 skipped, 2 environmental failures), typecheck and production build clean; the SQLite → Postgres migration is done (v0.18.0, verified against live Neon Postgres 16) and the full seven-act pitch sequence was re-verified live the same day (queue → retailer confirm → Bangla AI negotiation → Lock refusal 409 / alternative 201 → receipt verification → cash settlement, outstanding ৳38,200 → ৳8,200). The server-side voice pipeline is verified — speech-to-text, conversation markers, refusal handling, and the spoken reply; the browser microphone in a real browser still needs a live check on the team's own machine.*

**Submission (Verified 8 December 2026 on the official Congress page):** Team SCREWERS has qualified for the Congress Day round (portal announcement, 24 Nov 2026 — the finalist list is alphabetical and unranked; no rank is claimed). Submission 77% complete. Update window 7–15 December, team-leader-only edit via the portal. Final Submission deadline 24 December 24:00 BST; the YouTube demo video (3 minutes or less) is mandatory for the Final — without it the submission is Incomplete. Judging: six criteria — Innovation 20, Technical Execution 20, Business Model + Global Readiness 20, Real-World Impact + Ethical AI Compliance 20, Scalability + NRB Collaboration 10, Presentation 10. Final day: morning pre-judging 9:00–11:00, arrive by 07:15 with government photo ID, registration ID, laptop + charger, slide deck.

## The problem

Across Bangladesh, distributors supply small retailers on short-term trade credit and then chase the money by hand: phone calls, notebooks, remembered promises. Retailers promise dates and amounts their weekly cash flow cannot support, so promises break, records drift, and nobody can prove what was agreed. The work is slow, inconsistent, and unrecorded.

## Who it is for

Small and mid-sized FMCG distributors who sell to neighbourhood retailers on credit, and the retailers who owe them. The distributor pays; the retailer uses it free.

## Why existing tools fall short

Accounting tools record invoices but do not resolve them. Existing Bangla auto-call products (notably KarbarX, live with paying customers) place calls and record promises and score customers out of 100 — but a call and a score do not make a promise realistic, verifiable, or fair. DueMate does not score retailers and refuses credit scoring by design.

## What DueMate does

DueMate turns outstanding invoices into realistic, verifiable repayment commitments:

1. **Smart record import** — paper khata (OCR) or CSV, confirmed row by row; a duplicate is skipped with its reason, an impossible date is rejected with its reason, and a failed batch saves nothing partial.
2. **Intelligent prioritisation** — the call queue orders unpaid invoices by urgency (overdue and due-soon first); a disputed invoice is held back.
3. **Retailer balance confirmation** — the retailer confirms the amount over a signed one-time link; retailer identity is the canonical phone number — two shops sharing one number share one weekly cap, and a reassigned number inherits the old retailer's locked promises. The link works once and lasts 24 hours.
4. **Consent-based Bangla AI follow-up** — an AI voice conversation in Bangla, with repeat-back confirmation of the amount and date. Every greeting says the caller is DueMate's automated assistant.
5. **Verified payment reconciliation** — cash (staff-recorded, owner-confirmed), bKash sandbox, or simulated card; every payment is matched to its invoice.
6. **PromiseProof** — every kept promise produces a receipt with a public verification page.
7. **Responsible AI and human escalation** — disputes pause collection; saying "don't call me again" stops calls on every channel; a person can always take over.

## The differentiating mechanism

- **Cross-distributor Promise Lock.** One retailer's weekly payment capacity is shared across distributors: a promise locks capacity everywhere, so two distributors cannot both collect the same week's cash. The cap number itself is never shown to any distributor — a refused promise carries no cap, locked-total, or room figure. Honest limit: which options appear (pay in full / partial / instalments) depends on the room, so the option set can reveal the room by presence or absence — no figure ever appears. See DEPLOY.md, "Cap privacy".
- **Promise expiry.** A LOCKED promise whose date passes unpaid expires and counts as broken for queue trust — shown distinctly as "Expired — date passed, unpaid", excluded from Promised/Attention, and re-lock is allowed. Settlement after expiry still closes the promise. A disputed invoice's promise does not expire.
- **Two-Way Promises.** Delivery delays shift the promise date and the invoice due date together — never one without the other. Dispute open/resolve and delivery shifts are now single atomic transactions: the dispute row and the invoice status, or the promise date and the due date, can no longer disagree.
- **Dispute-First Gate.** A disputed invoice cannot be called or confirmed until the dispute is resolved.
- **PromiseProof.** Receipts are verifiable by anyone, with no score attached to any retailer. (The staff call queue orders invoices by urgency and shows a queue position — a work list the retailer never sees, not a retailer score.)

## How the AI works — and what it cannot do

Speech-to-text (Groq whisper-large-v3), conversation (openai/gpt-oss-120b), speech synthesis (gTTS), khata OCR (Tesseract). The AI talks; deterministic backend code decides. The AI cannot change a balance, confirm a payment, invent an amount, create a promise without backend validation, override a dispute, ignore consent, or bypass the weekly capacity cap. An excessive promise is rejected by the server and the retailer is told why in plain words. Consent is checked before every call; saying "আর ফোন করবেন না" revokes calling permission everywhere, including mid-conversation in the browser call — and the check now tolerates speech recognition slightly mis-hearing the words, so a mis-heard refusal still stops the call. Call audio goes to Groq for transcription and conversation; reply audio is generated via Google's text-to-speech service. Call transcripts are kept for 90 days and then deleted automatically, and a retailer can delete their own call records sooner from their page. The Bangla wording of the AI disclosure has not yet been checked by a native speaker.

## What changed since v0.12.0

- **Demo entry:** the login page offers "Explore the demo as demo-staff-d1" — only on demo/seeded deployments, never on real data.
- **Landing:** the front page now states the proposition in one sentence and shows a real receipt (DM-1042) instead of a made-up payout card.
- **AI disclosure:** every call greeting identifies the caller as DueMate's automated assistant, in Bangla, and a privacy note (Groq US, Google speech, logs up to 30 days) is on the retailer page, the demo call screen, and the README.
- **Retention:** the 90-day deletion job above, plus retailer self-erasure.
- **Demo centrepiece:** the cross-distributor Lock refusal is staged and verified live (Distributor 2 attempts ৳25,000 → refused 409 with no cap figure shown → ৳20,000 locks; locked total reaches the cap exactly). Runbook: `CONGRESS/lock-refusal-demo.md`.
- **Rehearsal:** a timed 3-minute pitch script with the refusal at the centre. Script: `CONGRESS/pitch-rehearsal.md`.

## What changed in v0.12.3

- **Voice reply fixed:** the spoken reply now returns real audio — the speech tool runs through the Python interpreter, so it works from a fresh clone (verified live: real MP3 returned by the call route).
- **Stop phrase made noise-tolerant:** a refusal the speech recogniser slightly mis-hears still ends the call (verified live: the mis-heard refusal stops the call and revokes permission).

## What changed in v0.17.0 (8 December 2026)

- **Promise expiry (F-01):** an overdue promise counts as broken for queue trust, shown distinctly, re-lock allowed; settlement after expiry still closes it.
- **AI reliability (F-02):** the conversation and transcription calls now time out (30 s / 60 s) instead of hanging a call.
- **OCR hardening (F-04):** khata uploads are capped at 10 MB, the scanner runs with a timeout, and its temporary file is always removed.
- **Bangla understanding (F-05/F-06):** colloquial refusals ("আর ফোন কইরেন না", "আমাকে আর বিরক্ত করবেন না") stop the call, a denied refusal ("কল করবেন না বলিনি") no longer revokes by mistake, and সাড়ে / আড়াই / দেড় amounts ("সাড়ে পাঁচ হাজার" = 5,500) are understood.
- **Prompt injection (F-07):** shop names and invoice numbers are quoted as ledger data in the AI prompt, never as instructions.
- **Phone identity (F-08):** retailer identity is the canonical phone number — documented in README/DEPLOY.md, and creating a shop with a number another shop already uses now shows a warning, never a block.
- **Transactional disputes and shifts (F-12):** dispute open/resolve and delivery shifts are single atomic transactions.
- **Cap oracle (F-09):** the option set leaking the room by presence or absence is accepted and documented honestly (README/DEPLOY.md); no figure ever appears.
- **Congress docs (F-10):** this summary, the video plan, the rehearsal script, the lock-refusal runbook, and the gateway checklist are refreshed to v0.17.0 — including the final-day dates warning: the runbook's 12/14 Dec dates go stale on 26 Dec (the seed's 12 Dec promise is expired by then), so the centrepiece must be re-staged in the final week.

## Technical standing (verified 8 December 2026)

Next.js + TypeScript + Postgres (v0.18.0 — the SQLite → Postgres migration is done and the full suite was green against live Postgres, twice in a row), 800 automated tests (797 passing, 1 skipped, 2 environmental failures), typecheck and production build clean. Money-route authorisation, tenant isolation, rate limiting, and the dispute/permission call gates were re-verified live against a production build (permission off → call refused; disputed invoice → call refused; unconfigured phone provider → clean refusal, never a pretend call). The server-side voice pipeline was verified live: Bangla speech-to-text, conversation markers (promise/dispute), the greeting disclosure, the spoken reply returning real audio, and a mis-heard refusal ending the call. The v0.17.0 items were each verified live on a throwaway seeded database: the Lock refusal (400 control / 409 cap with no figure / 201 alternative), the dispute round-trip (OPEN → DISPUTED → OPEN), the delivery shift moving promise date and invoice due date together, the duplicate-phone warning, and the options endpoint returning no cap figure. **Not yet verified:** a live phone call (no provider account; the Android/Asterisk gateway is designed and documented but not built, pending a phone proof-of-concept — the proof-of-concept itself has not run yet), a real bKash payment, the browser microphone in a real browser, and the live demo deployment (currently suspended — no public URL at the time of writing). The Postgres migration is done (v0.18.0, verified against live Neon Postgres 16): the data layer is a `pg` Pool with versioned migrations, per-file test schemas, and four new concurrency tests (one lock admitted under parallel lock attempts, one retailer-link consume, one same-key cash payment, one duplicate bKash callback).

## Business

Planned model: monthly subscription for distributors plus usage-based AI call charges. Pricing is not yet set; no pilot, customer, or measured result exists yet, so no impact numbers are claimed. The next step is a small permissioned pilot with 1–2 distributors to measure payment-matching accuracy, follow-up time saved, and promise-keeping rates before any price is fixed.

## Global scalability

The trade-credit problem exists wherever small retailers buy on credit. Currency, language, repayment schedules, and phone providers are the configurable seams; the capacity-lock, dispute gate, and receipt mechanisms are market-independent. International expansion follows a working Bangladesh pilot — it does not precede it.

## Internal self-assessment (not a Congress score)

Against the Congress page's published six criteria (Innovation 20, Technical Execution 20, Business Model + Global Readiness 20, Real-World Impact + Ethical AI Compliance 20, Scalability + NRB Collaboration 10, Presentation 10), the team's own honest reading is roughly 59 out of 100 — last derived 3 December 2026 and not re-derived for v0.17.0 (the v0.17.0 changes are correctness and disclosure fixes, not new evidence). That is an internal planning figure, not a judges' score: the product is strongest on its mechanism and technical gates, and weakest on the things only the real world can prove — no pilot, no measured results, no real call, no live deployment yet.

## What still needs doing

Phone proof-of-concept on the team's handset, then gateway integration; a permissioned pilot with real distributors; a live deployment; measured results; the Postgres decision. Nothing in this summary claims any of those as done.
