# Reproduce the capacity refusal

Use separate staff and retailer browser profiles. Set up an owned loopback demo database per [DEPLOY.md](../DEPLOY.md). Reset it on rehearsal day, start the production build and run `npm run rehearse` against the same database. Dates follow Asia/Dhaka. Rebuild the fixture for 26 December.

| Action | Observable outcome |
|---|---|
| Open STAGE-250 as distributor 2 | The original amount is ৳40,000. Its due date is five days before the fixture date. |
| Request ৳25,000 on INV-225 | HTTP 400. Only ৳20,000 is outstanding. |
| Request ৳25,000 on STAGE-250 for today | HTTP 409. A linked distributor already holds ৳30,000 this week against the synthetic ৳50,000 limit. The staff response contains no fitting amounts or other tenant details. |
| Retailer privately proposes and confirms ৳20,000 | HTTP 201 with a dated commitment reference. The unagreed remainder requires separate arrangements. |
| Staff record and owner confirms ৳5,000 fixture cash | The payment reference documents the allocation. Outstanding becomes ৳35,000. |
| Retailer declines further collection | RETAILER_HOLD. A new staff commitment returns HTTP 409. |

If a browser drops during confirmation, reload the retailer record and inspect its history before retrying. The transaction suite separately exercises the last-room race, disputed balances and a delivery extension into an already-full week.

Local release candidate `41d235e78a50e4b0b7fdf1aa24881c731a21701a`.
