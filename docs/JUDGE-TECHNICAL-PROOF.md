# Technical proof in five minutes

Each claim has its code, a test that fails if it breaks, and its limit. All data is made up. Tests run in [CI](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml) on every pull request to `main`.

| # | Claim | Code | Test | Limit |
|---|---|---|---|---|
| 1 | Reported cash never lowers the balance | `recordCashPaymentAtomic` in [lib/db.ts](../lib/db.ts) | [reported-cash](../tests/reported-cash.test.ts) "the balance has not moved" | Cash nobody records is not seen |
| 2 | Confirmed cash counts once, even with two clicks at the same moment | `confirmCashPaymentAtomic` in [lib/db.ts](../lib/db.ts) | [financial-invariants](../tests/financial-invariants-0211.test.ts) "two simultaneous confirmations of one payment" | Which owner confirmed is not stored |
| 3 | The owner sees the shop's words beside the sales representative's (SR's) entry, and must decide before confirming | [SettlementBlocks](../app/SettlementBlocks.tsx) | [reported-cash](../tests/reported-cash.test.ts) "beside what the shop says" | The shop must open its link |
| 4 | Staff cannot confirm a promise for a shop through the API or the database | `decideProposalAsRetailer` in [lib/commitments.ts](../lib/commitments.ts) | [lifecycle](../tests/lifecycle-0240.test.ts) "unauthorised confirmation" | An answer recorded in person rests on the staff member's word |
| 5 | Two promises at the same moment cannot both take one bill | `lockPromiseAtomic` in [lib/db.ts](../lib/db.ts) | [concurrency](../tests/postgres-concurrency-0180.test.ts) "admits exactly one lock" | Limits cover only what is recorded in DueMate |
| 6 | One business never sees another's records | Business taken from the sign-in, never from the request | [isolation](../tests/tenant-isolation-01116.test.ts), and 0 leaks in the [load test](SCALING.md#what-was-measured) | No outside security test |
| 7 | The AI call cannot invent a result | `claimAiCall` and the replay in [lib/ai-call/calls.ts](../lib/ai-call/calls.ts) | [ai-calls](../tests/ai-calls.test.ts) "the station cannot claim a result" (the station is the PC that makes the call) | A demonstration, on sample data, to our own test phone |
| 8 | Unclear money is asked again, never guessed | `amountFrom` in [lib/ai-call/bangla.mjs](../lib/ai-call/bangla.mjs) | [voice rules](../labs/ai-call/test/unit.test.mjs) "unclear values are never guessed" | Not tried with real shopkeepers |

## AI that will not guess money

Bangla has a short word for "and a half": সাড়ে. Speech recognition often breaks it.

| Step | What happens |
|---|---|
| The shop says | সাড়ে সাত হাজার (7,500) |
| Chrome hears | শাড়ি 7000 ("saree 7000") |
| A simple reader would save | ৳7,000, which is ৳500 wrong |
| DueMate asks | "সাত হাজার, নাকি সাত হাজার পাঁচশো টাকা?" (seven thousand, or seven thousand five hundred?) |
| Then | It reads the amount and day back, waits for a clear yes, and saves only a proposal |

Results on our 64 stored samples:

| | Total | Right | Asked again | Wrong |
|---|---:|---:|---:|---:|
| Amounts | 42 | 38 | 4 | **0** |
| Dates | 38 | 36 | 2 | **0** |

**This is not an accuracy figure.** A computer voice spoke the samples with noise added, Chrome's speech recognition heard them, and we used many of them while writing the rules.

## Check it yourself

```
node --test labs/ai-call/test/unit.test.mjs     # claim 8; no database or network needed
DATABASE_URL=postgres://…/duemate_test npm test # the rest; needs a local PostgreSQL
```

`scripts/reported-cash-check.mjs` walks through claims 1 and 3 in a real browser. [Pictures](evidence/reported-cash/). Speed and growth: [SCALING.md](SCALING.md). Everything we know is missing: [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).
