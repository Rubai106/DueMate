# Business model

Labels as in [RESEARCH-AND-VALIDATION.md](RESEARCH-AND-VALIDATION.md): **[P]** published, **[A]** assumption, **[H]** hypothesis, **[R]** recommendation. Detailed tables: [../BUSINESS/BUSINESS-MODEL.md](../BUSINESS/BUSINESS-MODEL.md), [../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md](../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md), [../BUSINESS/MARKET-SIZING.md](../BUSINESS/MARKET-SIZING.md). There is no revenue, customer or partner to report.

## Who pays

**[A]** The distributor pays a monthly subscription. Retailers never pay; their link, disputes and requests for a person are free. DueMate does not:
- take a share of collections;
- charge per promise;
- sell contact data;
- pay staff incentives tied to amounts promised.

Each of these would reward pressure on retailers, and we want retailers to stay free to say no.

## Price tests [H]

No distributor has agreed to a price, and nobody is charged.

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

## Why an owner might pay [A]

A distributor often keeps only ৳1–2 from every ৳100 of goods sold, and existing tools do not check the cash of each sales representative (SR) ([MicroSave, May 2026](https://www.microsave.net/2026/05/14/why-bangladeshs-supply-chains-still-run-on-cash-despite-digitization/)) **[P]**.

At that margin, earning back a lost ৳2,000 takes ৳1,00,000–2,00,000 of sales. The ৳2,000 is an example. We do not know how often cash goes missing.

- **Worth it:** Route (৳1,500) pays for itself if it prevents one ৳1,500 loss a month, or saves five staff hours at ৳300.
- **Not worth it:** if a business loses no cash and saves no time, it should not buy DueMate.

## When to choose what

Vendor pages read on 23 December 2026, not tested. Prices can change.

| Choose | When |
|---|---|
| [KarbarX](https://karbarx.com/?lang=en) | You need stock, billing, accounts and automatic Bangla calls in one product. It is on sale today, and it does more than DueMate |
| [TallyKhata](https://www.tallykhata.com/en/khata-features/) | You need a simple digital khata |
| A distribution system (DMS) | You need orders, delivery and stock for a large field team |
| **DueMate** | You keep your present books, and the problem is SR cash and shops that disagree |

First-year list price at the ৳1,500 level: KarbarX ৳28,000 (12 months plus ৳10,000 onboarding), or ৳25,000 on its yearly plan. DueMate would be ৳18,000 at a price nobody has agreed to. One-off packages become cheaper than either over time.

## Cost to win a customer [A]

| If this many trials become customers | Cost to win one | Months to earn it back |
|---:|---:|---:|
| 1 in 2 | ৳6,000 | 5.7 |
| 1 in 4 | ৳12,000 | 11.5 |

This assumes 10 hours of visits and setup for each trial, at ৳300. Payback uses ৳1,044 a month: the ৳944 contribution plus ৳100 of setup already counted here. With ৳30,000 of monthly overhead, 32 Route accounts are needed to break even.

## First 90 days (a plan, not a forecast)

1. **Weeks 1–2:** ten conversations with distributors in one town the team can visit.
2. **Weeks 3–6:** two side-by-side trials on one SR route each, after a privacy check. The khata stays in use.
3. **Weeks 7–10:** ask both for one paid month.
4. **Week 12:** continue only if at least one renews and support stays under 45 minutes a month for each account.

More detail: [Go to market](../BUSINESS/GO-TO-MARKET.md).

## A second country

**No country is chosen.** The problem looks similar in both places below, but no buyer there has been asked.

| | India | Nepal |
|---|---|---|
| What a source says | Distributors typically give retailers [7–15 days](https://kirana.club/resources/gt-credit-risk-collections) (trade blog, March 2026) | A dealer had [over Rs 20 million](https://english.onlinekhabar.com/nepali-market-credit-cycle-control.html) left to collect (news, February 2023). Much trade still runs on [verbal assurances](https://english.ratopati.com/story/75180/goods-gone-money-not-coming-in-the-economic-risks-posed-by-the-credit-crisis) (news, August 2026) |
| What it does not prove | The blog cites no source, and it says nothing about SR cash | How common this is, or credit days from distributor to shop |
| Against going | Khatabook, OkCredit, Bizom and AI callers are already there | Smaller market, and all text needs Nepali |
| First question to ask | "Who checks your salesman's cash, and how?" | The same |

What the product has today:

| Ready | Not ready |
|---|---|
| Five markets are described in [lib/market.ts](../lib/market.ts); **only Bangladesh is switched on** | Dhaka time is fixed in 34 files, and the taka sign is on most screens |
| Adding two currencies together is refused ([test](../tests/partner-market-0231.test.ts)) | Phone checks accept only Bangladeshi numbers |
| Contact hours are a setting for each business | Hindi or Nepali text, local payments, tax and privacy law |

The plan is one program and one database for each country, with a local partner. Debt records are never pooled across countries.

## NRB (non-resident Bangladeshi) angle

This section is realistic and claims no partnerships.

- **[H]** NRB investors and family businesses: Bangladeshi diaspora members who own or fund distribution businesses at home could use a read-only view of verified collections and disputes. This works without moving money: the owner shares a link to the reports. Not built as a separate product, and not tested.
- **[R]** Remittance-linked settlement, such as an NRB paying a retailer's bill, would need a licensed payment partner and Bangladesh Bank rules. It is out of scope; DueMate holds no funds.
- **[A]** Other countries: see [A second country](#a-second-country).

## What must be true [H]

- Distributors see disputes and broken promises as costly enough to change their process.
- Retailers will tap a link or confirm in person.
- Staff will record outcomes honestly when nothing rewards a recorded "yes".

Each is to be tested by the plan in [RESEARCH-AND-VALIDATION.md](RESEARCH-AND-VALIDATION.md#5-validation-plan-r).
