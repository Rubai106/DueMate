# Financial integrity

## The model

```
amount owed (collectible) = invoice amount − verified allocations − approved credit notes      (status OPEN)
```

| Item | Changes what is owed? | Counted as collected? | Where it shows |
|---|---|---|---|
| Invoice face value | — (never edited by notes or payments) | — | "Original invoice" |
| Verified allocation (owner-confirmed cash, verified bKash) | yes | **yes** | "Paid (verified)" |
| Pending cash (staff or SR reported) | no | no | "Cash waiting check" |
| Approved credit note | yes | **no** | "Credits" |
| Submitted credit note | no | no | "Credit notes waiting" |
| Promise / proposed date / SR visit | no | no | Promises, field visits |
| Disputed invoice remainder | not collectible | no | "Disputed" (separate column, not in outstanding) |
| Historical review | not collectible | no | "In review" |

## Invariants and where they are enforced

| Invariant | Enforced by | Test |
|---|---|---|
| `credited_total` = sum of approved notes, for every invoice | Deferred constraint triggers on `invoices` and `invoice_adjustments`, judged at commit | `adjustments-0220` (both directions plus same-transaction), backup drill |
| 0 ≤ `credited_total` ≤ amount | CHECK constraint | — |
| A note cannot exceed what is owed at approval time | `decideAdjustment` locks the invoice and recomputes | `adjustments-0220` "stale balance 409 ৳3000" |
| Concurrent approvals cannot over-credit | Row lock on the invoice | `adjustments-0220` concurrent approvals (one of two ৳6,000 notes on ৳10,000) |
| Repeating a request has one effect | Idempotency keys (notes, cash, SR cash), content hash (import) | `adjustments-0220`, `roles-routes-0220`, `import-batches-0220` |
| Notes and visits are never deleted or rewritten | Guard triggers | `adjustments-0220`, `roles-routes-0220` |
| An approved credit is not a collection | Money strip `collected` reads allocations only | `adjustments-0220` (strip collected 0) |
| Balance-version bump on credit | `touch_invoice_state` | `adjustments-0220` |
| SR cash is pending until owner confirmation | `/api/sr/cash` → `recordCashPaymentAtomic` (unmatched) | `roles-routes-0220` |
| Field notes never create a commitment | Visits are a separate table | `roles-routes-0220`, `ai-bangla-0220` |
| Import never duplicates an invoice | Unique (workspace, number), checks inside one locked transaction | `import-batches-0220` (concurrent identical and overlapping files) |
| Ageing total = ledger collectible | Same view | `roles-routes-0220` |
| Upgrade does not change any balance | Additive migrations | backup drill step 1 (100 invoices, v0.21.3 → v0.22.0) |
| Restore reproduces balances exactly | `pg_dump` / `pg_restore` | backup drill (per-workspace sums plus a hash of every invoice row) |

Pre-existing invariants (allocation, reversal, settlement, Promise Lock, historical review, strip = ledger) are covered by `financial-invariants-0211`, `final-audit-0212` and earlier suites, and all pass on v0.22.4 (GitHub CI run #129: 966 tests passed, 0 failed, 0 skipped).
