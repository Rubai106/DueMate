# Business and validation gaps — what only people can close

Nothing in this file is evidence yet. It lists what is missing, why it costs points, and how to collect it before 24 December 2026.

## 1. Answers available today, from evidence

| Question | Answer | Basis |
|---|---|---|
| Who pays? | The distributor (proposed). | Product design; **no price response yet** |
| Who uses it daily? | Distributor owner and collection staff; retailers occasionally, through links | Product |
| What problem is reduced? | Disagreement about what is owed; unrecorded part-payments; repeated asking after a no; promises mistaken for money | Product design; **cost of the current workflow is unmeasured** |
| Why DueMate over KarbarX or an ERP? | Not proven. Plausible: a retailer-set limit shared by consent, a ledger that keeps promise / pending cash / verified money apart, append-only owner correction, disputes that pause collection. KarbarX already offers Bangla calls, promise dates and a customer portal. | `CONGRESS/rc4/competitor-matrix.md` (vendor pages, 11–12 Dec) |
| Why would a retailer use it? | No app or account; they see the same balance; they can dispute or refuse; nothing is recorded without their read-back confirmation | Product; **no retailer interviews** |
| Pricing | Not set. Competitor anchors: KarbarX ৳1,500 and ৳3,000 per month, ৳10,000 onboarding (not DueMate's price). | `economics-sources-rc4.csv` |
| Cost per resolution | AI: US$0 for typed turns DueMate understands itself; about US$0.003–0.008 for a 6-turn voice negotiation (estimated tokens). Hosting about US$13/month plus storage. **Support and onboarding minutes unknown.** | `cost-per-resolution.md` |
| Can revenue cover cost? | Unknown: no price, no support time | — |
| What prevents copying? | Little in code alone; the defensible part would be retailer trust and data on kept commitments, which do not exist yet | Honest assessment |
| Expansion | Any market with distributor → small-retailer trade credit and mobile money (the ledger is currency-agnostic; the parser and read-back are Bangla/English) | Untested outside Bangladesh |
| Adoption barriers | Retailer reluctance to receive links; distributor staff habits; trust in a new tool for money; internet access | Hypotheses to test in interviews |

## 2. Missing evidence, in priority order

| Gap | Points at stake (90-pt rubric) | How to collect | Done when |
|---|---:|---|---|
| Distributor interviews (≥5) | C5 validation, C4 buyer, A5 differentiation | `rc4/validation-packet.md` §1; visit wholesale markets (Moulvibazar, Chawkbazar) or contacts of team members' families | Dated notes, consent recorded, classified on the evidence ladder |
| Numeric willingness to pay (≥5) | C4 monetisation | §2 pricing script with the stated anchors | Four numbers per respondent |
| Written pilot commitment (≥1) | C5 | Message or email with dates and scope | Screenshot or email stored with consent |
| Pilot measurement | D4 KPIs | §3 sheet + `node scripts/pilot-kpis.mjs <ws> <from> <to>` on a non-demo workspace; staff time log | Baseline and pilot windows both filled |
| Independent Bangla held-out set (≥150) and reply review | D4 Bangla, B4 AI eval | `rc4/heldout-preparation-guide.md`; reviewer must not see the parser | `preparedIndependently: true` truthfully, SHA-256 recorded, report run |
| NRB / mentor contribution | E3 NRB | `validation-packet.md` §5 | Named contributor, date, what they reviewed, what changed, consent |
| Lawyer review of /terms and /privacy | D4 privacy | One review by a practising lawyer | Version bumped with the date |
| Hosted deployment check | E2 ops | Deploy to a staging service (owner decision) and run `scripts/browser-check.mjs` against it | Not done: deployment was out of scope |

## 3. What the software already provides for these activities

- A self-service trial a pilot distributor can start alone, with server-enforced limits.
- Platform approval that records how the owner was verified.
- `scripts/pilot-kpis.mjs`, which reports confirmed balances, commitments made and kept, verified versus pending money, disputes, requests for a person and withdrawn permissions for a date window, and refuses demo data.
- `scripts/evaluate-heldout.mjs`, which refuses a set without independence metadata.
