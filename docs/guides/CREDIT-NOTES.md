# Credit notes and adjustments

![Credit notes](../screenshots/credit-notes-accountant-1280.png)

A credit note lowers what a shop owes on **one invoice**. Types: returned goods, damaged goods, expired goods, scheme/promotion, trade discount, commercial settlement, other.

**What it is not:** a payment. The invoice keeps its original amount, the note never counts as money collected, and receipts are not issued for it.

## Life of a note
1. **Draft:** prepared by the owner, an accountant or staff. Find the invoice by number or shop, then enter the type, amount, what the items were, quantity (optional), the reason and a supporting reference such as a return slip or photo ID. Settled invoices cannot take a note. A note cannot exceed what is still owed after verified payments and active bKash payments.
2. **Submitted:** waiting for approval. Nothing changes yet. The retailer page shows *"a credit note of ৳X is being checked — not deducted until approved"*. A submitted note cannot be edited; withdraw it and prepare a new one.
3. **Approved:** the amount owed goes down by the note amount, the invoice's balance version moves (so an older retailer confirmation becomes stale), and if nothing is left owed the invoice is settled. Approval is refused if the balance changed since submission and the note no longer fits, for example because a payment arrived meanwhile.
4. **Rejected** (a reason is required) or **withdrawn** by its author: nothing changes.

## Who approves
- Default: **owner only**. The owner can switch to **owner or accountant** under *Credit Notes → Who approves*.
- **Nobody approves their own note**, except the owner when *"The owner may approve a note they prepared"* is on (for one-person businesses). Such approvals are labelled self-approved in the history.
- SRs cannot prepare or approve notes.

## Guarantees (enforced in the database, not just the screen)
Notes are never deleted and cannot be edited after submission. Every step is recorded in an append-only history. The invoice's credited amount always equals the sum of its approved notes; any write that would break this is refused at commit. Two people approving at once cannot over-credit an invoice. Repeating a request (double-click, retry) creates or approves once.
