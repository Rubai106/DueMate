# DueMate — One-Page Summary

**Team SCREWERS · FinSphere → SME CAPITAL ENGINE · International AI Builders Congress 2026**
**Status: v0.12.3 · Working prototype, seeded demo data only — not production-ready.**
*This is a leave-behind for the live final (26 December 2026, DIU Ashulia: 1 min setup + 3 min pitch + 1 min scoring). The final round requires a live pitch, not a second video or summary. Verified 3 December 2026: 514 automated tests passing, typecheck and production build clean, all seven pitch acts re-verified live against a production build on a throwaway seeded database (the server-side voice pipeline is verified — speech-to-text, conversation markers, refusal handling, and the spoken reply; the browser microphone in a real browser still needs a live check on the team's own machine).*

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
3. **Retailer balance confirmation** — the retailer confirms the amount over a signed one-time link; no phone number is ever treated as identity. The link works once and lasts 24 hours.
4. **Consent-based Bangla AI follow-up** — an AI voice conversation in Bangla, with repeat-back confirmation of the amount and date. Every greeting says the caller is DueMate's automated assistant.
5. **Verified payment reconciliation** — cash (staff-recorded, owner-confirmed), bKash sandbox, or simulated card; every payment is matched to its invoice.
6. **PromiseProof** — every kept promise produces a receipt with a public verification page.
7. **Responsible AI and human escalation** — disputes pause collection; saying "don't call me again" stops calls on every channel; a person can always take over.

## The differentiating mechanism

- **Cross-distributor Promise Lock.** One retailer's weekly payment capacity is shared across distributors: a promise locks capacity everywhere, so two distributors cannot both collect the same week's cash. The cap number itself is never shown to any distributor — a refused promise carries no cap, locked-total, or room figure.
- **Two-Way Promises.** Delivery delays shift the promise date and the invoice due date together — never one without the other.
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

## Technical standing (verified 3 December 2026)

Next.js + TypeScript + SQLite, 514 automated tests passing, typecheck and production build clean. Money-route authorisation, tenant isolation, rate limiting, and the dispute/permission call gates were re-verified live against a production build (permission off → call refused; disputed invoice → call refused; unconfigured phone provider → clean refusal, never a pretend call). The server-side voice pipeline was verified live: Bangla speech-to-text, conversation markers (promise/dispute), the greeting disclosure, the spoken reply returning real audio, and a mis-heard refusal ending the call. **Not yet verified:** a live phone call (no provider account; the Android/Asterisk gateway is designed and documented but not built, pending a phone proof-of-concept), a real bKash payment, the browser microphone in a real browser, and the live demo deployment (currently suspended — no public URL at the time of writing). The Postgres migration is planned but not started (held: it needs the team's Neon account, and it adds cutover risk before the final).

## Business

Planned model: monthly subscription for distributors plus usage-based AI call charges. Pricing is not yet set; no pilot, customer, or measured result exists yet, so no impact numbers are claimed. The next step is a small permissioned pilot with 1–2 distributors to measure payment-matching accuracy, follow-up time saved, and promise-keeping rates before any price is fixed.

## Global scalability

The trade-credit problem exists wherever small retailers buy on credit. Currency, language, repayment schedules, and phone providers are the configurable seams; the capacity-lock, dispute gate, and receipt mechanisms are market-independent. International expansion follows a working Bangladesh pilot — it does not precede it.

## Internal self-assessment (not a Congress score)

Against the Congress page's published six criteria (Innovation 20, Technical Execution 20, Business Model + Global Readiness 20, Real-World Impact + Ethical AI Compliance 20, Scalability + NRB Collaboration 10, Presentation 10), the team's own honest reading is roughly 59 out of 100. That is an internal planning figure, not a judges' score: the product is strongest on its mechanism and technical gates, and weakest on the things only the real world can prove — no pilot, no measured results, no real call, no live deployment yet.

## What still needs doing

Phone proof-of-concept on the team's handset, then gateway integration; a permissioned pilot with real distributors; a live deployment; measured results; the Postgres decision. Nothing in this summary claims any of those as done.
