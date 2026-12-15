# DueMate — Business Model and Market Case

*Congress 2026 · Team SCREWERS · FinSphere. Written 14 December 2026 against
v0.23.0, since merged and live as v0.23.1 (`main` `c834740`, PR #23);
current release v0.23.15 (final polish on the v0.23.11 UI/UX alignment
audit / v0.23.10 simplification pass; public demo
https://duemate-5gbr.onrender.com serves the last deployed release,
which may lag v0.23.15 until deployed and verified, free demo-grade
hosting).
Maps to: Business + Global (20), Scalability + NRB (10).*

> **Honest limits, up front.** DueMate has **no real-customer pilot, no
> interviews, no measured willingness to pay, no NRB collaborator, no
> native-speaker review of its Bangla, and no external security audit.**
> bKash is **sandbox-only**; there is **no automated outbound calling**.
> Everything below separates (a) sourced public facts, (b) third-party
> estimates, and (c) our own untested assumptions. We deliberately publish
> **no TAM/SAM/SOM figure**: the public inputs conflict (see §2) and we have
> no primary data to resolve them, so any single number would be invented.

## 1. Who pays, for what

The proposed payer is the **small/mid-sized FMCG distributor** — the party
who carries the receivable, pays staff to chase it, and loses working
capital while invoices age. The retailer pays nothing and needs no account:
they open a signed, single-use, 24-hour link, check the bill in Bangla or
English, and confirm, dispute, ask for a person, or propose a repayment
amount and date. Charging the retailer would tax the party whose honest
capacity signal the whole system depends on.

What the distributor buys is not "AI calling" and not credit scoring
(DueMate does neither — see [IMPACT-AND-ETHICAL-AI.md](IMPACT-AND-ETHICAL-AI.md)).
It is a shared, checkable record of trade credit:

- ledger and overdue ageing (not due / 1–7 / 8–15 / 16–30 / >30 days,
  disputed and pending amounts kept separate), balances always derived from
  records, never typed over;
- **Promise Lock** — a retailer's commitment is accepted only inside a
  weekly capacity the retailer sets themselves, optionally shared across
  distributors by consent; staff never see the figure, and there is no
  capacity-dependent offer list to infer it from;
- owner-verified cash settlement (single and split allocation, append-only
  audit, per-line reversal) — staff-reported cash counts only after owner
  confirmation;
- disputes that pause collection pressure first; credit notes that are
  never counted as money received;
- Excel/CSV import with English/Bangla column mapping and handwritten
  khata-photo OCR behind an uncertain-row human review gate;
- v0.23.0: immutable daily receivables snapshots with trend/ageing
  movement, a period close-out that shows its discrepancy instead of
  hiding it, a complete workspace export with a SHA-256 manifest, and
  configurable plans/entitlements with real AI-usage metering.

## 2. Market context — sourced, dated, and conflicting where it conflicts

| Claim | Type | Source (date) |
|---|---|---|
| FMCG market ≈ US$4bn in 2023–2025, <1% of GDP, ~7–8% CAGR over a decade; ~97% of trade through small traditional outlets | Third-party estimate | The Business Standard, FMCG comparative analysis (2025): https://www.tbsnews.net/supplement/fmcg-markets-comparative-analysis-bangladesh-and-indonesia-1343871 |
| FMCG market Tk 11.35 lakh crore in FY2024 (Tk 9.35 lakh crore FY2022, ~10.1% CAGR), food & beverage 51.3% | Third-party estimate — **conflicts with the row above by an order of magnitude**; the two clearly use different definitions (branded FMCG vs total consumer-goods throughput). We do not average or pick one. | The Business Standard, consumer-market supplement (2026): https://www.tbsnews.net/supplement/bangladeshs-consumer-market-ready-its-next-leap-1529106 |
| ~2 million people in FMCG micro-merchant retail transacting >US$18.42bn/yr, largely cash-based and underserved by digital finance | Survey-based estimate, **old** (2017/18 fieldwork) — directionally useful, not current | UNCDF, Landscape Assessment of Retail Micro-Merchants in Bangladesh (2018): https://www.uncdf.org/article/6396/landscape-assessment-of-retail-micro-merchants-in-bangladesh-bengali ; launch coverage, Financial Express, 18 May 2018: https://today.thefinancialexpress.com.bd/print/uncdf-conducts-survey-on-groceries-1526582505 |
| ~1.2 million retail outlets, more than half reached via distributors rather than directly by manufacturers | Secondary estimate in an opinion/analysis piece — weakest source in this table, labelled as such | Future Startup, receivable-based financing analysis (4 Jun 2026): https://futurestartup.com/2026/06/04/how-receivable-based-financing-can-reduce-the-sme-financing-gap-in-bangladesh/ |
| Formal SME credit supply US$18.5bn vs US$36.1bn unmet demand; 32% of formal SMEs fully credit-constrained, 16% partly | IFC survey estimate (2017), via ADB sector assessment | ADB, Sustainable Economic Recovery Program sector assessment, citing IFC Enterprise Finance Gap Survey 2017: https://www.adb.org/sites/default/files/linked-documents/54307-001-ssa-02.pdf |
| MSME unmet financing need ≈ US$2.8bn; ~60% of women-led SMEs outside formal credit | IFC estimate, different vintage/definition from the row above — the gap between US$2.8bn and US$36.1bn is itself evidence that "the SME credit gap" is definition-sensitive | Financial Express column on SME Finance Policy (2025), citing IFC: https://thefinancialexpress.com.bd/views/columns/facilitating-financing-msmes-under-sme-finance-policy |
| 24 crore registered MFS accounts by Feb 2025 (more than population — multiple/inactive wallets); ~Tk 5,883 crore/day moved in 2025; bKash claims 4.20 crore active users and ~10 lakh accepting merchants | Bangladesh Bank data as reported; bKash figures are company claims | The Daily Star, 11 Jul 2026: https://www.thedailystar.net/business/news/tk-6000cr-moves-daily-not-every-wallet-winning-4220811 |
| 54.8% of households had internet access in FY2024–25 (43.6% the year before); smartphone use 72.8% | Official survey (BBS ICT Access & Use Survey) as reported | Financial Express, 27 Aug 2025: https://today.thefinancialexpress.com.bd/print/internet-smart-phone-users-up-in-country-1756231342 |
| Only 48.9% of individuals personally use the internet (Jul–Sep 2025, 61,632 households) | Official survey (BBS) as reported | Dhaka Tribune (2025): https://www.dhakatribune.com/bangladesh/bangladesh-others/399044/bbs-nearly-half-of-bangladesh%E2%80%99s-population |

**What this does and does not establish.** It establishes that (i) FMCG
distribution in Bangladesh runs overwhelmingly through small traditional
shops, (ii) those shops and their distributors are cash-heavy and
credit-constrained, and (iii) mobile money rails exist at national scale
while individual internet use is still below half the population — which is
why DueMate's retailer side is a no-install link, not an app, and why cash
recording, not bKash, is the settlement flow today. It does **not**
establish how many distributors would pay for DueMate, at what price, or
whether it recovers more money than a phone call and a khata. Nobody has
measured that yet, including us.

## 3. Pricing: mechanism built, price not set

The code is honest about this: plan price is nullable and renders as
**"Pricing not yet set"** (`lib/intelligence.ts`, `entitlement()`). What
exists today:

- **Self-service trial:** 30 days, 20 shops, 100 invoices, 20 AI
  negotiations/month, enforced server-side. Bookkeeping is open from day
  one; AI negotiation and payment links unlock only after platform-admin
  approval with a recorded verification — a deliberate anti-abuse gate,
  because a dues-chasing tool in unverified hands is a harassment tool.
- **Configurable plans/entitlements (v0.23.0):** per-plan caps on shops,
  invoices, staff and AI use, with 80%-warning / reached states, a grace
  period, and an "expired-read-preserved" phase — expiry or downgrade
  **never deletes data**; historical records and exports stay accessible.
- **Metered AI cost:** actual Groq usage (tokens, audio seconds) is
  recorded and priced against versioned rate cards; unknown cost is shown
  as unknown, never as zero (`usageCost()`). This is what makes a future
  usage-based AI add-on priceable without guessing our own COGS.
- **ROI simulator, labelled as assumption:** `roi()` takes staff count,
  hours, hourly cost and an assumed reduction percentage and returns a
  break-even subscription with sensitivity at 0/10/25/50% — captioned in
  code *"Assumption-based scenario. Not measured savings; promises are
  never assumed to become collections."* It is a conversation tool for a
  pilot, not evidence.

**Competitor list prices are context, not our WTP.** As of December 2026,
KarbarX (shop ERP/POS with Bangla auto-calls and promise tracking) lists
plans from ৳1,500/month plus a ৳10,000 onboarding package
(https://karbarx.com/), and Hishab (wholesale/trading dues software) lists
launch pricing from ৳4,990/year (https://www.hishab.com.bd/traders/). These
show Bangladeshi traders are already asked to pay four-figure taka amounts
for dues software; they say nothing about whether anyone will pay *us*.
Our price will be set with pilot distributors, or not at all. Current interview, price-discovery and permissioned-pilot instruments are in the [evidence-closure pack](../CONGRESS/evidence-closure/README.md); no responses or price commitments have been collected yet.

## 4. Unit economics — what we can and cannot compute

Computable today: AI marginal cost per negotiation (metered, above);
hosting is currently free-tier demo grade (Render free web service that
sleeps after ~15 idle minutes + Neon PostgreSQL), which is **not**
dependable customer-facing production hosting and must be replaced before
charging anyone. Not computable: CAC, churn, support cost per distributor,
collection uplift, willingness to pay. Any spreadsheet filling those in
today would be fiction; the pilot in §6 exists to replace them with
measurements.

## 5. Global / NRB angle — stated plainly

The mechanism (retailer-set capacity, dispute-first gate, verified-money
evidence) is not Bangladesh-specific; the localisation is (Bangla-enabled retailer negotiation (staff dashboard primarily English, Bangla draft unreviewed)
retailer portal, Bangla digits and number words, khata OCR, bKash). Similar
informal trade-credit structures exist across South and Southeast Asia, but
we have **no NRB collaborator, no overseas partner, and no evidence from
any other market**. We claim portability of design, not traction abroad.
The honest NRB-relevant asset today is that the whole product is
inspectable: open code paths, a live demo, and exports a distributor can
take elsewhere (SHA-256-manifest workspace export) — no lock-in by design.

## 6. Next steps that would make this a business case instead of a hypothesis

1. Distributor interviews with explicit price questions (none done yet).
2. One permissioned pilot with a two-week baseline, measuring: staff
   minutes per overdue invoice, share of balances retailer-confirmed,
   commitments kept with *verified* money, disputes resolved, unwanted
   contact (target: zero).
3. Native-speaker Bangla review; external security assessment; paid,
   non-sleeping hosting; live bKash merchant settlement if a pilot
   distributor wants it (today: sandbox only).
4. Only then: set a price, and publish a market size derived from counted
   distributors in a defined geography — not from conflicting national
   estimates.
