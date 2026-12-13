# DueMate engineering decision and implementation report

Branch `claude/duemate-score-maximisation` • 13 December 2026 • Team SCREWERS

## Starting point

The initial clean checkout was v0.22.1, ba06be8. Main advanced during review. The final branch includes v0.22.2, [fe139d0](https://github.com/Rubai106/DueMate/commit/fe139d0da49543fe355e8679912d4753412e32be), including PR 11's server-side import validation and regression tests. [CI 113](https://github.com/Rubai106/DueMate/actions/runs/49016252356) passed on that base. The workflow covers pushes to main and release branches and pull requests into main. Branch evidence here comes from local runs.

Staff could record cash before knowing the invoice. An owner could confirm custody, but the allocated_payments view and money strip excluded payments without invoices. The owner had no way to finish matching that cash in Settlement. Re-entering it as another payment could create duplicate records. This gap affects late partial payments, owner control, accountant reconciliation and assisted collection. The six distributor interviews are user-supplied context. Their frequency and financial impact have not been independently measured.

[QuickBooks' matching workflow](https://quickbooks.intuit.com/learn-support/en-us/help-article/bank-transactions/match-transactions-quickbooks-online/L0MF3Fn6y_US_en_US) illustrates why review and reuse of a recorded transaction matter. Matching itself is familiar accounting practice. DueMate's value here is continuity from staff recording to owner decision and a checkable receipt.

## Decision matrix

Frequency is a workflow estimate. Cost lists minimum implementation surfaces and dependencies. Risk ratings are complexity / engineering / financial, before controls. Potential points are conservative estimates for a complete version, overlap across rows and cannot be summed. Unlisted categories receive zero. B means technical execution, C business readiness, D responsible impact, A innovation and E scale.

| Choice | Existing evidence and customer benefit | Frequency and distinctive value | Cost, risks and decisive test | Decision and possible code gain |
|---|---|---|---|---|
| A. Credit enforcement | shopExposure and credit limits warn about outstanding debt. No sales-order gate exists. Blocking invoice entry could hide sales already made. | Per sale. Useful only before dispatch, including SR target pressure. | High / high / high. Order type, policy table, override log, locked order API and UI. Race two orders and exclude cash sales. | Defer configurable approval, reject universal blocking. C 0–1 for sales control. Keep import truthful. |
| B. Partial dispute | Whole-invoice dispute suspends collection. Segmentation could expose the uncontested portion for review. | Per dispute. Potential fairness benefit. | High / high / high. Dispute ledger, financial view, portal and collection gates. Replay credits, stop requests and concurrent resolutions. | Defer. D 0–1 for clarity. Preserve the whole hold until safe rules exist. |
| C. Statement matching | Provider attempts, verification, transaction notes and exception review exist. No generic statement importer. Accountants could avoid manual matching. | Per statement, plausible daily use. More directly useful than another chatbot. | High / high / high. Redacted merchant samples, parser, staging, account-scoped unique IDs, review and approval API. Test collisions, identical amounts, refunds, splits, redaction and duplicate files. | Defer pending real formats. B and C 0–2 combined. Suggestions alone cannot establish payment. |
| D. Offline SR | Online route visits exist. No secure disconnected queue. A limited visit outbox could help rural staff. | Per disconnected visit. Connectivity benefit requires field proof. | High / high / medium. Device storage, expiry, reauthentication, server sync and conflict UI. Replay after route reassignment and loss of device. | Defer visits, reject offline verification. C 0–1 for continuity. |
| E. Split credit | createAdjustment and decideAdjustment handle one invoice and retain face value. A single return across bills could remove repeated entry. | Per mixed return. Narrower than unassigned receipts. | High / high / high. Parent note, child allocations, stable lock order and approval changes. Race approvals and test reversals across invoices. | Defer. C 0–1 for bulk processing. |
| F. Daily history | ageingReport already groups current arrears. Daily snapshots would enable real comparisons. | Daily collection, weekly review. Useful after history accumulates. | Medium / medium / low. Dhaka cutoffs, versioned snapshots, retention, indexes and scheduled writes. Verify reruns and late postings against captured totals. | Defer. E 0–1 for reproducible reporting. No reconstruction from today's state. |
| G. Bangla case extraction | Existing assisted conversation and escalation route cases to people. Structured bilingual intake could separate prior cash claims and damaged stock. | Per free-text dispute. Potential differentiation if reliable. | Medium / high / medium. Original text, correction UI, typed suggestions and consented native annotations. Test negation, mixed digits, refusal and abstention. | Defer. A 0–1 after validation, zero now. No authority to post or decide. |
| Confirmed shop cash | Existing row lacks a destination. Match by shop, inspect the balance and issue evidence without a second declaration. | Per unmatched handoff. Useful across owner-run and staffed operations. | Medium / medium / high. One additive table, POST, Settlement, transaction and tests. No provider dependency. Exercise locks, replay, holds and rollback. | **Build. B +1 for consistency and C +1 for completing reconciliation.** |
| Split one payment | Each current receipt references a single payment and invoice. Multi-bill receipts need allocation-level reversals. | Per combined remittance. | High / high / high. Allocation subledger and receipt redesign. Test conservation across concurrent splits. | **Built in v0.22.3** (see update below). C 0–1, overlapping with cash allocation. |
| Group exposure and forecast | Explicit capacity sharing exists. Phone similarity cannot establish shared ownership. Genuine historical snapshots are missing. | Periodic review. Unreliable without evidence. | High / high / high. Need verified authority, time series and permission expiry tests. | Reject inferred grouping and unsupported prediction. Zero. |
| Additional export or AI matcher | Existing ledger export supports accountants. Equal amounts alone cannot identify a bill. | Per close. Small marginal benefit without an import target. | Medium / medium / medium. Need target format and labelled examples. Test round trips and ambiguous references. | Defer additional formats, reject automatic posting. Zero now. |

For a future sales gate, subtract verified allocations and approved credits from exposure, retain disputed remainder separately, and exclude promises and pending claims from reductions. Retain warnings on historical imports. Require a reasoned override on new credit orders only where the distributor chooses that policy.

## Using the change

1. In Settlement, record cash received offline for the shop. The web form needs connectivity. The owner confirms receipt. No invoice changes yet.
2. Open Confirmed cash awaiting allocation. Check payment ID, original reference, date, amount and shop. Review ten payments per page. Search by invoice number when more than 30 eligible bills exist.
3. Accountants can preview. The owner enters how much goes to each bill — one bill, several bills, or part of the receipt — checks the running remainder and enters a ledger reference or reason. Leave uncertainty unresolved; any remainder stays unallocated.
4. Verify the receipt. Review the attribution in recent payment history. Use the existing reasoned reversal and owner review flow for mistakes. Never re-enter the cash to correct it.

## Implementation and controls

- `migrations/0019_cash_assignments.js` adds an append-only decision per payment with owner, shop, invoice, amount, prior version, remainder, timestamp and reason. No historical backfill. Apply migrations before exposing the route. To roll back the UI, revert the app and keep the audit table. Use review for financial corrections.
- `lib/db.ts` locks the tenant's confirmed payment then its same-shop invoice. The fresh financial view must be open with a matching version and enough collectible balance after credits. Pending cash, submitted credits, active reservations, unresolved provider execution and open reconciliation block posting. Holds stay in place. The command changes no contact settings, promise amounts or invoice face values.
- The existing payment retains its original date, ID and declaration reference. Allocation triggers a balance version change, payment evidence dated at allocation and settlement at zero. Identical retries return the existing reference. Conflicting retries and reversed payments fail. A failure rolls the transaction back.
- `app/api/payments/cash/{allocate,confirm,unreferenced}/route.ts` handles the owner-only CSRF-protected POST and clarifies custody and duplicate responses. No AI or payment network authorizes the action.
- `app/dashboard/settlement/page.tsx`, `app/CashAssignment.tsx` and `app/SettlementBlocks.tsx` provide the queue, search, preview, confirmation, retry guidance and recent audit context.
- `tests/offline-cash.test.ts` covers amounts, tenant isolation, role, CSRF, concurrent requests on independent connections, stale versions, credits, reservation expiry, disputed bills, reversal and rollback. `tests/preflight-0150.test.ts` and `tests/preflight-network.mjs` isolate the route and CLI's unauthenticated Groq reachability probe with a strict offline 401 fixture. Unreachable-provider assertions remain. Production probes are unchanged.
- `scripts/cash-review.mjs` runs on an explicitly disposable local duemate_demo with a built server on 127.0.0.1 port 3218 and CHROMIUM_PATH. It creates synthetic fixtures. Discard that database after testing.

## Verification and score

Node 22.24.0, PostgreSQL 16, native Bengali and English Tesseract, local Chromium. Dependency installation, 956 tests with zero failures or skips, TypeScript and production build passed. Migration 0019 applied and a repeat found no pending migrations. The browser exercise covered accountant preview, owner keyboard submission, a search among 2,000 invoices, receipt verification and a ৳5,000 to ৳3,800 balance change. Horizontal overflow checks ran at 360, 390, 430, 768, 1024, 1280 and 1440 pixels on the selected workflow. This is limited accessibility coverage. No throughput or field savings claim follows.

Automatic review interrupted earlier attempts over possible Twilio and Google Translate traffic. Completed runs restricted external Node requests and Python speech networking, with local fixtures. No provider availability or actual contact is established by these tests. No telephony integration changes or production deployment.

| Internal category | Before | After | Max | Basis |
|---|---:|---:|---:|---|
| Innovation and AI | 16 | 16 | 20 | Assisted negotiation with deterministic constraints. Cash matching adds no AI novelty. |
| Technical execution | 16 | 17 | 20 | The payment lifecycle now handles late assignment atomically, including retries and reversals. |
| Business readiness | 12 | 13 | 20 | Accountants and owners can complete an existing handoff within Settlement. |
| Impact and responsible AI | 14 | 14 | 20 | Existing stop, dispute and human controls remain. No measured field outcome. |
| Scalability and NRB | 5 | 5 | 10 | Tenant scoping and bounded UI. No new scale benchmark or attributable contribution. |
| **Total** | **63** | **65** | **90** | Internal estimates. Presentation excluded. No official weights assumed. |

The two points reflect working capabilities, not test volume. Large workspaces still load all tenant invoices and payments on the server. Recent payment history is capped at 300. An owner can still choose a wrong same-shop invoice. Bank statements remain manual exceptions. Split allocation is manual entry only: DueMate never guesses how a receipt divides, and this is not complete remittance reconciliation — statement matching remains deferred. Further engineering should target server-side pagination and a searchable historical allocation trail. Independent Bangla review, assisted-use testing, willingness to pay, retention, local regulatory review, cross-market validation and genuine NRB work require outside evidence. In a permissioned pilot measure time from confirmation to allocation, unassigned cash by age, reversals per allocation and duplicate corrections before and after rollout. No pilot or savings are claimed.

## Update — v0.22.3 split allocation (13 December 2026)

The deferred "Split one payment" row is now built. One confirmed receipt can be distributed across several same-shop invoices or partially allocated, leaving a remainder that stays in the Settlement queue. The owner enters every line amount; nothing is allocated automatically.

- `migrations/0020_cash_split_allocations.js` makes `cash_assignments` one append-only row per allocation line (`allocation_payment_id`, `request_key`), additive over 0019. Each line is a child payment row, so `allocated_payments`, balances, receipts and the existing reasoned reversal flow work per line: reversing one line restores that invoice and grows the receipt remainder back.
- The split request is one transaction — any rejected line (over the remainder, over an invoice balance, wrong shop or workspace, stale version, pending activity) writes nothing. Retries with the same request key return the original receipts; the same key with different lines conflicts.
- Status labels follow the page's own definitions: linked cash reads **Matched** as soon as any of it is allocated, including partial allocations, instead of staying "Confirmed" until settlement.
- `scripts/cash-review.mjs` now runs in GitHub Actions (`cash-review` job) against a disposable `duemate_demo` database and the production build, covering accountant preview, owner allocation and a split with remainder.
- Honest limits that remain: allocation is manual entry only (no automatic matching, no bank-statement reconciliation), lines are capped at 50 invoices per request, and no field outcome is claimed.
