# Payment verification

Only **verified** money reduces what a shop owes.

| What happened | How it is recorded | Counts as collected? |
|---|---|---|
| Staff or accountant records cash (*Settlement*) | Pending cash | **No.** It is listed under *Waiting for your check* until the owner confirms it. |
| SR reports cash at the shop (`/sr`) | Pending cash, plus a field visit | **No.** The owner confirms it in *Settlement*. |
| Owner confirms cash | Allocated to the invoice, receipt issued | Yes |
| Retailer says *"I already paid"* | A dispute ("payment claim") | No. A person checks it. |
| A bKash transaction number is noted | Note only | No |
| bKash payment link paid and verified by bKash (sandbox in this release) | Allocated after execute + query verification | Yes |
| Promise / proposed date | Commitment | **No.** A promise is not a payment. |
| Approved credit note | Reduces the amount owed | Not money: shown as *credits*, never as *collected* |

Safeguards: the same cash report sent twice (double-click, lost connection) is recorded once. A payment larger than the amount owed is refused, or flagged as overpayment. Cash reports cannot be confirmed across workspaces. An owner can reverse an allocation with a reason, and the reversal is recorded.
