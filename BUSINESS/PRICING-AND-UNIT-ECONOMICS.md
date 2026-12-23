# Price tests and monthly cost model

18 December 2026. Proposed experiment only. No billing change or procurement. Assume ৳120/USD for arithmetic, not an exchange-rate quote.

| Tier | Monthly trial offer | Assumed limits | Reason to upgrade |
|---|---:|---|---|
| Solo | ৳750 | 75 active shops, 300 new invoices, 2 staff | Small assisted ledger |
| Route | ৳1,500 | 250 shops, 1,500 invoices, 6 staff | Reconciliation volume and team support |
| Branch | ৳3,500 | 750 shops, 5,000 invoices, 15 staff | Assisted onboarding, exports and reporting |

Define active as an open balance or new activity this month. Quote monthly first. Test annual prepayment at ten months only after repeat renewals. Soft thresholds trigger a conversation. Always preserve dispute, stop, payment verification and export access. Avoid usage charges on safety actions. Bill optional provider minutes separately only after approval.

## Route tier example

| Cost | Basis | Monthly BDT |
|---|---|---:|
| Application | [Render](https://render.com/pricing) Starter reference $7 ÷ 10 paying tenants × 120 | 84 |
| Database | [Render Postgres](https://render.com/pricing) $6 entry reference ÷ 10 × 120 | 72 |
| Support | 45 minutes at assumed ৳300/hour | 225 |
| Setup | 2 hours at ৳300 spread over six months | 100 |
| Backup, storage, monitoring | Planning allowance, unquoted | 75 |
| Payment recording | Cash ledger and verification, no money processed | 0 |
| Base direct cost | Text and manual workflow, no paid speech | 556 |

Cost to win a customer and payback: [Business model](../docs/BUSINESS-MODEL.md#cost-to-win-a-customer-a). Cost at 1, 10 and 50 accounts: [Scaling](../docs/SCALING.md#cost-as-it-grows).

Contribution ৳944 or 62.9% before sales, engineering, tax and overhead. At one paying tenant the full hosting bill yields cost ৳1,960 and a ৳460 loss. With ten tenants but two support hours each, cost rises to ৳931, margin 37.9%. With ৳30,000 hypothetical fixed overhead, at least 32 Route accounts at ৳944 contribution would be needed if costs scaled proportionally. Re-price hosting at real load. Free-tier hosting is no production baseline.

## Incremental options per account

- [Groq Whisper Large v3 Turbo](https://console.groq.com/docs/model/whisper-large-v3-turbo) at $0.04/hour × two billed hours gives ৳9.60. [Groq model catalogue](https://console.groq.com/docs/models) example GPT OSS 20B at $0.17 input and $0.36 output per million tokens, 200k input and 50k output gives ৳6.24. These are example SKUs, no assertion of current runtime selection or minimum billing.
- Budget $5 per million characters as an unquoted speech synthesis allowance. 100k characters costs ৳60. With the above options combined margin becomes 57.9%. Verify language support, vendor retention and contractual availability before a paid pilot.
- [Twilio Bangladesh mobile](https://www.twilio.com/en-us/voice/pricing/bd) at $0.0600/minute × 100 minutes gives ৳720 before number rental, taxes, routing, extra media legs and support. With the previous options this leaves ৳148.16 or 9.9%. No carrier was purchased or tested.
- Processing a hypothetical ৳100,000 at an illustrative 1% costs ৳1,000. This is neither a bKash quote nor a current DueMate fee. Obtain a merchant contract and clarify who pays before adding any transaction service.

Record actual invoice volume, onboarding time, provider minimums, churn and support tickets per active distributor. Replace every allowance with bills or payroll before quoting gross margin externally.
