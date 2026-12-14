# Migrations, backup and recovery

## Migrations

`migrations/00NN_*.js` (node-pg-migrate) run in order at server start, or with `npm run migrate`.

**Rollback truth (verified against the code, 13 December 2026; 0021–0024 checked 14 December 2026):** not every migration is additive and not every `down()` refuses.

- `0001_initial_schema` — `down()` **drops the core tables with CASCADE** (25 `DROP TABLE` statements). Destructive.
- `0002_seed_distributors` — `down()` **deletes** the seeded distributor rows and their auto-call settings.
- `0003_consent` — `down()` **drops the consent columns** (`consent_version`, `consent_granted_at`).
- `0004`–`0023` — every `down()` **throws/refuses**; the history they add must be preserved. (Some `up()` steps replace constraints/views, but none drop business data.)
- `0025_ai_usage_reservations` — adds `status`/`finalized_at` to `provider_usage_events`; `down()` drops both columns (in-flight reservations become ordinary usage rows).
- `0024_snapshot_immutability` — `down()` is narrow and truthful: it drops only the snapshot-immutability trigger/function (protection returns to convention-only); it changes no data.

**Never run `down()` against production data.** Rollback means restoring a reviewed backup into a new database and repointing the app (see Restore below) — never a destructive migration. Never deploy or roll back the application below v0.22.5: v0.22.4 and earlier generate retailer links with the internal proxy host behind Render (fixed in PR #18), and v0.22.3 and earlier also reopen the legacy-allocation double-count hole. Once migration 0021–0023 data exists, never deploy below v0.23.2 either — the snapshot, policy, partner-key, webhook-delivery and funnel history those migrations add must be retained; rollback is restore-from-backup only.

| Migration | What it adds |
|---|---|
| 0015_invoice_adjustments | Credit notes (`invoice_adjustments`, append-only `adjustment_events`), `invoices.credited_total`, approval policy columns on `distributors`. A guard trigger blocks edits after submission and all deletes. A deferred check enforces that `credited_total` equals the approved notes, on both tables, judged at commit. The balance view now subtracts approved credits. |
| 0016_roles_routes_visits_imports | Roles `accountant` and `sr`, `routes` and `shops.route_id` (same-workspace triggers), `field_visits` (append-only, review once), `import_batches` (append-only, unique file hash per workspace), `invoices.import_batch_id`. |
| 0017_shop_credit_limit | `shops.credit_limit` (nullable, ≥ 0). |
| 0018_pending_cash_index | Indexes for the pending-cash lookup in the balance view, plus routes and visits. At 50,000 invoices the ageing page went from about 50 s to under 1 s. |
| 0019_cash_assignments | Append-only audit table for confirmed-cash allocation to invoices. |
| 0020_cash_split_allocations | Extends `cash_assignments` for split allocation: one append-only row per line (`allocation_payment_id`, `request_key`); legacy rows keep NULLs. Additive over 0019; existing balances unchanged. |
| 0021_max_defensible_improvement | Receivables snapshots, plans/entitlements and usage metering, collection-policy/contact/AI-trace history, close-out and export records. Additive; `down()` refuses. |
| 0022_partner_integrations | Partner API keys (SHA-256 hash only), webhook endpoints (signing secret encrypted) and delivery history, aggregate onboarding funnel events. Additive; `down()` refuses. |

| 0023_dispute_resolved_at | Dispute `resolved_at` timestamp (provable-only backfill, else NULL = unknown). Additive; `down()` refuses. |

Fresh install: all 25 migrations (0001–0025) apply to an empty database (run by every test file).
Upgrade: proven from the v0.21.3 schema (0001–0014) with data. Every invoice's face value, verified payments, pending cash, collectible and status were unchanged afterwards (`scripts/backup-restore-drill.ts`, step 1).

## Backup

```bash
pg_dump --format=custom --no-owner --no-privileges --file duemate.dump "$DATABASE_URL"
```

The dump includes the triggers that make audit tables append-only and keep balances consistent. Restoring it restores the guards too.

## Restore

```bash
createdb duemate_restored
pg_restore --no-owner --no-privileges --exit-on-error --dbname postgres://…/duemate_restored duemate.dump
```

Restore into a **new** database, verify it, then repoint the app. Never restore over the live database.

## The drill (run it monthly)

```bash
npm run drill:backup     # = node --experimental-strip-types scripts/backup-restore-drill.ts
```

The drill needs only a local PostgreSQL superuser (`DRILL_ADMIN_URL`, default `postgres://duemate:duemate@localhost:5432/postgres`). It never reads `DATABASE_URL`, and it creates and drops only databases ending in `_drill`. It:

1. upgrades a v0.21.3-schema database with data to v0.22.0 and compares balances;
2. seeds two synthetic workspaces with the real application code: verified and pending cash, approved and pending credit notes, disputes, all four roles, a route with an SR, a field visit and an import batch;
3. dumps with `pg_dump` and restores with `pg_restore` into a fresh database;
4. compares per-workspace balances, every invoice row (hash), users, roles and password hashes, routes, audit row counts, triggers, tenant isolation and pending migrations. It also checks that the restored copy accepts a new invoice (sequences restored) and still refuses to delete an audit row or to break `credited_total`.

Evidence is written to `CONGRESS/production-readiness/evidence/backup-restore-drill.json`.
