# Research and validation

19 December 2026. Every statement below carries one of these labels. Nothing here reports an interview, customer, pilot, partnership, revenue or accuracy measurement, because none has taken place.

| Label | Meaning |
|---|---|
| **[V] Verified** | Checked in this repository by a test, measurement or inspection that anyone can rerun. |
| **[P] Published** | Taken from a published third-party source (linked). We have not reproduced it. |
| **[A] Assumption** | Our planning assumption. Not measured. |
| **[R] Recommendation** | What we suggest doing next. |
| **[H] Hypothesis** | A claim about users or value that is still to be tested in the field. |

## 1. Context (Bangladesh)

- **[P]** UNCDF's landscape study (fieldwork 2017–18, published 2018) estimated over 1.1 million FMCG retail micro-merchants with roughly US$18bn of annual sales, credit demand above US$6bn a year, and 65% of merchants reporting credit transactions with their suppliers in the previous three months ([Financial Express on the UNCDF study, 2018](https://old.thefinancialexpress.com.bd/trade/micro-merchants-have-limited-access-to-finance-1526878896); [UNCDF publication](https://www.uncdf.org/article/3986/micro-merchant-research-into-action-series-landscape-assessment-of-retail-micro-merchants-in-bangladesh)). The figures are eight years old and were collected before COVID-19 and before mobile-money growth since then.
- **[P]** MicroSave Consulting (2026) reports that supply-chain payments between retailers and distributors are still mostly cash despite digitisation ([MicroSave, May 2026](https://www.microsave.net/2026/05/14/why-bangladeshs-supply-chains-still-run-on-cash-despite-digitization/)).
- **[P]** Future Startup (2026) describes distributors' working capital being tied up in receivables from retailers while they owe suppliers ([Future Startup, June 2026](https://futurestartup.com/2026/06/04/how-receivable-based-financing-can-reduce-the-sme-financing-gap-in-bangladesh/)).
- **[P]** Bangladesh's Personal Data Protection Act 2026 (Act 63 of 2026, 10 April 2026) repealed the 2025 Ordinance and its 2026 amendment in section 44 ([Bangladesh laws](http://bdlaws.minlaw.gov.bd/act-print-1692.html)). Retailer names, phone numbers and payment histories are personal data. **DueMate has had no legal review against the Act** ([KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)).

Earlier desk research remains in [../RESEARCH/](../RESEARCH/) with the same rule: no claim of user contact.

## 2. Existing alternatives (desk review, not hands-on)

| Alternative | What it already does | Source |
|---|---|---|
| Global AR / collections software (Versapay, Oracle, Sidetrade, Billtrust, Upflow, Resolve) | Records promises to pay against invoices, reminds collectors, measures kept and broken promises, offers customer payment portals and dispute-aware workflows. | [Versapay](https://www.versapay.com/solutions/collections), [Oracle Fusion](https://docs.oracle.com/en/cloud/saas/financials/25b/faofc/promise-to-pay.html), [Resolve](https://resolvepay.com/blog/promise-to-pay-b2b-collections) |
| SAP S/4HANA Dispute Management | Dispute cases with their own ID and a traceable history, a processor (reviewer), credit memos linked to cases, and dunning blocks on disputed items. | [IBsolution](https://www.ibsolution.com/academy/blog_en/sap-s4hana/sap-dispute-management-processing-dispute-cases-in-sap-s4hana), [SAP KB 3736965](https://userapps.support.sap.com/sap/support/knowledge/en/3736965) |
| Bangladeshi DMS / ERP (Sokrio, PrismERP, Field Buzz, packaged distribution software sold for roughly ৳12,500–25,000) | Orders, deliveries, SR collection reports, dealer credit limits, due lists, ageing. | [Sokrio](https://startupbangladesh.vc/?p=20673), [Field Buzz case study (GSMA)](https://www.gsma.com/mobilefordevelopment/wp-content/uploads/2020/05/Field-Buzz-Deploying-mobile-technology-to-manage-last-mile-distribution-and-operations-in-Bangladesh.pdf), [BDStall listing](https://www.bdstall.com/details/erp-distribution-management-software-45250/) |
| Khata ledger apps, paper khata, spreadsheets, WhatsApp | Records dues; informal reminders. | Common knowledge [A] |

## 3. What is new, and what is not

This is an honest novelty assessment.

**[V] Not new.** The following already exist in commercial AR software:
- promise-to-pay tracking;
- dispute cases with references, a reviewer and linked credit notes;
- dunning blocks on disputed invoices;
- collection prioritisation;
- customer portals;
- ageing reports.

DueMate implements these for a smaller market. It does not invent them.

**[V] Narrower differences, each implemented and tested in this repository:**

1. **Reported is not received.** When an SR reports cash, the shop sees the same entry. The balance does not move until the owner confirms it. If the shop disagrees, the bill is paused and both accounts stand side by side. (`tests/reported-cash.test.ts`). Parts of this exist elsewhere: receipts to the payer, and pausing when a buyer says it paid ([sources](../RESEARCH/COMPETITOR-AND-PRIOR-ART.md#showing-the-payer-what-was-recorded)).
2. **The debtor answers; staff only propose (in-person answers are staff-attested).** In AR tools we reviewed, the collector records the promise; Oracle's documentation, for example, describes recording a payment commitment ([Oracle](https://docs.oracle.com/en/cloud/saas/financials/25b/faofc/promise-to-pay.html)). In DueMate, staff can only record a *proposal*. A database guard refuses to confirm one unless the source is the retailer's own link or the staff-attested in-person answer with the retailer present (`tests/lifecycle-0240.test.ts`). The in-person path is weaker evidence: DueMate cannot verify who typed the amount.
3. **Capacity check across a retailer's commitments.** A new commitment is refused if the retailer's agreed payments that week would exceed the weekly capacity on record. This is meant to stop over-promising, not to rank risk.
4. **Two-way obligations.** The distributor's own promises (corrected bill, credit note, replacement, call-back) are dated, assigned and shown to the retailer, next to what the retailer agreed.
5. **Identity before disclosure, as a database rule.** No account-specific outcome is stored unless identity was recorded as verified (`follow_up_identity_first` constraint).
6. **For the context.** The retailer page is Bangla-first, needs no app and no login, and works in person without a phone number. Calls are made by a person from their own phone, and the tool records what was said.

**[H]** These differences matter only if they reduce broken promises, disputes and staff time compared with a khata plus phone calls. That has not been measured.

## 4. What was validated in this release

| Claim | Level | Evidence |
|---|---|---|
| Staff cannot create a confirmed commitment | [V] | Lifecycle tests: an unauthorised confirm returns 403; the DB guard; `/api/promises` returns a proposal |
| Account details are disclosed only after identity is verified | [V] | Service test and DB constraint test; journey 2 (browser) |
| In-person review works without a phone number | [V] | Lifecycle test; journey 2 |
| Partial disputes are reported correctly in ageing and export | [V] | Lifecycle test |
| Dispute decisions are permanent and visible; a reopen links to the earlier case | [V] | Lifecycle tests; DB audit trigger; journey 4 |
| Pages stay fast at 2,500 shops / 10,000 invoices | [V] | Interleaved before/after runs, [TESTING.md](TESTING.md#performance) |
| Retailers understand and use the confirmation page | [H] | Not tested with retailers |
| Distributors will pay ৳750–3,500 a month | [H] | Not tested |
| Fewer missed commitments than with informal promises | [H] | Not measured |

## 5. Validation plan [R]

Before any claim of impact:
1. Run five moderated usability sessions with distributor staff and five with retailers on the synthetic sample workspace, with consent, measuring task success and errors.
2. Run a two-week shadow pilot with one distributor alongside their existing khata. Compare promises kept, disputes found earlier and minutes per collection call.
3. Get a legal review under the Personal Data Protection Act 2026 before storing real retailer data.

Publish the results, including any negative ones, here.
