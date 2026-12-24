# User guide (v0.28.0)

DueMate has six places. You see only the ones your role needs.

| Destination | What you do there | Who |
|---|---|---|
| **Today** | Where the money stands, and what needs a person today | Everyone |
| **Retailers** | Find a retailer, add retailers and invoices, import a file | Everyone |
| **Follow-up** | Who to contact next; call or visit; record what happened; call history; routes and field visits; practice | Everyone |
| **Agreements** | Commitments (proposals, confirmed, missed, what we promised) and disputes | Everyone |
| **Money** | Verify and record payments, credit notes, overdue ageing, close-out and export | Payments and credit notes: everyone; reports: owner and accountant |
| **Settings** | Business details, setup steps, integrations, team, plan | Owner |

Money always says how certain it is:
- **verified**: the owner confirmed it;
- **reported**: someone said so, and it is not counted;
- **proposed**: staff wrote it down, and the retailer hasn't confirmed;
- **confirmed**: the retailer answered yes to a date (own link, or staff-attested in person), which is not money;
- **disputed**: under review, and not asked for.

## First day (owner)

1. **Settings:** check the business name retailers will see.
2. **Retailers → Add or import:** type retailers and their unpaid invoices, or import a CSV/Excel file or a khata photo. Bangla or English column names work. For a handwritten khata page press **Read with AI**: date, shop, Baki, Paid, Balance, the total and the notes come out as rows beside the photo. Rows that do not add up are marked. You say when the bills are due. What the page says was paid waits for the owner to confirm. You review every row before it counts, and the same file is never imported twice.
3. **Settings → Team (optional):** add an accountant, staff or SRs. Each role sees only what it needs.
4. **Follow-up:** contact your first retailer.

Today shows these four steps until they are done.

## Every day

**Today:** four figures at the top — outstanding, overdue, verified this month, commitments due — then *Needs action* (cash to verify, disputes with no reviewer, callbacks due, commitments due or missed, credit notes, field visits), the retailers to contact, and this week's commitments. Every figure opens the records behind it.

> Owed = can be collected + disputed + on hold. Reported cash, bKash payments in progress, commitments and proposals are never added.

**Follow-up → Who to contact** has three groups, always in this order:
- **Follow up now** — bills you may chase;
- **Waiting** — nothing to ask yet (cash or a credit note to verify, a bKash payment in progress, a confirmed commitment, a proposal waiting for the retailer, a callback date ahead, or the weekly contact limit reached);
- **Do not ask** — disputed, on hold, with a person, or the retailer asked not to be contacted.

Inside each group: most overdue first; same due date → larger amount first, then retailers who kept every earlier commitment. Each row has one status chip and one button. Outside contact hours the button reads *View · not now*.

**Contact hours.** Calls, visits and bill links started by staff are allowed only inside the workspace contact hours (Settings → Contact rules; default 09:00–20:00 Bangladesh time). The buttons say so and the server refuses the same actions. A conversation the retailer starts can always be recorded (*They contacted us*).

**Do not contact.** A retailer who asked not to be contacted is flagged on Retailers, the retailer page and Who to contact. Calls, visits and bill links are blocked for them; only a conversation they start can be recorded. Staff cannot switch this off. The retailer can allow contact again on their own bill page, or the owner records that they agreed and what they said.

**Invalid phone.** A stored number that is not a Bangladeshi mobile (for example "abc") shows *Invalid phone*. Calls and WhatsApp are blocked until the owner corrects it (retailer page → Contact → Correct phone number). A corrected number needs the retailer's permission again; it is never treated as an opt-out.

Choose **Follow up** and follow [Calling, recording and retailer confirmation](CALLING-AND-CONFIRMATION.md):
1. Read the brief.
2. **Call retailer**: your phone dials.
3. Use the guide.
4. Come back and record what happened.

If terms were agreed, send the retailer's review link, or on a visit let them answer on your device.

**Not sure about cash an SR wrote down?** On **Money → Payments**, press **Ask the shop by AI call** beside it (sample workspaces with the calling computer on). You then see what the SR wrote and what the shop says, side by side. The call confirms nothing: you still count the cash and confirm it yourself.

**Follow-up → Call history** lists every AI call, staff call and visit, newest first, with what the shop said and whether someone has checked it. Choose a day, a kind or a result; open an AI call to read the conversation. Owners and accountants can save the list as a CSV file. What an AI call reports is a proposal: it never changes a bill or a payment.

**Find a shop or bill** is at the top of every page (or press Ctrl K). Type a shop name, a phone number or a bill number, or the name of a page.

**A retailer's profile** (from Retailers, the queue, or any name) has everything about them in one place:
- status chips and one notice per restriction (do not contact, invalid phone, outside contact hours);
- actions: Follow up, Record a visit (disabled with the reason when not allowed), Add invoice, Record cash;
- four figures: owed, overdue, pending — not counted (reported cash and bKash in progress), unallocated cash;
- invoices, with dates moved by late deliveries;
- proposals and confirmed commitments;
- what we promised them;
- disputes;
- payments in three groups: bKash payments started by the retailer (pending, failed or confirmed by bKash), confirmed cash not yet on a bill, and recorded payments;
- follow-up history and the full record;
- contact details, which you can change: preference for everyone; name for owner and accountant; phone correction for the owner;
- permission the retailer gave you in person, which you can record;
- their bill link.

## Dates

Every date field works two ways: type it as day/month/year, or press the calendar button. In the calendar, arrow keys move by day, Page Up and Page Down by month, Enter chooses and Escape closes.

## Commitments and holds

- **Kept** needs verified money behind the promise. If some is missing, the page says how much. Once the owner verifies the payment, the commitment is marked kept and the receipt is issued by itself.
- **Our delivery was late, and the date has passed?** Open Agreements → Commitments → Update a commitment, choose the one marked *date passed*, and record the delivery. The date moves by the late days.
- **On hold with no open case** (Agreements → Disputes) lists bills an older version left paused. *Release hold* lets work continue and records no payment.

## Money (owner and accountant)

- **Payments.** Cash staff or SRs record is *reported* until the owner verifies it at the top of the page. Record cash against a bill, or as cash with no bill yet; the owner assigns it later. A retried or double-clicked entry is saved once. A wrong entry is rejected with a reason, or reversed with a reason after verification. Nothing is deleted.
- **After a reversal** the owner decides how much belongs on the bill, and what happened to the rest: leave it as history, keep it as unallocated cash (it was received), or record that it was never received.
- **Credit notes.** Returns, damage and discounts. Staff or the accountant prepare one; the owner (or the accountant, if the owner allows it) approves it, and only then does the balance fall.
- **Disputes (Agreements → Disputes).** The owner assigns a reviewer (owner or accountant), who reads both sides' evidence and records an outcome with a reason the retailer sees. Correcting the money is a separate credit note, linked to the decision. A later dispute on the same bill links to the earlier one, whose decision stays on record.
- **Payments page figures.** Cash to verify, bKash in progress, unallocated cash and verified this month — each tile jumps to its block. An old entry larger than its bill (for example ৳9,999 typed against a ৳300 bill before v0.23.8) is flagged and cannot be confirmed; reject it with a reason and record the right amount.
- **Close-out & export** and **Overdue ageing** give the period figures. Close-out uses exactly the dates you enter (Dhaka dates, start before end, end not in the future); an invalid period is refused, with no summary and no download.

## SR (field)

The phone app `/sr` shows only your route's shops, most overdue first. Record a visit: what the retailer said is a staff note, reviewed by the office. Report cash, which waits for the owner's verification, and send a bill link.

## Retailer (বাংলা / English)

The retailer needs no app and no account. They open the private link you send (valid once, for 24 hours):
- they see the **total owed**, then each bill with a few choices: confirm the amount, report a problem, say when they can pay or ask for help, and bKash if it is switched on;
- reporting a problem has a review step: they choose the problem, say whole bill or part (and type the part), explain in their own words, check a summary, and press Confirm — nothing is sent before that;
- a bKash payment they start is not a payment until bKash confirms it; the page and the bKash return page say so (sandbox tests say no real money moved);
- they answer proposals (confirm or decline; declining changes nothing else);
- they see what the distributor has committed to do, their agreements with the original amount and date, and their disputes with the decision and reason — a later dispute decision is shown as its own line and never replaces an agreement.

They can also say whether staff may phone them, and change that at any time.
