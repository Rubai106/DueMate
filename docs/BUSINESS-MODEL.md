# Business model

Labels as in [RESEARCH-AND-VALIDATION.md](RESEARCH-AND-VALIDATION.md): **[P]** published, **[A]** assumption, **[H]** hypothesis, **[R]** recommendation. Detailed tables: [../BUSINESS/BUSINESS-MODEL.md](../BUSINESS/BUSINESS-MODEL.md), [../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md](../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md), [../BUSINESS/MARKET-SIZING.md](../BUSINESS/MARKET-SIZING.md). There is no revenue, customer or partner to report.

## Who pays

**[A]** The distributor pays a monthly subscription. Retailers never pay; their link, disputes and requests for a person are free. DueMate does not:
- take a share of collections;
- charge per promise;
- sell contact data;
- pay staff incentives tied to amounts promised.

Each of these would reward pressure on retailers, which goes against Retailer Agency.

## Price tests [H]

| Tier | Monthly | Assumed limits |
|---|---:|---|
| Solo | ৳750 | 75 active shops, 2 staff |
| Route | ৳1,500 | 250 shops, 6 staff |
| Branch | ৳3,500 | 750 shops, 15 staff |

**[P]** For comparison, packaged Bangladeshi distribution software is listed at roughly ৳12,500–25,000 one-off ([BDStall](https://www.bdstall.com/details/erp-distribution-management-software-45250/)).

**[A]** At an assumed ৳300 an hour, the Route tier pays for itself if it saves five staff hours a month. Hosting and support at about 10 tenants are estimated at ৳556 per Route account, a 62.9% contribution before overhead. With one tenant, the account loses money. All cost figures are list-price references or allowances, not bills.

## Costs that need approval before any spending

- Paid speech or transcription (Groq; currently optional and off by default).
- Telephony (Twilio; frozen).
- Production hosting above the free tier.
- bKash merchant processing (needs a contract).

The pricing file gives the arithmetic. Nothing has been bought.

## NRB (non-resident Bangladeshi) angle

This section is realistic and claims no partnerships.

- **[H]** NRB investors and family businesses: Bangladeshi diaspora members who own or fund distribution businesses at home could use a read-only view of verified collections and disputes. This works without moving money: the owner shares a link to the reports. Not built as a separate product, and not tested.
- **[R]** Remittance-linked settlement, such as an NRB paying a retailer's bill, would need a licensed payment partner and Bangladesh Bank rules. It is out of scope; DueMate holds no funds.
- **[A]** Expanding into similar markets (Nepal, Pakistan, Indian states) would need local language, currency and calendar settings, local legal review and a local partner, starting as a separate country configuration. Debt and contact records are never pooled across markets.

## What must be true [H]

- Distributors see disputes and broken promises as costly enough to change their process.
- Retailers will tap a link or confirm in person.
- Staff will record outcomes honestly when nothing rewards a recorded "yes".

Each is to be tested by the plan in [RESEARCH-AND-VALIDATION.md](RESEARCH-AND-VALIDATION.md#5-validation-plan-r).
