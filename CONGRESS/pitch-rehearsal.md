# DueMate — 3-Minute Pitch Rehearsal Script (Congress Final, v0.17.0)

**Final: Sat 26 Dec 2026, DIU Ashulia — live in-person pitch: 1 min
transition + 3 min pitch + 1 min scoring.** The final round is the
live pitch; the submission also needs a YouTube demo video of 3
minutes or less (mandatory — without it the submission is marked
Incomplete). The recorded walkthrough is a backup only. This script
is the thing to rehearse.

**The test the pitch must pass** (audit J): after 3 minutes, a judge
can state what DueMate is, who pays, and why a DueMate promise is
worth more than a phone reminder. Everything below serves that test.

**Honesty rules on stage:** never present the browser call as a real
phone call — it is labelled "browser call" on screen and in words.
Never claim a pilot, a price, or a measured result — none exists yet.
Seeded demo data is labelled as demo data wherever it appears. Name
the gaps before the judges find them (last beat).

## The setup minute (before the clock starts)

Have this open and checked before the team is called up:

1. Demo database reset to the pristine seed
   (`DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs`) —
   5 shops / 5 invoices / 2 promises / 1 receipt DM-1042.
   Confirm the login page offers "Explore the demo as demo-staff-d1".
2. **Tab 1:** signed in as `demo-staff-d2` (Distributor 2). Create
   the staging invoice INV-226 through Add Records — Karim Traders
   (Distributor 2), ৳25,000, due 14 Dec — and say out loud on stage
   that it is a staging invoice for this demo. The pristine seed
   cannot show the cap refusing on its own: its INV-225 is only
   ৳20,000, so any amount above the room is refused for exceeding
   the balance first. INV-226's ৳25,000 balance lets the cap check
   be the one that fires (full procedure in
   `CONGRESS/lock-refusal-demo.md`). **Final day, 26 Dec:** the
   12/14 Dec dates are stale — the seed's 12 Dec promise is expired
   by then and the room is the full cap — so re-stage in week W52
   per `CONGRESS/lock-refusal-demo.md`, "Final-day dates", and
   re-verify the sequence that morning.
3. **Tab 2:** the public receipt verifier, empty and ready.
4. **Tab 3 (only if the browser call is attempted):** the LiveCall
   demo screen, microphone permission granted, speakers audible from
   the judges' seats. If the mic fails in setup, drop the call beat
   and run the refusal + receipt beats only — do not debug on stage.
5. No reliance on venue Wi-Fi: laptop on the personal hotspot.
   (Gateway phone: only if the phone PoC has passed and the
   integration is built. At the time of writing it has not — so the
   browser call is the voice demo, labelled honestly.)

## The 3:00 pitch

### 0:00–0:20 — The problem, and what DueMate is

> "A distributor in Dhaka supplies fifty shops on credit. Every week
> he chases the money by phone and notebook. Retailers promise what
> their cash flow cannot pay. Promises break, records drift, and nobody
> can prove what was agreed.
>
> DueMate turns unpaid wholesale invoices into dated promises your
> retailers set themselves — confirmed by a Bangla call, verified by
> receipt. The distributor pays a subscription. The retailer pays
> nothing."

**On screen:** the landing page — the proposition sentence and the
real receipt DM-1042 on the hero.

### 0:20–0:40 — The three mechanisms, and the one rule

> "Three mechanisms do the work. The Promise Lock: one weekly cap per
> retailer, shared across every distributor, enforced by code. The
> Dispute-First Gate: an open dispute stops every payment ask and
> every call. And PromiseProof: a verifiable receipt for every promise
> that is kept.
>
> One rule runs through all of it: the AI talks, deterministic code
> decides. The AI can never invent a commitment."

**On screen:** the three names, nothing else. Do not open the
architecture diagram — the demo is the proof.

### 0:40–1:35 — THE CENTREPIECE: the Lock says no (live)

This is the minute the pitch is judged on. Do it slowly. Narrate
every step; let the refusal land before moving on.

> "Karim Traders owes two distributors. Distributor 1 already has a
> locked promise of thirty thousand taka for this week — against a
> fifty-thousand cap the retailer set himself."

**Action:** Tab 1 shows Distributor 2's view. Open the staging
invoice INV-226 (created in the setup minute — the seed's own
INV-225 is only twenty thousand, so it can never show the cap
refusing).

> "Now Distributor 2 tries to lock twenty-five thousand more."

**Action:** attempt the promise: ৳25,000, promised 12 Dec.
**The screen refuses: 409 — "Exceeds the retailer's weekly cap"** —
with a smaller amount offered instead.

> "Refused. And note what Distributor 2 does *not* see: no cap
> number, no locked total, no room. The cap is the retailer's, and
> nobody else gets to read it. A cap every distributor can see is
> just a number. A cap nobody can see is a commitment device."

**Action:** attempt ৳20,000, promised 12 Dec.
**The screen accepts: 201 — "Promise locked: ৳20,000 for INV-226."**

> "Twenty thousand fits — exactly the room that was left. Locked
> promises now total fifty thousand: the cap, exactly. The second
> distributor could not promise away money the first one already
> locked. That is the product."

**If the refusal does not fire on stage:** do not argue with the
screen. Say so plainly — "the refusal did not fire; here is what it
looks like when it does" — and show the receipt beat. Never fake a
refusal.

### 1:35–2:00 — The receipt verifies (live)

> "A promise is only worth something if it can be proved. Here is
> the receipt for a promise that was kept."

**Action:** Tab 2, the public verifier. Enter **DM-1042** → valid
(Karim Traders · INV-221 · ৳15,000).

> "Valid. And a guessed code —"

**Action:** enter **DM-9999** → not found.

> "— fails. The receipt is public, the code is random, and a wrong
> guess proves nothing."

### 2:00–2:25 — The call (browser, labelled) — or skip it

**Only if the mic worked in setup.** Otherwise skip straight to
2:25 and give the safeguards beat the extra 25 seconds.

> "The call itself is a browser demo today — labelled as such, not a
> real phone call. The retailer hears an automated assistant, in
> Bangla, confirms the balance, and the system repeats the amount and
> date back before anything locks."

**Action:** one short LiveCall exchange if it is working: greeting,
balance confirmation, repeat-back. **Do not** run a full 8-turn
negotiation on stage.

> "And saying 'don't call me again' stops calls on every channel —
> browser and phone alike — until a person re-grants permission."

**If the mic fails mid-beat:** stop, say so, move on. The refusal
already proved the product.

### 2:25–2:45 — Safeguards, in one breath

> "Consent is default-deny: no permission record, no call. An open
> dispute stops everything. There is no credit score anywhere in the
> product. PromiseProof itself is positive-only — the receipt carries
> no score — and the staff call queue is separately ordered by
> overdue, size and history, with a plain-language reason the
> retailer never sees. Call recordings are kept for
> 90 days and then deleted — and the retailer can delete them sooner
> from their own page."

### 2:45–3:00 — The honest gaps, and the next step

> "What we do not have yet: no pilot has run, so we claim no results.
> No call has been placed on a real phone line yet — the gateway test
> has not run yet; it is next, on our own phone. The next step is a
> small permissioned pilot with real distributors, and the pilot
> numbers are what set the price. Thank you."

**Stop talking at 3:00.** Do not add a closing line.

## The scoring minute — likely questions, one-line answers

| Question | Answer |
|---|---|
| Has anyone real used this? | Not yet — no pilot has run. The next step is a small permissioned pilot with one distributor, 4–8 weeks, measuring promises kept and cash collected against their own baseline. |
| How is this different from KarbarX? | KarbarX calls in Bangla and records a keypad promise — we do not claim that is new. What is new is that when two distributors call the same shopkeeper, the second one cannot promise away money the first one already locked. |
| What if the retailer never answers? | The AI never threatens and never keeps pushing: 8 turns, then it stops, and the case goes to a person. Saying "don't call me again" ends all calls on every channel. |
| What does it cost? | A subscription plus the call cost passed through — never a cut of the payments. The price is set after the pilot, below the ৳1,500-a-month anchor while we are unproven. |
| Is the retailer's data safe? | Transcripts are kept 90 days then deleted, and the retailer can delete them sooner from their own page. Voice goes to Groq in the US, reply text to Google for speech. No credit score. PromiseProof receipts carry no score; the staff call queue is separately ordered by overdue, size and history, with a plain-language reason the retailer never sees. |
| Can it work outside Bangladesh? | The mechanism travels; this build is Bangladeshi — Bangla, taka, bKash. West Bengal would be first, because Bangla carries over. |
| What breaks if the internet drops? | The refusal, the receipt check, and the ledger all run on the server we control. The voice needs the network; the money decisions do not. |

## Rehearsal log

Fill in after every run. The pitch is ready when three consecutive
runs land inside 3:00 with the refusal firing every time.

| Date | Run time | Refusal fired? | Notes |
|---|---|---|---|
| | | | |
| | | | |
| | | | |
