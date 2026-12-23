# Competitor comparison — checked 11–12 December 2026

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Rules used: only capabilities a vendor **publishes** are listed. "Not stated" means the vendor's own page does not mention it. It does **not** mean the product lacks it. No competitor product was used hands-on, and all of these points should be re-checked with a demo before any public claim. Machine-readable copy: [`competitor-matrix.csv`](competitor-matrix.csv).

| Product | Verified capability (vendor's own page) | Source | Date checked | DueMate equivalent | Actual differentiation | Unknowns |
|---|---|---|---|---|---|---|
| **KarbarX** | Bangla auto calls to overdue customers from the shop's own number; customer presses a key to record a **promise date**; key press to reach staff; automatic reminders; "Debt & Collection" with aged receivables, collection visits and field routing; POS with cash/card/mobile banking/credit; instalments; credit limits; customer scores out of 100; customer portal showing bills and dues; a Bangla/English AI assistant; 49 modules. Trial 7 days; Starter ৳1,500/mo; Business ৳3,000/mo; Enterprise custom; onboarding ৳10,000 one-time. Target: tiles, sanitary, paint, hardware and electronics dealers, plus LPG/water distributors and wholesale/grocery. | https://karbarx.com/ | 2026-12-11/12 | Browser negotiation (calling frozen), promise recording, retailer portal, escalation to a person, trial | **KarbarX already does Bangla calls, promise dates and a customer portal. DueMate must not claim these as unique.** Where DueMate differs, as far as the pages show: (1) the retailer sets a weekly limit for all their commitments and can share it across distributors only by consent, and staff never see the figure, whereas KarbarX publishes *seller-set* credit limits and *seller-side* customer scores; (2) the ledger separates commitment, pending cash, verified allocation, simulation and write-off, with owner-reviewed, append-only historical correction; (3) disputes pause collection, and KarbarX's page does not mention disputes; (4) DueMate is a receivables layer, not an ERP/POS. | Whether KarbarX handles disputes, partial-payment allocation or refusal-stops-calls; how its promise data is verified; its real customer count; whether distributors (rather than shops) adopt it. |
| **TallyKhata** | Digital baki khata; payment reminders ("Tagada message") sent through SMS, IMO, WhatsApp and Messenger; TallyPay QR accepting several payment apps; loan access from banks through the app. The vendor states it is licensed by Bangladesh Bank. Free to use (news report, 2020). | https://www.tallykhata.com/en/home-eng/ ; https://www.tallykhata.com/7-reasons-why-tallykhata-is-the-perfect-bookkeeping-payment-solution-for-shops-and-small-businesses/ | 2026-12-12 | Khata import, ledger, retailer link | TallyKhata is the incumbent free khata for small shops. DueMate is not a replacement for it; it sits between a **distributor** and the many shops it supplies, and adds a two-sided balance confirmation, retailer-set commitments and separate payment evidence. A shop could keep TallyKhata and still use a DueMate link. | Whether TallyKhata offers distributor-side multi-retailer views, promise tracking or dispute handling; its current pricing for any paid tier. |
| **Paper khata / Excel + phone calls** (status quo) | No vendor. Observed only through prior team assumptions; **no interview data yet**. | — | — | Everything | The pilot baseline. | Time spent, dispute frequency and partial-payment recording: all to be measured by the interview form (`validation-packet.md`). |

## Added 23 Dec 2026

- **KarbarX does more than this page first said.** Its brochure (PDF created 13 Nov 2026) shows a portal where the customer sets a pay date, and promises marked kept, partial or broken. Its home page says customers get notified when they pay, so a shop could notice wrongly recorded cash there too. Prices were unchanged on 23 Dec; the page carries no date. A text search of the brochure found no dispute function, which does not prove there is none.
- Similar ideas elsewhere are listed in [RESEARCH](../../RESEARCH/COMPETITOR-AND-PRIOR-ART.md#showing-the-payer-what-was-recorded).

## What DueMate can defensibly say

- "Bangla promise-date collection exists in the market (KarbarX). DueMate focuses on the step between a promise and a payment: a retailer-set limit, consent-based sharing, and a ledger that never counts a promise or pending cash as money."
- **Avoid** "first", "only", "unique" or "no one else" for Bangla calls, promise dates, reminders or customer portals.

## What must happen before stronger claims

1. Book one demo of KarbarX, or ask a KarbarX user, to check disputes, partial payments and refusal behaviour.
2. Ask each interviewed distributor which tools they use today (the interview form already asks).
3. Re-check both pages within a week of the final submission.
