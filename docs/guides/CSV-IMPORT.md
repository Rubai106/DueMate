# Daily Excel/CSV import

![Import result with batch number](../screenshots/import-batch-1280.png)

**Where:** *Add Records → import*. Accepts a CSV file or the first sheet of an `.xlsx`/`.xls` file. A khata photo has its own review screen: the photo beside the rows, with each row's sum and the page total checked. Money written as paid is saved as reported cash for the owner to confirm; a note stays a note.

**Template:** *Download the template* gives `shop_name,invoice_number,amount_bdt,due_date`. You don't have to use it: columns are matched by their headings, in English or Bangla (shop/customer/দোকানের নাম, invoice/bill/memo no/মেমো নং, amount/total/টাকা, due date/বকেয়ার তারিখ…), in any order. Check the match shown above the rows, and change it if a column was guessed wrong.

**Dates:** `yyyy-mm-dd`, or `dd/mm/yyyy` (also `d/m/yyyy`, `dd.mm.yyyy`, `dd-mm-yyyy`). An impossible date such as 30 February is refused.

**Before you confirm:** the summary shows rows read, rows that need checking, the total in the file and the file name. A short row, an unreadable amount or an uncertain OCR value is flagged. You must fix it, mark it checked or remove it, and the server refuses unchecked rows. **Nothing is saved until you confirm.**

**What the server does on confirm** (one transaction, locked per workspace):
- bounds the request before saving: at most 10,000 rows, shop names up to 200 characters and invoice numbers up to 100; structurally malformed requests are refused whole and save nothing;
- validates every row against your current shops and invoices;
- **creates** valid rows. An invoice number that already exists in your workspace is **skipped as "already exists"**, never duplicated. A number repeated inside the file is created once;
- reports every row as created, already exists or invalid, with the reason;
- applies trial limits to the rows it would actually create. If they would pass a limit, nothing is saved;
- records an **import batch** (number, who, when, file name, file hash, rows and taka totals) and links each created invoice to it.

**Reconciliation:** the result shows *rows in file / created / skipped* and *taka in file / taka created*. Download the **row report** (CSV) to see why each skipped row was skipped.

**Retries are safe.** Uploading the identical data again, or pressing confirm twice, is refused with the earlier batch number. Two people importing overlapping files at the same moment cannot create the same invoice twice.
