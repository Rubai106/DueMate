# DueMate v0.22.2 — release notes

- **Current follow-up:** v0.22.2 (final deployment blocker fix) — server-side import-confirmation bounds; see `CHANGELOG.md`.
- **Base release:** v0.22.1 on `main` as `ba06be8074c1c8bc841e1806a11c37edb0afb2e7` via **PR #10**.
- **CI:** GitHub Actions run **#109** — **941 tests passed, 0 failed, 0 skipped**.
- **Deployment:** staging and production deployment have **not yet been completed**. No live URL is claimed.

## v0.22.0 production-readiness packet

- **Version:** 0.22.0 (`package.json`, `package-lock.json`)
- **Start:** `4bb5e5a` (origin/main, v0.21.3)
- **Merged:** to `main` as `1333148ade9bb5efce5bf52f1cf3c54d89332309` via **PR #9** (`release/duemate-0.22.0`), 12 December 2026.
- **CI:** GitHub Actions run **#105** — **930 tests passed, 0 failed, 0 skipped**.
- **Follow-ups:** v0.22.1 (security and deployment gate) closes the spreadsheet-parser CVEs; v0.22.2 adds server-side import-confirmation protection. See `CHANGELOG.md` and `docs/SECURITY-AUDIT.md`.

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
- Migrations 0015–0018 apply at start. They are additive, and existing balances are unchanged (proven by the drill).
- Large databases: create the 0018 index `CONCURRENTLY` beforehand ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md)).
- Production now **refuses to boot** with demo flags on a non-`_demo` database, missing or short secrets, a half-configured bKash or a non-https `NEXT_PUBLIC_APP_URL`.
- Do not roll back the application alone after a credit note has been approved. See the runbook.

## Verification
[TEST-RESULTS.md](TEST-RESULTS.md): GitHub Actions run #105 — **930 tests passed, 0 failed, 0 skipped**; restricted local environment — 928 passed, 2 environment-dependent failures (labelled as such in TEST-RESULTS.md); 94 local browser checks, 0 failures; tsc clean, build OK, backup/restore drill passed.

## Not in this release
[KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). No Twilio, telephony, SMS/OTP, paid API or live bKash was added or changed.
