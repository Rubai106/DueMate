# Pilot measurement framework

Every metric is computed from system events over a fixed pilot window. **A promise alone is never a resolution. A held, disputed or historically reviewed invoice is never "collected".**

| Metric | Numerator | Denominator | Inclusion / exclusion | Missing data | Source |
|---|---|---|---|---|---|
| Eligible invoices | — | — | `invoice_financial_state.collectible > 0` at window start; excludes DISPUTED, RETAILER_HOLD, ALLOCATION_REVIEW, HISTORICAL_REVIEW, DELIVERY_REVIEW | n/a | view snapshot at start |
| Verified resolution rate | eligible invoices with `stored_status='SETTLED'` by window end and allocated_total = face | eligible invoices | excludes settlement via write-off (`historical_reconciliations.decision='write_off'`) | invoice still open = not resolved | invoices, allocated_payments |
| Partial verified recovery | Σ verified allocations in window on eligible invoices | Σ accounting_remainder at start | only `allocated_payments` rows; pending cash and promises excluded | — | allocated_payments |
| Commitments made | promises created in window | eligible invoices contacted | duplicates by command_key counted once | — | promises |
| Commitments kept | promises closed KEPT | promises whose date fell inside window | expired/broken counted as not kept | promise without date = excluded and reported | promises |
| Pending cash | Σ staff-declared cash not yet owner-confirmed | — | reported separately; never added to recovery | — | payments (CASH, matched=false) |
| Reversed allocations | count / Σ amount of allocation_reversals in window | verified allocations | — | — | allocation_reversals |
| Human escalations | escalations opened | conversations started | — | — | escalations |
| Retailer refusals | decline + stop intents recorded | conversations started | — | — | browser_negotiations / consent |
| Opt-outs | consent withdrawals | retailers contacted | — | — | consent tables |
| Wrong-person contacts | identity intents + contact corrections | retailers contacted | — | — | contact_corrections |
| Time to correction | median hours from wrong-person/dispute to correction or resolution | — | — | open cases reported as censored, not dropped | invoice_events, disputes |
| Staff minutes per verified resolution | logged staff minutes | verified resolutions | staff time from a manual timesheet | no timesheet = metric not reported | pilot timesheet |

Confidence: report n for every ratio, and do not report a percentage when n < 20. Collect no retailer personal data beyond what the product already stores.
