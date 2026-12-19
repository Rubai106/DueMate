# Implementation — v0.22.5

> **Historical packet — v0.22.5, 13 December 2026.** Current release is v0.23.1 on `main` (`c834740`, PR #23), merged and live at https://duemate-5gbr.onrender.com (free, demo-grade hosting; migrations through 0022; suite at v0.23.1: 1014 tests, 1013 passed / 0 failed / 1 skipped). Version, test-count and migration statements below describe v0.22.5 and are kept as dated evidence; for current instructions see `README.md`, `DEPLOY.md`, `docs/archive/PRODUCTION-DEPLOYMENT.md` and `CHANGELOG.md`. Never deploy below v0.22.5, and once migration 0021/0022 data exists never below v0.23.1.

Current release v0.22.5 on `main` (`e2ba1b5`, PR #18, GitHub CI run #137: 970 tests, 969 passed, 0 failed, 1 skipped, hosted cash-allocation browser journey passed). Since the v0.22.0 packet below: v0.22.1 security/deployment gate (PR #10), v0.22.2 server-side import-confirmation protection (PR #11), v0.22.3 split cash allocation (migration `0020_cash_split_allocations`, PR #13) with hosted cash-review CI, v0.22.4 legacy-allocation double-count fix (PR #14), v0.22.5 retailer-link reverse-proxy fix (PR #18). Deploy v0.22.5 or later, never earlier. Live demo deployment: https://duemate-5gbr.onrender.com (free Render + external Neon, demo-grade). The v0.22.0 production-readiness implementation below was developed from `4bb5e5a` and merged as `1333148` via PR #9. Commits are listed in [RELEASE-NOTES.md](RELEASE-NOTES.md).

## A. Credit notes and adjustments
- Migration 0015, plus `createAdjustment` / `submitAdjustment` / `withdrawAdjustment` / `decideAdjustment` in `lib/db.ts`. API: `/api/adjustments`, `/api/adjustments/[id]`, `/api/workspace/adjustment-policy`. UI: `/dashboard/adjustments` (`app/AdjustmentsPanel.tsx`).
- Seven categories. Draft → Submitted → Approved / Rejected (reason required) / Withdrawn.
- Policy: `owner_only` (default) or `owner_or_accountant`. Nobody approves their own note, except the owner when `owner_self_approval` is on (labelled in the history).
- Approval locks the invoice and re-checks the outstanding balance at decision time ("the balance changed since this note was submitted"). It raises `invoices.credited_total` and settles the invoice if nothing is left.
- `netFace(invoice) = amount − credited_total` replaces the face value in every remaining-balance computation: cash outcome, bKash amount, retailer agreements, queue, promises, settlement, money strip and calls.
- Database guards: no delete, no edit after submit, an append-only event log, and a deferred check that `credited_total` equals the approved notes. The check runs on both tables and judges the final state at commit.

## B. Daily import
- `confirmImportAtomic` validates and writes in one transaction under a per-workspace advisory lock. It records per-row outcomes (created / already_exists / invalid, with reasons), applies trial limits inside the transaction, and refuses an identical file by server-side content hash (409 with the earlier batch number).
- `import_batches` (append-only), `invoices.import_batch_id`, `/api/import/batches[/id]` (JSON or row-report CSV), `/api/import/template`.
- Heading-based column mapping in English and Bangla (`lib/importRows.ts`), editable in the panel. Short rows are flagged instead of dropped, and more date formats are read.
- v0.22.2 server gate (`lib/importConfirmValidation.ts`): streamed 16 MiB body cap before JSON parsing, 10,000-row cap, documented fields only, strict types and bounded shop/invoice/source strings before any database write; `confirmImportAtomic` repeats the structural gate for direct callers.

## C. Overdue ageing
- `ageingReport` / `ageingInvoices` (by **due date**; buckets not due, 1–7, 8–15, 16–30, >30), with filters for route, SR, shop or phone, and status. Sorting is server-side over the full set, with paging.
- Columns: undisputed outstanding, disputed, in review, cash waiting for a check, credit notes waiting. `/dashboard/ageing`, `/api/ageing`.
- A change against the previous period is **not** shown. There are no historical balance snapshots, so it cannot be reconstructed truthfully. The page says so.

## D. Roles, routes and SRs
- Roles `admin` (owner), `accountant`, `staff`, `sr` (`lib/roles.ts`), accepted by invites and user creation.
- `routes`, `shops.route_id`, `routeSummaries`, `/dashboard/routes`, `/api/routes*`. Shop credit limits (migration 0017).
- SR isolation: `requireStaff` refuses SR sessions everywhere except `/api/sr/*` and `/api/auth/*`. The SR endpoints (`lib/sr.ts`) reload the SR's shop scope from the database on every request. The SR UI is at `/sr` (`app/SrWorkspace.tsx`).

## E. Staff-entered and retailer-assisted workflows
- `field_visits` (nine outcomes; append-only; reviewed once by the owner or an accountant). A proposed date from an SR is never a retailer commitment, and SR cash is pending until the owner confirms it.
- The retailer page shows verified payments, approved credits and a pending-credit note, plus a Bangla-first "How to read this page" explainer (`app/retailer/RetailerExplainer.tsx`).

## F. Priority queue
- The queue already sorted the full set server-side (v0.21.3 R3), with reasons, and kept disputes apart. Added: a "Waiting for your check" card (pending cash, credit notes, field visits), counted separately and never as collected.

## AI safety
- `BILL_DISPUTED_BN` in `lib/browser-turns.ts` covers চালান ভুল, (আমার) দোকানের চালান না, হিসাব ভুল, মাল/পণ্য ফেরত. It is checked before any amount is read. The 7 brief statements are pinned in `tests/ai-bangla-0220.test.ts`, including an end-to-end check that none creates a commitment or payment.

## Deployment readiness
- `lib/env-check.ts` (validation at boot; production refuses to boot on errors), `/api/health/ready`, `scripts/backup-restore-drill.ts`, `.env.example`, and the runbook.

## Performance
- Migration 0018 (pending-cash partial index, plus route and visit indexes). Single-pass `routeSummaries`. Sidebar counts in SQL. Bounded pickers on Settlement, Promises and Disputes (500 most overdue, plus a search).

## Security fix found during the work
- Dashboard pages streamed workspace data in the 307 body for SR sessions (layout and page render in parallel). Fixed in `app/dashboard/tenant.ts`. See [SECURITY-AUDIT.md](SECURITY-AUDIT.md).

## Not built (deliberately)
- No Twilio, telephony, SMS, OTP, paid API, live bKash or real phone calls were added or changed. The changes to `lib/call.ts` are the `netFace` balance correction only.
- No previous-period ageing comparison (no snapshots; see above). No hard credit-limit block (the goods may already be delivered).
