# DueMate v0.22.0 — release notes

- **Version:** 0.22.0 (`package.json`, `package-lock.json`)
- **Start:** `4bb5e5a` (origin/main, v0.21.3)
- **Branch:** `claude/duemate-final-production-readiness` (local; **not pushed**, because this session had no GitHub access)
- **Final code commit:** `4c32d46`. This documentation commit follows it with no code change. The ZIP's SHA-256 is given with the delivery, since a file cannot contain its own checksum.

## Commits

```
4c32d46 (12/n) damaged/scheme credit-note scenario test; drill label
8f42be8 (11/n) ageing shows verified payments per bucket; due-date range filter
9a2ca23 (10/n) docs, guides, production-readiness packet, scenarios 9/16 tests, onboarding route step
a12e7f5 (9/n)  house link style on new pages; badge pin
daf1d3a (8/n)  bounded pickers on settlement/promises/disputes; demo flags only on *_demo DBs; StaffBar at 320px; v0.22 browser checks
d112d2a (7/n)  SECURITY: no workspace data in dashboard redirect bodies for SR/must-change sessions
ad8ecd1 (6/n)  pending-cash index (0018); single-pass route summaries; credited_total check on both tables; persona/scale seed + profile
48c5ad7 (5/n)  env validation at boot, /api/health/ready, backup/restore/upgrade drill, queue waiting-for-check, SQL sidebar counts
548f0eb (4/n)  credit-notes, ageing, routes/SR and /sr UI; retailer credits + Bangla explainer; Bangla dispute rules
ff4f853 (3/n)  routes, SR field API, field visits + review, ageing, ledger export, credit limits (0017), roles in invites/users
d995bfe (2/n)  import batches (mapping, per-row outcomes, idempotent retries, locked validation, row report, template)
6b0d35d (1/n)  credit notes (0015), roles/routes/visits/import schema (0016), SR API allow-list, netFace everywhere
```

## What is new
See [IMPLEMENTATION.md](IMPLEMENTATION.md). In short: credit notes with approval; daily Excel/CSV import with batches; overdue ageing and export; accountant and SR roles with routes, an SR phone workspace and field-visit review; retailer page clarity in Bangla; Bangla dispute safety for the brief's statements; boot-time configuration checks, a readiness endpoint and a backup/restore drill; performance at 50k invoices; one High security fix (S1).

## Upgrade notes
- Migrations 0015–0018 apply at start. They are additive, and existing balances are unchanged (proven by the drill).
- Large databases: create the 0018 index `CONCURRENTLY` beforehand ([DEPLOYMENT-RUNBOOK.md](DEPLOYMENT-RUNBOOK.md)).
- Production now **refuses to boot** with demo flags on a non-`_demo` database, missing or short secrets, a half-configured bKash or a non-https `NEXT_PUBLIC_APP_URL`.
- Do not roll back the application alone after a credit note has been approved. See the runbook.

## Verification
[TEST-RESULTS.md](TEST-RESULTS.md): 930 tests (928 pass; 2 environmental preflight failures), tsc clean, build OK, 94/94 browser checks, backup/restore drill passed.

## Not in this release
[KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). No Twilio, telephony, SMS/OTP, paid API or live bKash was added or changed.
