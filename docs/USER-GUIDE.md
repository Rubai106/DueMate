# User guide (v0.24.0)

Every screen answers: where am I, what does this number mean, what should I do next. Money always shows *how certain* it is — **verified** (the owner confirmed it), **reported** (someone said so; not counted), **disputed** (under review; not chased), **agreed** (the retailer confirmed), **proposed** (not agreed yet).

Detailed role guides from earlier releases remain in [guides/](guides/) (owner onboarding, accountant, SR, retailer in Bangla, CSV import, credit notes, payment verification, trial).

## Owner

- **Overview** — exceptions first: what is waiting for your check, disputes, commitments due.
- **Retailer profile** (`/dashboard/shops/:id`, from the ledger, queue, ageing or disputes) — contact preference and permission, money split by certainty, invoices, **Next steps**, *Our commitments to this retailer*, and a dated record of everything on both sides.
- **Settlement** — verify cash that staff or SRs reported; split a receipt across invoices; reverse with a reason. Nothing counts until you verify it.
- **Disputes** — open cases, oldest first. Assign a reviewer, read evidence from both sides, decide with an outcome and a reason the retailer will see. When the retailer is right, prepare a credit note (Credit Notes) and link it; the decision itself never moves money. Decided cases stay on record; a later dispute on the same bill reopens the matter as a linked case.
- **Promises** — the commitment lifecycle on one page: proposals waiting for retailers (you may withdraw one), your open commitments to retailers, confirmed commitments and their outcome.
- **Routes & SRs**, **Credit Notes**, **Overdue Ageing**, **Close-out**, **Admin** (staff and roles).

## Accountant

Import the day's invoices (Add Records), record cash (it waits for the owner), prepare credit notes, review and — when the owner allows it — decide disputes assigned to you, export the ledger. You cannot verify cash or approve your own credit note.

## Staff — the Call Companion

Open **Call Queue**, find the bill (search covers every case, not just the page), open **Call companion**.

1. **How are you speaking?** *On my phone* shows **Open dialler** — your phone makes the call; DueMate cannot see whether it connects and records nothing. *Retailer is here in person* and *Shop visit* need no phone number.
2. **Who is speaking?** Use the Bangla opening line. It does not mention the bill. If you cannot confirm it is the owner or the person who handles accounts, choose *Could not confirm* — DueMate then offers only outcomes that disclose nothing.
3. **Is now a good time?** If not, record a callback or a decline.
4. **The bill** appears only now, with a Bangla line that asks whether their records match before anything else.
5. **What happened?** Choose the outcome that actually happened: no answer, callback requested, unavailable, identity not verified, terms discussed, retailer proposed an amount and date, retailer said yes to specific terms, dispute raised (all or part), payment reported, help requested, contact preference changed, follow-up declined, stop contact.

"Proposed" and "said yes" create a **proposal waiting for the retailer** — not a commitment. In person, the retailer can confirm on your screen through the read-back (they see the exact invoice, amount and date and type their own yes). Otherwise they confirm on their bill link. "Payment reported" is a note; record actual cash in Settlement.

## SR (field)

`/sr` on your phone: only your route's shops, most overdue first. Record a visit (what you heard is staff-entered, reviewed by the office), report cash (pending until the owner verifies), make a one-time bill link.

## Retailer (বাংলা / English)

Open the one-time link your distributor sends. You see your bills, what is verified and what is still owed. Under **আপনার উত্তরের অপেক্ষায় / Waiting for your answer** you can confirm or decline terms the distributor's staff wrote down after talking with you — saying no is fine and changes nothing else. **পরিবেশক আপনাকে যা করবেন বলেছেন / What your distributor will do** lists their commitments to you. You can dispute a bill (all of it or an amount), add an explanation or a photo while it is under review, and see the decision and its reason. Using the link is optional; you can always deal with your SR or the office in person.
