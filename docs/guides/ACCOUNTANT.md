# Guide for the accountant

**What you can do:** import invoices, record and review payments, prepare credit notes, review SR field visits, export the ledger. Approving credit notes needs the owner, unless the owner has chosen *"Owner or accountant"* under *Credit Notes → Who approves*. Even then you never approve a note you prepared yourself.

## Every day
1. **Add Records → import** the day's sales export. Check the column match, fix or remove the rows marked for checking, then confirm. Download the row report if anything was not imported. See [CSV-IMPORT.md](CSV-IMPORT.md).
2. **Call Queue → "Waiting for your check"** lists cash reported but not yet confirmed, credit notes waiting and field visits to review. None of it counts as collected.
3. **Settlement:** record cash you received. The owner confirms it before it counts.
4. **Routes & SRs → Field visits:** read what SRs recorded and mark each one reviewed, with a note on what you did. Reviewing does not turn an SR's note into a retailer confirmation or a payment.

## Credit notes
See [CREDIT-NOTES.md](CREDIT-NOTES.md). Prepare a note against one invoice; it changes nothing until approved.

## Reports
*Overdue Ageing* groups unpaid invoices by days past their due date (not yet due, 1–7, 8–15, 16–30, more than 30). Disputed and in-review balances have their own columns and are not in the outstanding figure. You can filter by shop, route, SR and status, and drill into a bucket. **Export ledger CSV** gives every invoice with each component in its own column. Text cells that start with `=`, `+`, `-` or `@` are prefixed with `'`, so a spreadsheet will not run them as formulas.
