# DueMate permissioned pilot protocol

**Status: no pilot has been run.** This protocol is a proposal, not a pilot commitment or outcome.

## Purpose and question

Test whether a distributor and participating retailers can use DueMate's shared invoice-resolution record safely and consistently, and whether the workflow changes staff effort or payment-verification outcomes.

The first pilot is a **feasibility study**, not proof of causal impact or product-market fit.

## Proposed design

- One distributor, with a named owner/operator responsible for the pilot.
- Start with approximately 10–20 participating retailer shops, subject to the distributor's actual volume and consent. Do not pad the sample with synthetic/demo records.
- Four weeks total: **two weeks baseline** using the distributor's current process, followed by **two weeks using DueMate**.
- Include invoices at least seven days overdue at the start of the relevant observation window, where the retailer has been informed and has agreed to participate.
- Record all eligible cases, not only successful cases. Keep a flow count of invited, consented, excluded, unreachable, withdrawn and completed cases.
- If fewer than 30 eligible invoices have matured for a rate, publish counts and denominators only; do not overstate percentages. With one distributor and a short window, avoid statistical or causal claims.

## Readiness gates — all required before real data

1. Written approval from the distributor's authorised owner, with dates, scope, participating shops, responsibilities and a clear exit mechanism.
2. Clear retailer-facing notice and a voluntary, documented participation/consent process. Refusal must not affect normal business treatment.
3. Owner-approved privacy, retention, access and incident-handling arrangements. Obtain appropriate local legal/privacy review before processing live commercial or personal data; this protocol is not legal advice.
4. A reliable, access-controlled pilot environment with backups, restore verification, owner access review and a named incident contact. The current free-tier public demo is not sufficient evidence of dependable production readiness.
5. Staff training on disputes, opt-outs, human-help requests, payment confirmation, credit notes and the rule that a promise is not payment.
6. A frozen build/version and a written test rehearsal on synthetic data. No schema or financial-rule change during an active measurement window unless the pilot is paused and re-baselined.

## Product boundaries during the pilot

- Use retailer one-time links and staff-led browser negotiation only.
- **Do not enable automated outbound calls, SMS/OTP or live bKash.** They are not part of this pilot.
- Cash reported by staff remains pending until owner-confirmed. Only verified allocations count as received.
- A promise is an agreement record, not payment. Approved credit notes and write-offs reduce accounting balances but are not cash collection.
- Disputes, requests for human help, no-contact choices and withdrawn consent must follow the existing pause/escalation rules. No manual override to increase pressure.
- Do not use retailer capacity as a credit score, rank or sales signal. Do not expose one retailer's capacity to another retailer or to staff.
- Do not import unrelated contact lists or use the pilot for marketing.

## Measures and definitions

Pre-register the eligible population, dates and definitions before baseline starts. Use the same definitions in both periods.

| Measure | Definition | Reporting rule |
|---|---|---|
| Staff minutes per overdue invoice | Staff time spent on each in-scope invoice's follow-up during the window | Median and total; explain time-log missingness |
| Balance-confirmation rate | Eligible invoices with a retailer-confirmed balance ÷ eligible invoices invited with a valid link | Also report delivery/access failures separately |
| Verified resolution rate | Eligible invoices fully settled by verified payment allocation within the observation window ÷ eligible invoices | Credit notes, promises and write-offs are not verified payments |
| Commitment kept rate | Matured commitments with verified payment by the agreed date ÷ all matured commitments | Exclude not-yet-matured commitments from denominator; disclose exclusions |
| Partial-allocation accuracy | Reviewed partial receipts allocated to the correct invoice(s) and amount ÷ partial receipts reviewed | Record reviewer and reconciliation source |
| Dispute handling | Disputes opened, resolved, unresolved and time-to-resolution | Report counts and median only when sample permits |
| Retailer safety | Opt-outs, unwanted-contact complaints, wrong-party access, human-help requests and incidents | Report every event; do not optimise complaints away |
| Operational usability | Link failures, access barriers, support requests and staff task failures | Counts plus short anonymised observations |

For each rate, print numerator and denominator beside the percentage. Keep the baseline and pilot case definitions identical. Use a dated extract and reconciliation sign-off from the distributor owner.

## Safety and stop rules

Pause the affected workflow immediately and inform the pilot owner if any of the following occurs:

- A retailer receives another shop's invoice or personal information, or a link is sent to the wrong person.
- A payment is shown as received without owner verification, an allocation is duplicated, or ledger/settlement values do not reconcile.
- A retailer's refusal, dispute, human-help request or no-contact choice is ignored or followed by prohibited collection pressure.
- A retailer reports coercion, retaliation, confusion about what they agreed to, or repeated unwanted contact.
- A suspected security incident, credential exposure, data loss or unauthorised access occurs.
- The distributor cannot maintain the agreed data, consent, staffing or backup controls.

Do not resume until the cause is understood, affected people are informed where appropriate, the fix is verified and the pilot owner approves restart. Any severe incident remains in the final report.

## Data handling

- Use coded case IDs in analysis. Keep the identity-to-code key separate and access-controlled.
- Collect only fields necessary for the agreed measures. Do not publish raw invoices, retailer names, phone numbers, recordings, transcripts or individual balances.
- Restrict access by role. Keep an access log and a record of exports.
- Agree a retention/deletion date before the pilot. At closure, return or delete data according to the signed agreement and record the action.
- Publish only aggregated, reviewed, consented findings. Suppress small cells that could identify a shop or person.

## Pilot report template

1. Distributor profile and pilot dates (anonymised unless named consent exists).
2. Build version and deployment environment.
3. Recruitment/flow counts: invited, consented, excluded, withdrawn and completed.
4. Baseline and pilot metrics with numerators, denominators and missingness.
5. Payment reconciliation method and owner sign-off.
6. Disputes, refusals, opt-outs, complaints, incidents and stop-rule activations.
7. Staff and retailer feedback, including negative feedback.
8. Deviations from protocol and their effect on interpretation.
9. Limitations: one distributor, non-random sample, short duration, seasonality, data quality and no causal attribution.
10. What changed in DueMate and the linked commit/decision record.
11. Whether the distributor wishes to continue, stop or consider paying; do not label intent as purchase.

## Completion gate

A pilot is reportable only after a written agreement, consent records, complete baseline and intervention windows, reconciled outcomes, safety-event disclosure and owner sign-off exist. Until then, use **“pilot protocol prepared; pilot not yet run.”**
