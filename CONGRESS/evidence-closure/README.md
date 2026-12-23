# DueMate — evidence-closure plan

**Prepared:** 15 December 2026  
**Code baseline:** `main` v0.23.13, commit `3d95c64` (Step 4 pack integrated; see JUDGE-QA-AND-SAFEGUARDS.md)  
**Purpose:** close the five human-evidence gaps that limit the Congress case. This is an execution plan, not evidence that the work has happened.

## Current position — stated plainly

The repository has a substantial automated engineering record. The latest GitHub Actions run checked for this baseline is [run #180](https://github.com/Rubai106/DueMate/actions/runs/49534894004): 1,121 tests passed, 0 failed, 0 skipped; build/typecheck, browser-interactions and cash-review jobs all passed.

That does **not** establish product-market fit or real-world safety. As of this plan's preparation, the following have **not** been completed:

| Evidence area | Current status | What would count as evidence |
|---|---|---|
| Distributor discovery and willingness to pay | Not completed | Dated interviews, numeric unaided price answers, buying-role and decision evidence |
| Real distributor/retailer pilot | Not completed | Written pilot agreement, consent, baseline, measured pilot outcomes and limitations |
| Independent Bangla evaluation | Not completed | Independent native-speaker annotations of a held-out, consented set and reproducible results |
| External application-security assessment | Not completed | Independent assessor's scoped report, remediations and retest record |
| NRB collaboration | Not completed | A permissioned contribution by a non-resident Bangladeshi that produces a documented product or research change |

A blank form, a prepared protocol, an introductory conversation, an informal compliment, an internal code review, or a synthetic test is **not** a substitute for the evidence in the final column.

## Work packages

1. [Distributor discovery and willingness-to-pay study](DISTRIBUTOR-DISCOVERY.md) — recruit a small, clearly described sample; learn the existing process before showing DueMate; capture numeric price thresholds and buying authority.
2. [Permissioned pilot protocol](PILOT-PROTOCOL.md) — four-week, one-distributor feasibility pilot with a two-week baseline and two-week DueMate period; define denominators and safety stop rules before starting.
3. [Independent Bangla evaluation](BANGLA-EVALUATION.md) — an independent, blinded review of real consented Bangla speech and retailer-facing language, separate from the synthetic regression suite.
4. [External application-security assessment](EXTERNAL-SECURITY-ASSESSMENT.md) — a qualified third-party review in an isolated staging environment, with a written scope and retest.
0. [Final-week pack](FINAL-WEEK-PACK.md) — the short version: a three-minute demo, a ten-minute distributor talk and the NRB request.
5. [NRB contribution plan](NRB-COLLABORATION.md) — request one specific review from a non-resident Bangladeshi and record the contribution, resulting change and attribution permission.

The older [RC4 validation packet](../rc4/validation-packet.md) is retained as a dated historical instrument. These v0.23.12 work packages are the current execution plan.

## Recommended sequence

| Order | Gate | Do not proceed until |
|---|---|---|
| 0 | Owner and privacy preparation | Named internal owner, participant information sheet, consent wording, secure record location, approved demo/staging environment |
| 1 | Distributor discovery | At least five completed, properly recorded exploratory interviews; aim for 8–12. Do not call this statistically representative research |
| 2 | Pilot readiness | One written distributor agreement; retailer/staff notice and consent; hosting, backup, access, incident and data-retention arrangements approved |
| 3 | Pilot | Complete baseline and pilot windows; reconcile denominators; record all safety events; separate verified cash from promises, credits and write-offs |
| 4 | Bangla evaluation | Independent reviewers, frozen held-out set, adjudication process and acceptance thresholds agreed before scoring |
| 5 | Security assessment | Independent scope agreed; test only the authorised staging target; critical/high findings fixed and retested before any production claim |
| 6 | NRB contribution | A specific contribution is completed, permissioned and linked to a tangible change |

Some work can run in parallel: distributor interviews and Bangla-reviewer recruitment can start while the security assessor is being selected. A live pilot must wait for its readiness gate.

## Rules for evidence integrity

- Keep participant names, phone numbers, invoices, retailer recordings, raw transcripts, consent forms and security reproduction details **out of this public repository**. Store them in an access-controlled location approved by the project owner.
- Use participant codes in analysis. Publish only aggregated, minimised, consented and reviewed material.
- Do not fabricate, backfill or infer interviews, price responses, pilot outcomes, reviewer qualifications, security findings, NRB affiliations or endorsements.
- Keep each evidence item tied to its date, method, denominator, version of DueMate, environment and owner.
- Report negative and null results. Do not remove complaints, refusals, opt-outs, failed tasks or unresolved security findings from the report.
- Do not treat a retailer promise, pending cash declaration, credit note, write-off or sandbox transaction as verified money received.
- Do not activate automated outbound calling, SMS/OTP or live bKash as part of this plan. They are not required to run the proposed browser-link pilot.
- No public score uplift is earned by adding these documents. Score only changes when the underlying evidence exists and can be checked.

## Evidence register template

Create one private record per activity with these fields:

| Field | Required entry |
|---|---|
| Evidence ID | Stable code, e.g. `DISC-001`, `PILOT-001`, `BN-001`, `SEC-001`, `NRB-001` |
| Date and version | Date, DueMate commit/release, test or pilot environment |
| Owner | Responsible team member |
| Method | Interview, pilot observation, held-out evaluation, security assessment or expert review |
| Participants / assessor | Consent-safe code and relevant role/qualification |
| Evidence location | Private controlled location; never a public personal-data link |
| Result | Findings with numerator, denominator and uncertainty where relevant |
| Limitations | Missing data, sampling, environment, conflicts and deviations |
| Follow-up | Change, issue/PR, retest, owner and due date |
| Publication consent | Yes/no and exact attribution permission |

## Decision rule for the Congress submission

Until the corresponding evidence is complete, use the wording **“planned”, “not yet measured”, “not independently evaluated”** or **“not completed”**. Do not write “validated”, “pilot-proven”, “Bangla-accurate”, “externally audited”, “NRB-backed” or “customers are willing to pay” based on this plan alone.
