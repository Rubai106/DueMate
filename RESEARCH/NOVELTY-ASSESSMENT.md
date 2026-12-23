# A claim a judge can test

**Reported is not received.** When an SR reports cash, the shop sees the same entry. The balance does not move until the owner confirms it. If the shop disagrees, the bill is paused and both accounts stand side by side.

The parts are not new, and we do not claim to be first ([comparison](COMPETITOR-AND-PRIOR-ART.md#side-by-side)). To test it, follow [the pictures](../docs/evidence/reported-cash/) or run `scripts/reported-cash-check.mjs`.

A second contribution is the interaction between a shop-controlled weekly limit, an invoice-level hold and separate evidence for commitments and payments. A staff account can write down what happened without minting money or treating a discussion as agreement. Try to break the claim with two concurrent commitments, a challenge after partial payment and a withdrawal during review.

| Component | Existing practice | What the branch contributes | Boundary |
|---|---|---|---|
| Reported cash | Digital receipts; pausing when a buyer says it paid | Shop, SR and owner see one entry; it counts only after the owner confirms; disagreement pauses the bill | Cash nobody records stays invisible |
| Promise Lock | Payment plans and reminder dates | More explicit terms, unsaved stage and remaining balance around existing server checks | Limits only cover recorded relationships. No guarantee of income or repayment. |
| Two-way review | Negotiation and receipts | Joint typed review on a specific eligible bill, distinct from a staff report | Staff-operated interface cannot prove who typed. Retailer link offers separate session, no mandatory owner countersignature. |
| Dispute first | Case handling and ledger corrections | Report to hold, decision, reviewer and resulting financial state | Approval of credit remains separate. A decision does not establish factual truth. |
| Voice | Transcription and speech synthesis | Review transcript before interpreting, text by default | No demonstrated dialect accuracy or proprietary model. |

Existing mechanisms include atomic locking, capacity checks, receipt verification, reversal and consent. This branch improves their use together. There is no patent clearance, first-in-market claim or evidence of competitive exclusivity. A defensible advantage would require measured usability, trusted deployments and integration quality.
