# DueMate • Product transformation review

18 December 2026 • Review branch from 12b4192 • No deployment or merge

## Decision

Pilot the reconciliation and agreement workflow with a distributor who already extends trade credit. Use the human-led brief, typed review and private bill link. Do not pitch autonomous outbound calling. The branch has passed local synthetic checks. It has no measured commercial or field outcome.

## What changed and why

The original queue emphasized ranking and a demo. Follow-up results were difficult to record against the right invoice. Later cases could disappear behind the 100-row display limit. Some messages overstated what the ledger had saved. The [Bangladesh evidence](../RESEARCH/BANGLADESH-PROBLEM-RESEARCH.md) distinguishes supplier credit from retail customer credit. The [literature](../RESEARCH/ACADEMIC-LITERATURE-MATRIX.md) gives limited support for indiscriminate reminders and no basis for trusting speech alone with money.

| Release note | Reason and boundary |
|---|---|
| Overview shortcuts and next onboarding step | Start with exceptions and private handover. The full navigation remains. |
| Search all cases, paging and invoice brief | See remaining amount, overdue time, priority, recorded consent, previous promise, latest call when available and latest staff result. The full weekly limit stays off the new staff brief. |
| Human-led outcomes | Dated review for missed or deferred contact, discussion without financial effect, human help, dispute or shop withdrawal. No artificial provider outcome, call duration or automatic dialing. |
| Typed review together | Eligible bill opens its own browser conversation. Deterministic checks precede read-back, explicit assent and separate server lock. The existing retailer-link flow still allows independent confirmation. No forced second approval for every agreement. |
| Optional voice | Audio off initially. Transcript must be reviewed and submitted. No default voice submission or premature saved message. A stop or dispute acts when submitted. |
| Dispute and retailer clarity | Current amount and terms, editable proposal, warning on reopening a held bill, reviewer evidence and actual resolution state. Adjustments and verified receipts remain distinct. |

No product module was removed. See [keep and merge decisions](../AUDIT/FEATURE-KEEP-MERGE-REMOVE.md), [product audit](../AUDIT/PRODUCT-AUDIT.md), [role guide](../AUDIT/WORKFLOW-MAP.md), [calling comparison](../AUDIT/UX-FINDINGS.md), [technical findings](../AUDIT/BUG-AND-TECHNICAL-FINDINGS.md), [product gaps](../RESEARCH/PRODUCT-GAP-ANALYSIS.md), [prior art](../RESEARCH/COMPETITOR-AND-PRIOR-ART.md) and [novelty limits](../RESEARCH/NOVELTY-ASSESSMENT.md).

## Verification and release gate

[QA and performance](../AUDIT/QA-AND-PERFORMANCE.md) records 1,149 passing tests, typecheck, production build, two migration paths, eight local journey groups and the observed read-latency regression. No known blocking failure in the exercised local paths. This is not a production sign-off.

Use [installation](../docs/archive/INSTALL.md), [configuration](../docs/archive/ENVIRONMENT.md), [security](../SECURITY.md) and [deployment](../DEPLOY.md) with these additions.

1. Preserve the existing Node/PostgreSQL topology. No new required environment variable, paid add-on or provider. Keep live dispatch disabled. Review public origin, trusted proxy hops, tenant roles, TLS, secure cookies, receipt and link secrets and provider handling. Never reuse demo flags or secrets.
2. Before deployment, take a verified backup and rehearse restoration separately. Run migrations 0030 and 0031 once before serving new code. Review table privileges. Keep immutable reports private. Check readiness, permissions and sample totals in staging. Do not seed live data.
3. Roll forward on failure. New evidence tables intentionally reject destructive down migrations. An old app may ignore new callbacks. Suspend outbound work during rollback, preserve new decisions, and reconcile the ledger before restoring traffic. Verify scheduled jobs separately.
4. CI listens for main, release branches and PRs into main. The requested astra branch alone is outside those triggers. Require independent CI, load review and a restore drill before a production decision.

## Four-minute judge walkthrough

Use two private sessions and a newly seeded disposable instance only. Prepare all data in advance. No audio or external phone service is needed.

1. **0–45 seconds.** Show unpaid, pending and received amounts. In Call Queue, find the synthetic 40,000-taka bill. Explain why it is prioritized. Show where staff check permission.
2. **45–105 seconds.** On the browser demo enter ২৫০০০ টাকা followed by today's Dhaka date in YYYY-MM-DD format. The rehearsal fixture has only 20,000 of room. Show the refusal and absence of a lock action. If an eligibility gate blocks the demo, explain it and use the retailer link.
3. **105–165 seconds.** In the retailer session propose 20,000, read back the invoice, date and unchanged balance, then confirm. Verify the reference. Show the staff promise board. No cash has moved.
4. **165–210 seconds.** Record 5,000 cash. Have the owner confirm it. Verify 35,000 outstanding and inspect the payment receipt.
5. **210–240 seconds.** On a different disposable open bill report a return through the brief. Show paused collection and the decision screen. Explain why a note cannot deduct money. End with the proposed field test.

## Judge questions

- **Why use this alongside a khata?** A challenge can block collection before another employee contacts the shop. Both sides can distinguish an intended payment from a verified allocation.
- **What does AI decide?** It can help with transcription and clarification. The server validates current balance, date, capacity and authorization. A model marker cannot independently record a commitment.
- **Does the receipt prove consent or payment?** Verification checks recorded facts. A commitment receipt does not establish payment, identity, legal enforceability or free consent.
- **What if the retailer refuses?** Pause collection for review, or withdraw call permission. No repeated automatic call is scheduled by the report.
- **Why would a distributor pay?** The [business case](../BUSINESS/BUSINESS-MODEL.md) tests close-out time and reconciliation costs. [Pricing](../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md), [market scenarios](../BUSINESS/MARKET-SIZING.md) and [adoption plan](../BUSINESS/GO-TO-MARKET.md) are unvalidated.

## Evidence-weighted self-assessment

| Category | Points | Evidence and missing proof |
|---|---:|---|
| Innovation | 15/20 | Joint agreement, capacity, protection and separate payment evidence. No exclusivity proof. |
| Technical execution | 16/20 | Tests, transaction boundaries and browser assertions. Read latency, hosting, restoration and provider validation remain. |
| Business and global readiness | 11/20 | Cost sensitivities and initial segment. No renewals, verified distributor census or second-market deployment. |
| Impact and ethical AI | 13/20 | Agency, disclosure, text fallback and holds. No measured harm reduction, dialect study or collections lift. |
| Scale and NRB collaboration | 5/10 | Reproducible small load and proposed reviewer roles. No sustained scale evidence or confirmed partner. |
| Presentation | 8/10 | Rehearsed components and bounded demo script. No independently scored presentation or updated film. |
| Total | 68/100 | Internal estimate only. No official judging or comparable baseline score. |

## Remaining work

Before a field pilot, validate current provider retention and deletion, channel-specific consent and local calling requirements. Native dialling, staff note dictation and autonomous calls remain outside the branch. Confirm phone ownership privately. Field-test low-end phones, shared access, offline failure, assistive technology and representative routes. Validate staff resolution evidence and counteroffer needs before building a separate inbox. Verify real import quality and provider sandbox permissions, audit repeated contact across external channels, profile larger tenants and background jobs, and repeat CI on supported hosted infrastructure. Obtain independent security review, actual payment-provider terms and measured distributor renewals. No production data, outside contact, commercial trial, slide deck refresh or live deployment was part of the verification.
