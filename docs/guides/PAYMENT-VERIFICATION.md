# Payment verification

Only **verified** money reduces what a shop owes.

| What happened | How it is recorded | Counts as collected? |
|---|---|---|
| Staff or accountant records cash (*Payments*) | Pending cash | **No.** It is listed on *Payments* until the owner confirms it. |
| SR reports cash at the shop (`/sr`) | Pending cash, plus a field visit | **No.** The owner confirms it on *Payments*. The shop sees "cash is reported, your distributor has not confirmed it yet" on its own bill. |
| Owner confirms cash | Allocated to the invoice, receipt issued | Yes |
| Retailer says *"I already paid"* | A dispute ("payment claim") | No. A person checks it. |
| A bKash transaction number is noted | Note only | No |
| bKash payment link paid and verified by bKash (sandbox in this release) | Allocated after execute + query verification | Yes |
| Promise / proposed date | Commitment | **No.** A promise is not a payment. |
| Approved credit note | Reduces the amount owed | Not money: shown as *credits*, never as *collected* |

## The shop says the amount is wrong

Example: the SR reported ৳3,000, the shop says it gave ৳5,000.

1. On **Payments** the owner sees both side by side. The bill is paused, so nothing can be confirmed yet.
2. Find out what was really received. DueMate cannot know this.
3. On **Disputes**, decide with a reason and **leave the correction amount empty**. A correction creates a credit note, which would take the money off the bill a second time.
4. On **Payments**, reject the wrong ৳3,000, record ৳5,000 and confirm it. The balance falls once and the shop sees a receipt.

Safeguards: the same cash report sent twice (double-click, lost connection) is recorded once. A payment larger than the amount owed is refused, or flagged as overpayment. Cash reports cannot be confirmed across workspaces. An owner can reverse an allocation with a reason, and the reversal is recorded.
