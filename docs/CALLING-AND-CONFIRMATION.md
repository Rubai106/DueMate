# Calling, recording and retailer confirmation

Four different actions. DueMate never merges them:

| # | Action | Who | What DueMate records |
|---|---|---|---|
| 1 | **Contact** the retailer: phone or visit | Staff | Nothing. The phone call happens on the staff member's own phone. |
| 2 | **Record** what happened | Staff, afterwards | A follow-up outcome. It never changes a balance. |
| 3 | **Proposal**: terms discussed | Staff record it | A proposal "waiting for the retailer". It is not a commitment. |
| 4 | **Confirm** the terms | **The retailer only** | A commitment (Promise Lock). It is not a payment. |

## What DueMate does not do

It calls no retailer (an AI test call for sample workspaces is described [below](#ai-call-sample-workspaces-only)). It cannot know whether a call connected, was answered, how long it lasted or what was said. **Call retailer** is a `tel:` link that opens the phone's own dialler. Nothing is recorded until staff come back and choose what happened. Automated telephony (the old Twilio code) is frozen and off; it is not part of the product.

## Before the call — the brief

Open a bill from **Follow-up · Who to contact** and choose **Follow up**. The brief is for staff only and must not be read out before you know who you are speaking with. It shows:
- phone number and call permission (how it was given);
- contact preference;
- this bill (open amount, due date, days overdue);
- the total owed;
- the last confirmed commitment;
- the last follow-up outcome.

If calling is not allowed, each reason is shown on its own, with what to do instead:

| Reason | What to do |
|---|---|
| No usable phone number | Correct it on the profile (owner), or visit |
| No call permission on record | Ask on a visit, or send the bill link where the retailer can say yes; record permission they give in person on the profile |
| Retailer asked not to be contacted | Do not call or visit to ask about money. Record a conversation only if they contact you |
| Disputed (with reference) | Nothing on the bill may be asked for; open the dispute case |
| Account on hold | Help request, historical review, or delivery/allocation review |
| Waiting for verification | Reported cash or a credit note on this bill must be verified first |
| Outside contact hours | The workspace contact window (Settings → Contact rules; default 09:00–20:00 Bangladesh time). Calls, visits and bill links wait until it opens; a conversation the retailer starts can still be recorded |
| Contact policy | Too many attempts this week, with when to reconsider |
| Invalid phone number | A stored number that is not a Bangladeshi mobile (e.g. "abc"). Correct it on the retailer page; a corrected number needs the retailer's permission again |
| Workspace restricted | The owner contacts support. A "do not contact" request can still be recorded |

## During the call — the guide

A short guide in Bangla and English: open without mentioning the bill and ask for the owner or the person who handles accounts. If it is someone else, ask when to call back. Once you know it is them, ask whether now is a good time, then check the bill against their records. Problems are looked into first; dates are the retailer's own. Before hanging up, explain that they will confirm or decline the terms themselves, and that confirming is not paying.

## After the call — record what happened

| Outcome | Asks for | Effect |
|---|---|---|
| No answer | Next date (tomorrow suggested) | Stored with that date; identity is not claimed |
| They asked us to call or come back later | Date | Scheduled; the queue shows "Follow up on …" |
| Could not speak with the right person | Someone else / wrong number / could not confirm | Nothing about the bill disclosed |
| Spoke with the retailer about the account | Confirmation that you spoke with the owner or accounts person; then: talked only / **retailer suggested amount and date** / **retailer agreed to amount and date** / not now | The middle two create a **proposal** |
| They reported a problem with the bill | Identity, type, amount (or whole bill), their words | Opens a dispute case; the bill is held |
| They say they already paid | Identity, amount | A report only; actual cash is recorded in Money · Payments and counts once the owner verifies it |
| They asked for help from a person | — | Holds the bill; opens a case |
| They asked not to be contacted again | — | Recorded as the retailer's withdrawal; enforced on the server |

The server enforces the same rules (`lib/follow-up.ts`):
- account outcomes need a verified identity;
- a phone conversation we started needs the retailer's call permission;
- a retailer who asked not to be contacted is not visited either, unless they started it;
- a conversation the retailer started ("They contacted us") needs no permission.

## Agreement — proposal and confirmation

Terms from a call become a **proposal**. They are checked against every Promise Lock rule (balance, the retailer's weekly limit, disputes, dates, one active commitment) but nothing is locked. Staff then do one of the following:
- **Make the retailer's review link.** A private, single-use link valid for 24 hours, to copy or send on WhatsApp. The retailer opens their bills in Bangla, sees the proposal and the words "confirming is not paying", and confirms or declines on their own phone.
- **On a visit or at the office: let the retailer answer on this device.** Staff tap "I have handed the device to the retailer". The screen switches to Bangla (English optional), shows the exact amount and date, and explains that confirming is not paying. The amount must be typed to confirm **or** to decline; a wrong amount decides nothing. Be honest about what this proves: it is **staff-attested** — it runs in the staff session, the amount is on the same screen, and DueMate cannot verify who typed it. It is recorded as made in person on the named staff member's device. The retailer's own link is the stronger path; use the device only when the retailer is present, and never answer for them.

Staff can withdraw a proposal. There is no staff confirm button (`POST /api/proposals/:id` refuses "confirm" with 403) — the only in-person path is the staff-attested answer above, recorded under the staff member's name. New terms replace the earlier proposal. An unanswered proposal expires after 14 days or on its date. The AI practice conversation never creates a commitment on real data.

## AI

AI assistance is optional and off unless `GROQ_API_KEY` is set. It is used only on Follow-up · Practice: a browser practice conversation and optional speech-to-text. Text and audio go to Groq only when staff press a button there. AI never confirms agreements, verifies payments, decides disputes or changes balances.

## AI call (sample workspaces only)

Off by default. The card **AI call** appears on the follow-up page only when `AI_CALL_STATION_SECRET` is set **and** the workspace is sample data. It rings a registered **test phone**, never the retailer's number, so its results may not enter a real business's records. The calling computer is described in [labs/ai-call](../labs/ai-call/README.md).

**The steps**

1. Staff press **Schedule AI call**, choose now or a time up to 7 days ahead, and check both names. They may be typed in English or Bangla; DueMate shows how the AI will say them.
2. Just before dialling, the server checks everything again. If anything changed, no call is made and the card says why.
3. The AI says it is an AI and who it calls for. It does not mention the bill until the person says they are the owner or handle the accounts.
4. The card shows Scheduled, Calling, Ringing, Connected and the words as they are heard. Staff can hang up.
5. The result appears on **Today** and on the follow-up page with one next step.

**What stops a call:** no permission, an opt-out, no usable number, contact hours, the weekly limit, a planned follow-up date, a dispute or hold, unverified cash or credit notes, nothing owed, a proposal or commitment already on the bill, an AI result nobody has reviewed, or two AI calls to the retailer that day. A call that could not reach the test phone does not count.

| Result | Takes effect | Next step |
|---|---|---|
| New proposal | When staff approve | Send the bill link. The retailer confirms there, or in person with staff present |
| Payment reported | When staff record it; no money moves | Verify payment |
| Dispute raised | **At once**: the bill is paused, and a case opens with the kind of problem, their words and any amount they mentioned | Review the dispute |
| Asked for a person | **At once**: the bill is paused | See the case |
| Contact declined | **At once**: no more contact | Acknowledge |
| Callback requested, no answer, busy, hung up, unclear | When staff choose a day | Try again on that day |
| Not reachable | Nothing is recorded | Open Linphone, then call again |
| Wrong person | When staff record it | Check the number |

Three take effect at once because the AI has just told the retailer so. Everything is saved through the same rules as a follow-up typed by staff (`lib/follow-up.ts`).

### Checking cash with the shop

An SR writes down ৳8,000. Did the shop give ৳8,000? On **Money → Payments**, the owner can press **Ask the shop by AI call** beside any cash that waits for confirmation. The call asks for no money and no date.

1. The AI says who it is and checks who answered, as in every call. Only then does it say: "We have written down that you gave ৳8,000 in cash. Is that right?"
2. **Yes:** the owner sees "Both say the same". The cash is **still not confirmed**. The owner counts it and confirms it as before.
3. **Another amount, or nothing:** the AI reads it back and asks again. After a clear yes, the whole bill is paused and the owner sees both amounts side by side, with the difference.
4. **Not clear:** the AI asks again, up to three times. It never guesses. If the shop clearly said "no" but gave no clear amount, the bill is paused without an amount.

- **Only the owner** can start, stop or close such a call, so nobody can stop the check of their own entry.
- It is counted in the weekly contact limit. Every rule above applies, except those about asking for money (unverified cash, an open proposal or commitment).
- Just before dialling, DueMate checks that the cash still waits with the same amount. If not, no call is made.

**Permission:** the check uses the existing call permission, whose text on the retailer page promises a human caller. That is acceptable only because a test phone rings. Before any real retailer is called by AI, they must be asked for that separately.

**Who decides:** the calling computer reports only what it heard. DueMate replays that through fixed rules (`lib/ai-call/dialogue.mjs`) and works out the result. No AI model decides anything. Staff cannot edit the amount or date; if it is wrong they dismiss it.

**The phone is checked first.** The calling computer asks for a call only when the test phone answers it. Until then the call stays Scheduled, and the card says what is missing. After 15 minutes it is cancelled with the reason, and Today shows that for three days or until the shop is planned again.

**When something breaks:** a call that may have been dialled is never dialled again. If the calling computer stops responding, the call becomes Failed with "the result is unknown". An unanswered call does not use up the weekly limit.

**Privacy:** no sound is kept. The text is erased after 90 days, which happens when someone next opens an AI call screen or the calling computer checks in. Google Chrome turns speech into text, so **the call audio goes to Google**.
