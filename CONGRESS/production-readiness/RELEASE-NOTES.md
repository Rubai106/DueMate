# DueMate v0.22.5 — release notes

> **Historical packet — v0.22.5, 13 December 2026.** Current release is v0.23.1 on `main` (`c834740`, PR #23), merged and live at https://duemate-5gbr.onrender.com (free, demo-grade hosting; migrations through 0022; suite at v0.23.1: 1014 tests, 1013 passed / 0 failed / 1 skipped). Version, test-count and migration statements below describe v0.22.5 and are kept as dated evidence; for current instructions see `README.md`, `DEPLOY.md`, `docs/archive/PRODUCTION-DEPLOYMENT.md` and `CHANGELOG.md`. Never deploy below v0.22.5, and once migration 0021/0022 data exists never below v0.23.1.

- **Current release:** v0.22.5 — retailer-link reverse-proxy fix (PR #18) on top of v0.22.4 legacy-allocation double-count fix and v0.22.3 split cash allocation. **Deploy v0.22.5 or later, never earlier** (v0.22.4 and earlier mint retailer links with the internal proxy host; v0.22.3 and earlier reopen the double-count hole). See `CHANGELOG.md`.
- **On `main`:** `e2ba1b5` via **PR #18**.
- **CI:** GitHub Actions run **#137** — **970 tests, 969 passed, 0 failed, 1 skipped**, hosted cash-allocation browser journey passed.
- **Migrations:** through `0020_cash_split_allocations` (0019 `cash_assignments`, 0020 split allocations). Rollback truth: 0001 `down()` drops core tables CASCADE, 0002 deletes seed distributors, 0003 drops consent columns, 0004–0020 `down()` refuse — never run `down()` on production data; rollback is restore-from-backup (docs/archive/MIGRATION-AND-RECOVERY.md).
- **Deployment:** live since 13 Dec 2026 at https://duemate-5gbr.onrender.com — free Render (Singapore) + external Neon, staging/demo-grade (sleeps ~15 min idle, ~1 min wake). Health green (`pendingMigrations: 0`), retailer journey verified live. No real-customer pilot, no external security assessment; bKash sandbox-only, automated calling unavailable.

## Follow-ups since the v0.22.0 packet (historical)

- v0.22.1 (PR #10, `ba06be8`, CI run #109, 941 tests): security and deployment gate; closes the spreadsheet-parser CVEs.
- v0.22.2 (PR #11): server-side import-confirmation bounds.
- v0.22.3 (PR #13, `9eedb553`, CI run #123, 962 tests): split cash allocation (migration 0020), Matched status fix, hosted cash-review CI job.
- v0.22.4 (PR #14, `bb2923e`, CI run #129, 966 tests): legacy allocation refuses receipts with split-allocation history; AI-assisted browser negotiation copy.

## v0.22.0 production-readiness packet

- **Version:** 0.22.0 (`package.json`, `package-lock.json`)
- **Start:** `4bb5e5a` (origin/main, v0.21.3)
- **Merged:** to `main` as `1333148ade9bb5efce5bf52f1cf3c54d89332309` via **PR #9** (`release/duemate-0.22.0`), 12 December 2026.
- **CI:** GitHub Actions run **#105** — **930 tests passed, 0 failed, 0 skipped**.
- **Follow-ups:** v0.22.1 (security and deployment gate) closes the spreadsheet-parser CVEs; v0.22.2 adds server-side import-confirmation protection. See `CHANGELOG.md` and `docs/archive/SECURITY-AUDIT.md`.

## Commits on main

```
1333148 Merge pull request #9 from Rubai106/release/duemate-0.22.0
da077f0 v0.22.0: production readiness (credit notes, import batches, ageing, roles/routes, deploy drills)
e2e2252 v0.22.0: production-readiness evidence screenshots (23 PNGs)
```

(The development branch carried a finer-grained commit series; it was delivered as a snapshot and landed as the two commits above, tree-verified identical.)

## What is new
See [IMPLEMENTATION.md](IMPLEMENTATION.md). In short: credit notes with approval; daily Excel/CSV import with batches; overdue ageing and export; accountant and SR roles with routes, an SR phone workspace and field-visit review; retailer page clarity in Bangla; Bangla dispute safety for the brief's statements; boot-time configuration checks, a readiness endpoint and a backup/restore drill; performance at 50k invoices; one High security fix (S1).

## Upgrade notes
- Migrations 0015–0020 apply at start (0019 `cash_assignments`, 0020 split allocations). They are additive, and existing balances are unchanged (0015–0018 proven by the drill; 0019→0020 proven with a legacy assignment preserved).
- Large databases: create the 0018 index `CONCURRENTLY` beforehand ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md)).
- Production now **refuses to boot** with demo flags on a non-`_demo` database, missing or short secrets, a half-configured bKash or a non-https `NEXT_PUBLIC_APP_URL`.
- Never roll back below v0.22.5 (proxy-host retailer links; below v0.22.4 also reopens the double-count hole), and do not roll back the application alone after a credit note has been approved. See the runbook.

## Verification
[TEST-RESULTS.md](TEST-RESULTS.md): GitHub Actions run #105 — **930 tests passed, 0 failed, 0 skipped**; restricted local environment — 928 passed, 2 environment-dependent failures (labelled as such in TEST-RESULTS.md); 94 local browser checks, 0 failures; tsc clean, build OK, backup/restore drill passed.

## Not in this release
[KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). No Twilio, telephony, SMS/OTP, paid API or live bKash was added or changed.
