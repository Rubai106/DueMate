# Human validation packet — ready to use before 24 December 2026

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Everything here is a **collection instrument**. None of it is evidence until real people fill it in. Do not count a blank or a pre-filled form as validation.

## 0. Evidence ladder: never count one rung as another

| Rung | What qualifies | What does NOT qualify |
|---|---|---|
| 1. Verified software capability | Passes an automated test or browser check in this repo | A source file existing |
| 2. Automated synthetic result | A score on AI-written or team-written fixtures | Any claim of accuracy on real speech or real retailers |
| 3. Independent evaluation | A held-out set prepared and labelled by a qualified Bangla reviewer who did not see the parser | Team members labelling their own cases |
| 4. Buyer feedback | A dated conversation with a named (or consented anonymised) distributor | "People said they liked it" |
| 5. Stated willingness to pay | A distributor names a monthly amount in answer to §2 | Agreeing that a price "sounds fair" without a number |
| 6. Pilot commitment | Written agreement (message or email) to run the §3 pilot with dates | Verbal interest |
| 7. Pilot outcome | Measured before/after numbers from §3 | Anecdotes |
| 8. Paying customer | Money received or an invoice accepted | A letter of intent |
| NRB / mentor contribution | §5 record with consent, date and the resulting change | A name on a slide |

## 1. Distributor interview form (20–25 minutes)

Record: date, interviewer, distributor (or code), city, consent to record notes (yes/no), consent to be named (yes/no).

1. How many retailers do you supply on credit? How many invoices are open on a typical week?
2. Walk me through the last overdue invoice you chased. Who did what, on which day, through which channel?
3. Roughly how many staff hours a week go into following up overdue invoices?
4. In the last month, how many times did a retailer say the balance was wrong? How was it settled?
5. When a retailer pays part of an invoice, where is it written down, and who checks it?
6. What do you use today: paper khata, Excel, TallyKhata, KarbarX, an ERP, WhatsApp? What do you like and dislike about it?
7. What is the single hardest part of collections for you?
8. *(Show the 3-minute demo or the live trial.)* Which part, if any, would change how you work?
9. What would stop you from using this: retailer reaction, staff, cost, trust, internet, something else?
10. → Go to §2 for price.

Classify the answer afterwards using the ladder in §0. Quote short phrases only, with consent.

## 2. Pricing question script (Van Westendorp-style, with a stated anchor)

Say: "We have not set a price. Other Bangladeshi tools charge between ৳1,500 and ৳3,000 a month for shop software. I want your honest numbers."

1. At what monthly price would this be **so cheap** you would doubt it works? ৳____
2. At what price would it be a **good deal**? ৳____
3. At what price would it start to feel **expensive, but you would still consider it**? ৳____
4. At what price would it be **too expensive** to consider? ৳____
5. Would you pay per retailer, per invoice resolved, or a flat monthly fee? Why?
6. If we start a 4-week pilot at no charge, would you agree now to a price decision at the end? (yes / no / maybe) → if yes, go to §3 and record it as a **pilot commitment** only once it is in writing.

## 3. Pilot measurement sheet (4 weeks: 2 baseline + 2 pilot)

Eligibility: invoices overdue ≥ 7 days, retailers who agree to receive a DueMate link. Exclude all seed or demo data.

| Metric | Baseline (weeks 1–2, current method) | Pilot (weeks 3–4, DueMate) | How measured |
|---|---|---|---|
| Overdue invoices in scope | | | Distributor ledger export |
| Staff minutes spent on follow-up | | | Daily 1-line time log per staff member |
| Invoices with a retailer-confirmed balance | | | DueMate confirmations / manual note |
| Commitments made | | | DueMate commitments / manual note |
| Commitments kept (verified money by date) | | | Owner-confirmed allocations |
| Disputes opened / resolved | | | DueMate disputes / manual log |
| Partial payments correctly allocated | | | Owner review of each partial |
| Retailer refusals / requests for a person | | | DueMate events |
| Unwanted-contact complaints | | | Retailer feedback line |
| Wrong-party contacts | | | DueMate identity events |

Report kept-commitment rate **only** with its denominator. With fewer than 30 eligible invoices, report counts, not percentages.

## 4. Independent Bangla review checklist

Use `../rc3/bangla-review-checklist.md` and add, per assistant reply or retailer-facing string:

- Naturalness (1–5), with a corrected wording when below 4.
- Amount said or read correctly? (yes/no). Date said or read correctly? (yes/no)
- Would a retailer recognise a **refusal** being honoured? (yes/no)
- After the read-back, would the retailer understand exactly what they agreed to? (yes/no, and why)
- Is the fallback to a person offered clearly and safely? (yes/no)
- Reviewer name or code, qualification, date, and whether they saw the parser rules (they should not).

## 5. NRB / mentor contribution record

| Field | Entry |
|---|---|
| Contributor (name or code) and country | |
| Relationship to team | |
| Date and channel | |
| What they reviewed | |
| Their feedback (short quote with consent) | |
| What changed in DueMate because of it (commit or doc link) | |
| Consent to be credited publicly (yes/no) | |

## 6. Held-out test preparation

See [`heldout-preparation-guide.md`](heldout-preparation-guide.md).

## 7. Timed demo script

See [`pitch-script-3min.md`](pitch-script-3min.md).
