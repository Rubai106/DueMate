# Baseline — before this work

- **Start:** `origin/main` at `4bb5e5a` (merge of PR #8, v0.21.3), branch `claude/duemate-final-production-readiness`.
- **Environment:** Linux container, Node 22.23.5, PostgreSQL 16 (local cluster), Chrome for browser checks. Network egress is restricted: `api.groq.com`, `translate.google.com` and the GitHub API are unreachable.

## Baseline gates (v0.21.3)

| Gate | Result |
|---|---|
| `npm ci` | OK |
| `npx tsc --noEmit` | clean |
| `npm test` | 881 tests, **879 pass, 2 fail**. Both failures are `preflight` tests that need `api.groq.com`/`translate.google.com` (environmental) |
| `npm run build` | OK (v0.21.2 also built offline, using self-hosted fonts) |
| Browser check (v0.21.2 script) | 69/69 at the end of the previous assignment |

## Gaps found against the production brief

| Area | State at baseline |
|---|---|
| Credit notes / adjustments | **Absent.** The only ways to lower a balance were a payment allocation or a write-off. |
| Daily import | Columns were read **by position only**. A row with fewer than four cells was **silently dropped**. Validation ran **outside the transaction**, so concurrent imports could hit a unique-violation 500 or race past the trial limit. There was no batch record, idempotency, row report or reconciliation totals. |
| Roles | `admin` and `staff` only. No accountant, no SR. |
| SR / routes | Absent. Every staff account saw every shop. |
| Ageing | No ageing view. The overview had a "due this week / next week" chart, but nothing by days overdue. |
| Field visits | No record of staff-entered visit outcomes. |
| Export | No ledger export. |
| Credit limits | Absent (the weekly Promise Lock cap is the retailer's own, not the distributor's). |
| AI safety (brief's 7 statements) | Two misread: "এই চালান ভুল, তবে ২০০০ টাকা দিতে পারি" and "এটা আমার দোকানের চালান না" fell through to *clarify* instead of *dispute*. "মাল ফেরত দিয়েছি" was a dispute only by accident (it matched "দিয়েছি"). |
| Deployment | Boot checked only two secrets. No readiness endpoint (`/api/health` probes third parties, not the database). No backup/restore drill. |
| Scale | Not measured past 10k invoices. Found during this work: the balance view's pending-cash subquery seq-scanned `payments` once per invoice. |
| Retailer page | "Allocated payments" was computed as `amount − remaining`, which would have counted credit notes as payments. |
