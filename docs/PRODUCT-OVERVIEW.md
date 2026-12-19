# Product overview — DueMate v0.25.0

## The problem

In Bangladesh's FMCG trade, distributors deliver to small shops on short credit (*baki*), recorded in paper khatas, spreadsheets or a ledger app, and collected by phone calls and route visits. Retailers' cash flow is irregular; bills are disputed (short or damaged deliveries, returns, a payment that was not credited); and "I will pay on Thursday" is easy to say and easy to misremember. The distributor's own liquidity depends on it: one published account describes a territory distributor who, for about ten days a month, is owed money by thirty retailers while owing two suppliers ([Future Startup, 2026](https://futurestartup.com/2026/06/04/how-receivable-based-financing-can-reduce-the-sme-financing-gap-in-bangladesh/)). Supply-chain payments between retailers and distributors are still largely cash ([MicroSave Consulting, 2026](https://www.microsave.net/2026/05/14/why-bangladeshs-supply-chains-still-run-on-cash-despite-digitization/)).

## What DueMate is

A record-and-agreement system for that relationship, used by the distributor's owner, accountant, staff and sales representatives (SRs), with a free, no-login bill page for the retailer. It does **not** hold money, lend, score creditworthiness or place phone calls.

| Who | What they do in DueMate |
|---|---|
| Owner (admin) | Sees what is owed and how certain each number is; verifies cash; decides disputes; approves credit notes; manages staff, routes and credit limits. |
| Accountant | Imports the day's invoices, records payments, prepares credit notes, reviews disputes (and decides them, with the owner's policy), exports the ledger. |
| Staff | Works **Follow-up → Who to contact**: phones or visits, records what happened and proposals, keeps the distributor's own commitments. |
| SR | Phone workspace (`/sr`) for their route's shops only: visits, cash reported (pending), bill links. |
| Retailer | One-time link → their bills in Bangla or English → confirm, dispute (all or part), propose a date, answer a proposal, ask for a person. No app, no login, no smartphone required for the staff-attested in-person answer. |

## The five principles, and where the code enforces them

| Principle | What it means | Enforced by |
|---|---|---|
| **Promise Lock** | A commitment exists only from the retailer's answer to an exact amount and date, within their own weekly capacity — on their own link, or staff-attested in person with the retailer present. A staff click alone, an assumption or an AI output never creates one. | Staff entries become `commitment_proposals` awaiting the retailer; only the retailer's link session or the staff-attested in-person answer (typed amount to confirm or decline; DueMate cannot verify who typed) creates one; the database refuses a `confirmed` proposal without a promise and a retailer source; one active commitment per invoice (unique index); capacity, balance, dispute and date checks inside the locking transaction. |
| **Two-Way Promises** | The distributor's obligations (send a corrected bill, issue a credit note, replace goods, call back) are recorded, assigned, dated and visible to the retailer. | `distributor_commitments` + append-only events; shown on the retailer's bill page and profile. |
| **Dispute-First** | A disputed bill is investigated before it is chased. | A dispute moves the invoice out of the collectible state; the queue, follow-up outcomes and promise locking refuse to ask for money on it; ageing and export report disputed and held amounts separately; a person (owner/accountant) decides, with a reason the retailer sees; decisions are permanent and a reopened dispute links to the earlier one. |
| **Promise ≠ Payment** | Reported, pending, verified, allocated, reconciled and reversed money are different states. | Cash counts only when the owner confirms it; reported payments, proposals, commitments and credit notes are separate columns everywhere (profile, ageing, export, retailer page). |
| **Retailer agency** | Retailers can explain, dispute, decline, correct and ask for a person without it being treated as consent. | Retailer page actions; declining a proposal changes nothing else; stop/withdraw is honoured server-side; follow-up outcomes include "declined" and "contact preference changed". |

## Main workflows

1. **Bring in the books** — add shops, type or import invoices (CSV/Excel with English or Bangla headings, or a khata photo with an uncertain-row check). Re-importing the same file is refused.
2. **See what needs attention** — Today (money position, every number defined; what needs action), Who to contact (explained order, one status per row, search and paging), Overdue Ageing.
3. **Talk to the retailer** — the follow-up page for a bill: a brief, each reason a call is not allowed named on its own, **Call retailer** (your own dialler), a short Bangla/English guide, then eight plain outcomes. Shop visits and conversations the retailer started are separate tabs. See [CALLING-AND-CONFIRMATION.md](CALLING-AND-CONFIRMATION.md).
4. **Agree** — terms discussed or proposed become a proposal; the retailer confirms or declines it on their own link, or staff record their answer in person with the retailer present (staff-attested, typed amount either way); the commitment is then tracked to kept or missed.
5. **Resolve disputes** — case with reference, disputed amount, evidence from both sides, assigned reviewer, decision and the credit note that corrects the balance.
6. **Verify money** — cash recorded by staff or SR is pending until the owner verifies it; split allocation, reversal with reason, receipts.
7. **Close the period** — snapshots, close-out, ledger export.

See the [user guide](USER-GUIDE.md) for each role, [known limitations](KNOWN-LIMITATIONS.md) for what is not built, and [research and validation](RESEARCH-AND-VALIDATION.md) for what is evidence and what is assumption.
