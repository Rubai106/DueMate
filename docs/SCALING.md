# Growing from 1 to 1,000 distributors

23 December 2026. DueMate runs one program and one database. That is enough to start. This page says what breaks next, and which parts are measured.

## What was measured

51 businesses, 12,500 shops and 60,000 bills, all made up. Each signed-in owner opened the main pages and reported cash. **One ordinary PC** (Ryzen 5 3400G, 14 GB) ran the program, the database and the test together. This is not the live site.

| Owners at once | Typical page, before | Typical page, now | Slowest 5% begin at, now |
|---:|---:|---:|---:|
| 1 | 0.40 s | **0.24 s** | 0.49 s |
| 10 | 1.50 s | **1.15 s** | 1.46 s |
| 25 | 4.64 s | **2.97 s** | 4.49 s |
| 50 | 9.44 s | **7.61 s** | 8.29 s |

One owner with 2,500 shops and 10,000 bills:

| Page | Before | Now |
|---|---:|---:|
| Today | 3.1 s | 1.5 s |
| Who to contact | 5.6 s | 3.8 s |
| Payments | 2.5 s | 0.9 s |
| Retailers | 3.3 s | 1.7 s |

- **Correct under load:** no errors, no page showed another business, all 46 accepted cash reports were saved once, no balance moved, and a separate ledger check afterwards found nothing.
- **Too slow under load:** at 10 owners at once a typical page takes more than a second. At 25 and above it is not comfortable to use.
- **What made it faster:** the small counts in the menu read every bill several times for each page. They now read them once. The results are [compared with the old method](../tests/menu-counts.test.ts).

The first table is one 12-second run for each row; the second is the middle of five openings. Small differences mean nothing. Raw results: [before](evidence/load-many-workspaces-before.json), [now](evidence/load-many-workspaces.json). To repeat it, run [the script](../scripts/load-many-workspaces.mjs) on a local `_demo` database.

## What breaks, and what to change

The first row is how our free host works today. The second rests on the test above. The rest is our estimate.

| Distributors | What breaks first | Change |
|---:|---|---|
| **1** | The free host sleeps after about 15 minutes | One paid server that stays on |
| **10** | A very large business waits seconds for a page | Sort and page the contact list in the database |
| **100** | One program cannot serve everyone at a busy hour | Several copies of the program, a larger database, and a limit on total connections (10 for each copy today) |
| **1,000** | One database does all the work | Keep running totals for each bill, updated with the payment; read-only copies for reports; a separate worker for messages to partner systems |

Money checks stay on the main database at every size. A slower page is acceptable; a wrong balance is not.

**Before running several copies.** Sign-ins and money are in the database. Three small things live inside each copy: the limit on receipt checks, timers that recheck bKash, and the AI call station's status. With two copies the receipt limit doubles and the station may look switched off. Two copies have not been tested.

## Cost as it grows

Estimate for one Route account (৳1,500 a month), using the [price file](../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md): hosting of ৳1,560 shared by all accounts, plus ৳400 each for support, setup and backup.

| Accounts | Cost for each | Left from ৳1,500 |
|---:|---:|---:|
| 1 | ৳1,960 | −৳460 |
| 10 | ৳556 | ৳944 |
| 50 | about ৳431, if the same server is enough | about ৳1,069 |

The load test suggests the same server would **not** be enough if 50 owners worked at the same moment, so the last row is a best case. After ten accounts, support time costs more than servers. Easy setup matters more than cheaper hosting.

## A second country

One program and one database for each country. Records are never pooled, so no ledger ever mixes currencies. What is ready and what is not: [Business model](BUSINESS-MODEL.md#a-second-country).
