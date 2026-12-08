# DueMate — Demo Video Plan (3 minutes)

**Status: BACKUP ASSET. The Congress final on 26 December 2026 (DIU Ashulia) is a LIVE in-person pitch — 1 min transition + 3 min pitch + 1 min scoring. There is no second video or summary as a final deliverable. This plan exists so the team has a recorded walkthrough if a screen, network, or phone fails on stage, and as a leave-behind link. The live demo sequence below is the same material, rehearsed for the stage. The stage version is the timed script in `CONGRESS/pitch-rehearsal.md` (v0.17.0); this plan is the recording version of the same beats. This recording is also the mandatory YouTube demo video (3 minutes or less) for the Final Submission — deadline 24 December 24:00 BST; without it the submission is Incomplete.**

**Honesty rules for every frame:** never present a simulated call as a real phone call. Browser voice is labelled "browser call" on screen and in voiceover. The cellular gateway appears ONLY if the phone proof-of-concept has passed and the integration is built — at the time of writing it has not, so the video shows the browser call honestly as a browser-based prototype. No pilot, price, or measured result is claimed anywhere. Seeded demo data is labelled as demo data wherever it appears. The call greeting identifies the caller as DueMate's automated assistant, in Bangla. Call transcripts are kept 90 days and then deleted; a retailer can delete them sooner.

## Shot list (3:00 total)

### 0:00–0:30 — The problem and the user
- **Visual:** a distributor's paper khata, then a phone full of missed follow-ups. One retailer shopfront.
- **Voiceover (≈45 words):** "A distributor in Dhaka supplies fifty shops on credit. Every week he chases the money by phone and notebook. Retailers promise what their cash flow cannot pay. Promises break, records drift, and nobody can prove what was agreed."
- **On screen:** "DueMate — trade-credit resolution for distributors." No other text.

### 0:30–0:55 — The approach, and why AI
- **Visual:** the seven-act flow as one line: Import → Prioritise → Confirm → Call → Reconcile → Receipt → Escalate.
- **Voiceover (≈40 words):** "DueMate turns unpaid invoices into realistic, verifiable promises. The AI talks to the retailer in Bangla — but deterministic code decides every amount, date, and lock. The AI can never invent a commitment."
- **On screen:** the three mechanisms, named once: Promise Lock, Dispute-First Gate, PromiseProof.

### 0:55–2:15 — Real product workflow (the core of the video)
Recorded on the local build with the pristine demo seed, in one continuous take per beat. No jump cuts inside a transaction.

1. **Import (0:55–1:10).** A khata page / CSV import: rows parsed, one duplicate skipped with its reason, one impossible date rejected with its reason. The batch saves.
2. **Prioritise (1:10–1:20).** The call queue: the most urgent invoice on top, the disputed one held back.
3. **Confirm (1:20–1:35).** The retailer opens the one-time link and confirms the balance. Caption: "Retailer identity is the phone number — the signed link opens the bills."
4. **Call (1:35–1:55).** The browser call, labelled on screen as **"Browser call — prototype"**. Bangla greeting — the greeting identifies the caller as DueMate's automated assistant — balance confirmation, negotiation. The retailer offers more than the weekly cap allows — the system refuses it in plain words — then agrees an amount inside the cap, and repeats it back.
5. **Lock refusal (1:55–2:10).** The centrepiece, staged per `CONGRESS/lock-refusal-demo.md`: Distributor 2 attempts ৳25,000 for Karim Traders → refused 409, "Exceeds the retailer's weekly cap", with no cap, locked-total, or room figure anywhere on screen — then ৳20,000 locks, and locked promises total ৳50,000, the cap exactly. Voiceover: "A cap every distributor can see is just a number. A cap nobody can see is a commitment device."
6. **Reconcile + receipt (2:10–2:25).** Staff records cash; the owner confirms; the invoice settles; the promise closes; a receipt appears and verifies on the public page (valid, then a guessed code failing).

### 2:25–2:40 — AI architecture and safeguards
- **Visual:** a simple diagram — voice → Whisper → GPT-OSS → gTTS, with a second box: "Deterministic backend validates every financial fact."
- **Voiceover (≈45 words):** "Speech, conversation, and voice run on Groq and Google's speech service. But no amount or date reaches the ledger without the backend checking it: capacity, disputes, consent, and tenant. Saying 'don't call me again' stops all calls, everywhere — even when the words are slightly mis-heard. Call records are kept 90 days, then deleted — and the retailer can delete them sooner."
- **On screen:** "No credit score. No shaming." (PromiseProof is positive-only by design — the receipt carries no score — while the staff call queue is separately ordered by overdue, size and history, with a plain-language reason.)

### 2:40–3:00 — Impact, KPIs, next steps
- **Visual:** the dashboard's operational numbers on demo data, labelled as demo data.
- **Voiceover (≈40 words):** "We measure what matters: payment-matching accuracy, follow-up minutes saved, dispute resolution time, and promises kept. No pilot has run yet, so we claim no results — the next step is a small permissioned pilot with real distributors, then the phone gateway, then a live deployment."
- **Closing card:** "DueMate — Team SCREWERS · FinSphere → SME CAPITAL ENGINE."

## Live-demo sequence (for the stage, same beats, 3 minutes)

The timed stage script is `CONGRESS/pitch-rehearsal.md` — the steps below are its beats in short form.

1. An overdue invoice sits at the top of the queue.
2. The queue explains why it is first.
3. The retailer receives the call — gateway if verified, otherwise the browser call, labelled as such.
4. The retailer confirms the balance.
5. The AI negotiates a realistic amount and date.
6. The backend rejects an excessive promise; the retailer hears why.
7. The retailer confirms an acceptable promise; repeat-back plays.
8. The promise locks (capacity held across distributors).
9. **The Lock refusal (centrepiece):** as Distributor 2, attempt ৳25,000 for Karim Traders → refused 409 with no cap figure shown; then ৳20,000 locks. Runbook: `CONGRESS/lock-refusal-demo.md`.
10. The distributor sees the record; a payment is reconciled; the balance updates.
11. The receipt verifies on the public page.

**Fallback order if anything fails on stage:** (1) switch to the browser call, labelled honestly; (2) play this video's 0:55–2:15 segment; (3) walk the judges through the receipt verification page, which needs no call at all. Never fake a live phone call.

## Pre-recording / pre-stage checklist

- Reset to the pristine seed (5 shops, 5 invoices, 2 promises, 1 receipt, outstanding ৳50,700 distributor-1 view; DM-1042 intact).
- Demo staff accounts work only when the demo flag is set — confirm before recording or going on stage, and confirm the login page offers the demo entry.
- For the Lock-refusal beat: create the staging invoice INV-226 (৳25,000, Karim Traders (Distributor 2), due 14 Dec) after the reset, per `CONGRESS/lock-refusal-demo.md` — the pristine seed alone cannot show the cap refusing ৳25,000. **Final day, 26 Dec:** those dates are stale — re-stage in week W52 per `CONGRESS/lock-refusal-demo.md`, "Final-day dates".
- Rehearse against the timed script in `CONGRESS/pitch-rehearsal.md` — the pitch is ready when three consecutive runs land inside 3:00 with the refusal firing every time.
- Gateway phone (if used): charged and plugged in, battery optimisation off, gateway app running, updates paused, personal hotspot up, test numbers verified. Full checklist: `gateway/DEMO_DAY.md` in the repo.
- Rehearse the full call flow on the personal-hotspot topology (laptop + gateway phone + receiving phone on ONE hotspot; venue Wi-Fi unused).
- Check the venue: no reliance on venue Wi-Fi, microphone permission granted, speakers audible from the judges' seats.
