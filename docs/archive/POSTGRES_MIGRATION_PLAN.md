# Historical PostgreSQL design record

Written for v0.11.0. PostgreSQL shipped in v0.18.0. The current schema and runbook are in migrations/ and DEPLOY.md. The original proposal follows.

# DueMate — Postgres Migration Plan (v0.11.0, Phase 5)

**Status: PLAN ONLY. Nothing in this document has been implemented.**
No app code, test, version number, or changelog entry was changed to
produce it. The migration itself is a separate, future piece of work
that starts from this plan.

**Scope of the evidence:** this plan was written by reading the
v0.11.0 tree at the repo root (`lib/db.ts` — 1,364 lines,
`lib/schema.sql` — 242 lines, `package.json`, `render.yaml`,
`DEPLOY.md`, `server/media-bridge.mjs`, `prisma/seed.mjs`,
`lib/receipts.ts`, `lib/retailer-links.ts`, `lib/ai-rate-limit.ts`,
`lib/auth.ts`, `lib/call.ts`, `lib/admin-bootstrap.mjs`,
`server/start.mjs`, the `Dockerfile`, and the test files).
Counts in this document were produced by grepping that tree, not from
memory; the full inventories are in Appendix A (tables) and Appendix B
(helpers) so a reviewer can check completeness line by line.

> **Honest limit, up front — read before trusting any SQL below.**
> The sandbox this plan was written in has **no Postgres server, no
> Docker, and no `psql`**. Every SQL snippet in this document is
> **unexecuted** and must be validated against a real Postgres
> (local `docker-compose` or Render Postgres on staging) before any
> cutover is attempted. Section 10 lists the riskiest translations.
> Nothing here is a verified migration — it is a checked inventory
> plus a reasoned sequence for doing one.

---

## 1. Goal + non-goals

### Goal

Replace the single SQLite file (`data/duemate.db`, reached through
`DATABASE_FILE`) with a shared, durable Postgres database, so that:

- the Next.js app **and** the media bridge (`server/media-bridge.mjs`)
  read and write the **same** database through a network connection,
  instead of sharing one file on one disk on one host;
- concurrent writers are handled by real row-level locking and
  transactions instead of SQLite's single-writer `BEGIN IMMEDIATE`
  serialisation of the whole database;
- data survives a redeploy, a restart, a host move, and a disk loss
  (managed backups / point-in-time recovery, depending on the
  Postgres provider chosen — see §7);
- the service can later scale past one container, which the
  one-file-one-disk arrangement can never do.

### Non-goals (explicitly out of scope for this migration)

- **No schema redesign.** Same 19 tables, same columns, same
  constraints, same defaults — only the type spellings change where
  Postgres forces it (§3). No tables added, removed, or merged.
- **No new features.** No new endpoints, no new UI, no behaviour
  change in the rules engine (`lib/rules.ts`), the call brain
  (`lib/call.ts`), bKash, Twilio, receipts, or retailer links.
- **No API contract change.** Route handlers keep the same request
  and response shapes; the only change inside them is `await`ing
  helpers that become async (§4).
- **No change to money semantics.** Promise Lock caps, weekly
  windows, idempotency keys, conditional attempt transitions, and
  receipt fingerprints behave exactly as they do today — the
  migration must be provable by the existing 184-test suite run
  against Postgres (§6), not by re-arguing the rules.
- **No live-payment enablement.** This migration is a precondition
  for live payments (see DEPLOY.md), not the step that turns them
  on. bKash stays sandbox until its separate onboarding is done.

---

## 2. Driver choice

### Decision: `pg` (`node-postgres`), Pool-based

Add:

```json
"dependencies": {
  "pg": "^8.13.0"
},
"devDependencies": {
  "@types/pg": "^8.11.0"
}
```

(Pin the exact resolved versions in `package-lock.json` at install
time with `npm install pg @types/pg --save-dev @types/pg` — verify
the latest 8.x at that moment; the range above is the floor, not a
claim about what is newest. `pg` ships no bundled TypeScript types,
which is why `@types/pg` is a separate install.)

### `pg` vs `postgres.js` — the brief comparison

| | `pg` (`node-postgres`) | `postgres.js` (`postgres`) |
|---|---|---|
| Maturity / ecosystem | The default Node Postgres driver for a decade; the one `node-pg-migrate`, `pg-mem`, most ORMs, and most Render/Neon/Supabase examples target. | Newer, smaller, well-regarded; tagged-template API. |
| Transactions | Explicit `client = await pool.connect()` + `BEGIN`/`COMMIT`/`ROLLBACK` + `client.release()` — maps 1:1 onto the five `BEGIN IMMEDIATE` sites in this codebase (§4). | `sql.begin(...)` callback style; also fine, but a second transaction idiom to learn. |
| Prepared statements | Positional `$1, $2, …` placeholders — a mechanical rewrite of the current `?` placeholders (§4). | Tagged templates (`` sql`... ${x} ` ``) — a rewrite of every query's *shape*, not just its placeholders. |
| Pooling | `new Pool(...)` with `max`, `idleTimeoutMillis`, `connectionTimeoutMillis` — exactly the knobs §5 needs. | Built-in pool, fewer knobs exposed. |
| Risk for this codebase | Lowest: the largest body of examples for the exact patterns used here (conditional `UPDATE … RETURNING`, `ON CONFLICT`, advisory locks). | Low, but every helper would change idiom as well as syntax, and fewer people have debugged its edge cases. |

**Justification:** this migration is already a large mechanical
rewrite (94 `prepare(` calls, 75 exported functions, 48 importing
files — §10). The driver should minimise *additional* change, not
add a new query idiom on top. `pg` keeps every query as a string
with placeholders, so the port is placeholder renumbering plus
`RETURNING`/`rowCount` adjustments, and its transaction API mirrors
the current code most closely. `postgres.js` is a legitimate driver
and would work; it is not picked because it would make the diff
bigger and the review harder for no capability this app needs.

### The sync → async shift — addressed head-on

This is the single biggest design decision in the migration, and
there are only two honest options:

**Option A (recommended): make every `lib/db.ts` helper `async`.**
Every helper returns a `Promise`, every caller `await`s it. The
function names, argument order, and return *shapes* stay identical;
only `async`/`await` is added at each call site.

**Option B (rejected): a sync-lookalike wrapper.** There is no
synchronous Postgres driver for Node. Faking one would need
`deasync`-style blocking of the event loop, a worker-thread
round-trip that blocks the caller, or a child process — all of which
are fragile, unidiomatic, and would hide real latency behind a sync
signature. It would also break under Next.js's server runtime in
ways that are hard to debug. **Do not do this.**

Option A is recommended because:

- Node's Postgres drivers are async-only; fighting that is more
  risk than the refactor.
- The call sites are already mostly `async` (route handlers,
  `lib/call.ts`'s brain, the media bridge's `async` methods), so
  the `await` usually slots into an existing `async` function.
  The genuinely sync call sites are the four server components
  (`app/page.tsx`, `app/admin/page.tsx`, `app/retailer/page.tsx`,
  `app/receipts/verify/page.tsx`) — server components *can* be
  `async`, so they `await` the helpers directly.
- `lib/ai-rate-limit.ts`'s `checkAiRateLimit` and
  `lib/retailer-links.ts`'s `mintRetailerLink` /
  `consumeRetailerLinkToken` / `createRetailerSessionToken` /
  `getRetailerShopId` become `async` too; their callers are route
  handlers (already `async`) except `getRetailerShopId`, which is
  called from `requireRetailer` — also route-handler context.
- The one place that needs a real redesign, not just `await`, is
  `lib/admin-bootstrap.mjs` (§7): it takes a `DatabaseSync` handle
  today, and must take a `pg` client/pool instead.

**Blast radius of Option A (counted, §10):** 75 exported functions
in `lib/db.ts`, 52 files importing it (41 app/lib/server files —
31 of the 39 route handlers directly, plus 4 server components,
5 lib modules, and the media bridge — + 11 test files). Every one of those
files gets a mechanical `await` pass. That is large but entirely
mechanical, and it is exactly what the test suite (§6) is for.

---

## 3. Schema translation table

### Conventions adopted for the whole translation

- **Primary keys: `GENERATED ALWAYS AS IDENTITY`, consistently.**
  (`SERIAL` is the older shorthand for the same thing; `IDENTITY`
  is the SQL-standard form, is what `pgloader` and `node-pg-migrate`
  generate, and avoids the implicit-sequence surprises of `SERIAL`.)
  Every `id INTEGER PRIMARY KEY AUTOINCREMENT` becomes
  `id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY`.
  After any bulk import, each sequence must be reset with
  `SELECT setval(pg_get_serial_sequence('table','id'), MAX(id))`
  (see §8) or later inserts will collide with imported ids.
- **Booleans: `INTEGER 0/1` → `BOOLEAN`.** With a `USING`
  conversion on import (`USING (col <> 0)`).
- **Timestamps: see the datetime rules below — this is the riskiest
  part of the translation (§10).**
- **Everything else stays the same type** (`TEXT`, `INTEGER`),
  including the two JSON-in-`TEXT` columns (`shops.delivery_rule`,
  `calls.history`). Moving them to `JSONB` is a *possible*
  follow-up, deliberately **not** part of this migration (non-goal:
  no schema redesign).
- **Foreign keys, `UNIQUE` constraints, and partial unique indexes
  are carried over verbatim** — Postgres supports all of them with
  the same semantics. SQLite `ON CONFLICT … DO UPDATE SET …
  excluded.…` upserts (used by `setPermission`,
  `recordLoginFailure`, `checkAiRateLimit`) are already valid
  Postgres syntax and port unchanged except for placeholders.
- **`CREATE TABLE IF NOT EXISTS` disappears.** The schema is owned
  by the migration runner (§3.4), not re-executed on every open.
  `lib/schema.sql` becomes the *source* the first migration is
  generated from, then is frozen as a historical reference — or,
  preferably, deleted once the migration files exist, so there is
  exactly one source of truth. (Decide at implementation time;
  do not keep two live copies.)

### 3.1 Datetime mapping — the rule, and the two traps

Current convention in SQLite: **all datetimes are `TEXT`**.

- `created_at`, `issued_at`, `captured_at`, `expires_at`,
  `locked_until` hold either full ISO strings from
  `new Date().toISOString()` (e.g. `2026-11-29T18:16:00.000Z`) or
  `datetime('now')` output (`2026-11-29 18:16:00` — UTC, no
  timezone designator, no fractional seconds).
- `due_date`, `promised_date`, `delivery_date`,
  `expected_delivery_date` hold **date-only** strings
  (`2026-12-12`).
- `paid_at` is **mixed in the wild**: the column default is
  `datetime('now')` (a timestamp string), but `recordPayment`
  writes `new Date().toISOString().slice(0, 10)` (a date-only
  string), and the seed writes a date-only string. Any import must
  normalise `paid_at` to its date portion — see §3.2.
- `ai_rate_limits.window_start` is an **INTEGER epoch-millisecond**
  count, not a datetime string at all.

Mapping:

| SQLite today | Postgres | Notes |
|---|---|---|
| `created_at TEXT DEFAULT (datetime('now'))` (all tables) | `TIMESTAMPTZ NOT NULL DEFAULT now()` | `datetime('now')` is UTC; on import, treat the stored string as UTC (append `Z` / cast with `AT TIME ZONE 'UTC'`). `now()` is transaction-start time in Postgres, not wall-clock-per-statement — close enough for audit timestamps, and the standard default. |
| `expires_at TEXT` (`retailer_links`, `retailer_sessions`, `sessions`) | `TIMESTAMPTZ NOT NULL` | Values are `toISOString()`; comparisons in code (`expires_at > datetime('now')`, `new Date(row.expires_at)`) become `expires_at > now()` in SQL and `row.expires_at` as a `Date` from `pg` (see §3.3). |
| `locked_until TEXT` (`login_attempts`) | `TIMESTAMPTZ` (nullable) | Same as above. |
| `captured_at TEXT` (`shop_permissions`) | `TIMESTAMPTZ` (nullable) | Same. |
| `issued_at TEXT` (`receipts`) | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Receipt *verification* uses `promised_date`, not `issued_at`, so this column's exact type is low-risk. |
| `due_date TEXT` (`invoices`), `promised_date TEXT` (`promises`), `delivery_date TEXT` (`deliveries`), `expected_delivery_date TEXT` (`deliveries`) | `DATE NOT NULL` (and `expected_delivery_date DATE NOT NULL DEFAULT '0001-01-01'` — see below) | These are calendar dates, never times. `DATE` keeps `paymentHistoryForShop`'s `date(p.paid_at) <= i.due_date` comparison as a plain `p.paid_at <= i.due_date` on two `DATE`s. |
| `paid_at TEXT` (`payments`) | `DATE NOT NULL DEFAULT CURRENT_DATE` | **Trap:** the SQLite default is a timestamp string while the app writes date-only strings. Normalise on import to the date portion (`paid_at::date` after parsing as UTC). The `DEFAULT (datetime('now'))` in SQLite is effectively "today in UTC", which is what `CURRENT_DATE` gives in the session timezone — set the Postgres session/database timezone to UTC (§7) so the two agree. |
| `expected_delivery_date TEXT NOT NULL DEFAULT ''` | `DATE` with a sentinel, or nullable | **Trap:** empty string is not a valid `DATE`. Two options: (a) make it nullable and convert `''` → `NULL` on import, updating `getDeliveryById`/`getDeliveryForPromise` callers to treat `null` as "no agreed date" (the `DeliveryRow` type changes `expected_delivery_date: string` to `string \| null`); (b) keep `NOT NULL` with a sentinel date. **Recommend (a)** — `NULL` means "absent" and the delay endpoint already treats empty as absent. This is the one deliberate (tiny) type-shape change in the migration; flag it in review. |
| `window_start INTEGER` (`ai_rate_limits`) | `BIGINT NOT NULL` | Keep the epoch-ms integer — the rate-limit math in `lib/ai-rate-limit.ts` compares epoch milliseconds. Changing it to `TIMESTAMPTZ` would rewrite arithmetic for no benefit. |
| `duration INTEGER`, `no_input INTEGER`, `failures INTEGER`, `count INTEGER`, all `amount`/`price`/`weekly_cap`/`delivery_late_days` | `INTEGER` (unchanged) | Amounts are whole taka; no money-precision issue arises. |
| `matched INTEGER`, `calls_allowed INTEGER`, `active INTEGER` | `BOOLEAN NOT NULL DEFAULT false/true` | `matched` default `false`; `calls_allowed` default `true`; `active` default `true`. Import with `USING (col <> 0)`. All `matched = 1` / `calls_allowed === 1` / `active ? 1 : 0` code becomes `matched = true` / boolean handling (§4). |
| `history TEXT DEFAULT '[]'`, `delivery_rule TEXT` | `TEXT` (unchanged) | JSON-in-TEXT, parsed in code. `JSONB` is a follow-up, not this migration. |

### 3.2 Table-by-table translation (19 tables)

`id … GENERATED ALWAYS AS IDENTITY PRIMARY KEY` is abbreviated
`id PK` below; `TIMESTAMPTZ` is abbreviated `tstz`. `FK` means a
`REFERENCES` clause identical to today's. Unmentioned columns keep
their current type and default, with `datetime('now')` → `now()`.

| # | SQLite table | Postgres equivalent (deltas only) |
|---|---|---|
| 1 | `distributors` | `id PK`; `name TEXT NOT NULL`; `created_at tstz NOT NULL DEFAULT now()`. |
| 2 | `shops` | `id PK`; `distributor_id INTEGER NOT NULL DEFAULT 1 REFERENCES distributors(id)` (unchanged — the FK added in v0.11.0 Phase 3 item 3e); `delivery_rule TEXT` (JSON, unchanged); `created_at tstz DEFAULT now()`. |
| 3 | `invoices` | `id PK`; `shop_id INTEGER NOT NULL REFERENCES shops(id)`; `number TEXT NOT NULL UNIQUE`; `due_date DATE NOT NULL`; `status TEXT NOT NULL DEFAULT 'OPEN'`; `created_at tstz DEFAULT now()`. |
| 4 | `promises` | `id PK`; `invoice_id FK`; `promised_date DATE NOT NULL`; `status TEXT NOT NULL DEFAULT 'LOCKED'`; `delivery_late_days INTEGER NOT NULL DEFAULT 0`; `created_at tstz DEFAULT now()`. |
| 5 | `payments` | `id PK`; `invoice_id INTEGER REFERENCES invoices(id)` (nullable, unchanged); `matched BOOLEAN NOT NULL DEFAULT false`; `attempt_id INTEGER REFERENCES payment_attempts(id)`; `idempotency_key TEXT`; `paid_at DATE NOT NULL DEFAULT CURRENT_DATE` (see §3.1 trap); `created_at tstz DEFAULT now()`. Partial unique index `idx_payments_idempotency_key ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL` — **identical syntax in Postgres**. |
| 6 | `disputes` | `id PK`; `invoice_id FK`; `category TEXT NOT NULL DEFAULT 'OTHER'`; `status TEXT NOT NULL DEFAULT 'OPEN'`; `created_at tstz DEFAULT now()`. |
| 7 | `shop_permissions` | `shop_id INTEGER PRIMARY KEY REFERENCES shops(id)` (PK-on-FK, unchanged); `calls_allowed BOOLEAN NOT NULL DEFAULT true`; `captured_by TEXT NOT NULL DEFAULT 'legacy'`; `captured_at tstz` (nullable); `scope TEXT NOT NULL DEFAULT 'ai-calls'`. |
| 8 | `escalations` | `id PK`; `invoice_id FK`; `created_at tstz DEFAULT now()`. |
| 9 | `receipts` | `id PK`; `promise_id FK`; `code TEXT NOT NULL UNIQUE`; `hash TEXT NOT NULL DEFAULT ''`; `issued_at tstz NOT NULL DEFAULT now()`. |
| 10 | `confirmations` | `id PK`; `invoice_id FK`; `created_at tstz DEFAULT now()`. |
| 11 | `deliveries` | `id PK`; `promise_id FK`; `delivery_date DATE NOT NULL`; `expected_delivery_date DATE` (nullable — see §3.1 trap); `created_at tstz DEFAULT now()`. |
| 12 | `calls` | `id PK`; `invoice_id FK`; `shop_id FK`; `stream_token TEXT NOT NULL DEFAULT ''`; `history TEXT NOT NULL DEFAULT '[]'` (JSON, unchanged); `no_input INTEGER NOT NULL DEFAULT 0`; `created_at tstz DEFAULT now()`. |
| 13 | `login_attempts` | `username TEXT PRIMARY KEY`; `failures INTEGER NOT NULL DEFAULT 0`; `locked_until tstz` (nullable). No FK (by design — unknown usernames never create rows). |
| 14 | `payment_attempts` | `id PK`; `invoice_id FK`; `bkash_payment_id TEXT UNIQUE` (nullable, unchanged); `bkash_trx_id TEXT`; `status TEXT NOT NULL DEFAULT 'created'`; `idempotency_key TEXT NOT NULL UNIQUE`; `created_at tstz DEFAULT now()`. Partial unique index `idx_payment_attempts_bkash_payment_id ON payment_attempts(bkash_payment_id) WHERE bkash_payment_id IS NOT NULL` — **identical syntax in Postgres**. |
| 15 | `retailer_links` | `id PK`; `shop_id FK`; `token_hash TEXT NOT NULL UNIQUE`; `expires_at tstz NOT NULL`; `used_at tstz` (nullable); `created_at tstz DEFAULT now()`. |
| 16 | `retailer_sessions` | `id PK`; `shop_id FK`; `token_hash TEXT NOT NULL UNIQUE`; `expires_at tstz NOT NULL`; `created_at tstz DEFAULT now()`. |
| 17 | `users` | `id PK`; `username TEXT NOT NULL UNIQUE`; `password_hash TEXT NOT NULL`; `role TEXT NOT NULL DEFAULT 'staff'`; `password_changed_at tstz` (nullable); `active BOOLEAN NOT NULL DEFAULT true`; `created_at tstz DEFAULT now()`. |
| 18 | `ai_rate_limits` | Composite PK `(session_hash, endpoint)` (unchanged); `session_hash TEXT NOT NULL`; `endpoint TEXT NOT NULL`; `window_start BIGINT NOT NULL`; `count INTEGER NOT NULL DEFAULT 0`. |
| 19 | `sessions` | `id PK`; `user_id INTEGER NOT NULL REFERENCES users(id)`; `token_hash TEXT NOT NULL`; `expires_at tstz NOT NULL`; `created_at tstz DEFAULT now()`. |

### 3.3 SQLite-only idioms — what each becomes

| SQLite idiom (where it lives) | Postgres equivalent |
|---|---|
| `AUTOINCREMENT` (every `id`) | `GENERATED ALWAYS AS IDENTITY` (§3, conventions). |
| `?` placeholders (all 94 `prepare(` calls in `lib/db.ts`) | Positional `$1, $2, …`, renumbered per query. Dynamic SQL (`updatePaymentAttempt` builds its `SET` list) must compute indices as it builds — a mechanical but error-prone step; test every dynamic query. |
| `INSERT OR IGNORE INTO distributors …` (`getDb()` startup seed; `prisma/seed.mjs`) | `INSERT … ON CONFLICT (id) DO NOTHING`. |
| `INSERT … ON CONFLICT(…) DO UPDATE SET … excluded.…` (`setPermission`, `recordLoginFailure`, `checkAiRateLimit`) | **Already valid Postgres** — port verbatim except placeholders. |
| `datetime('now')` (17× in `schema.sql`, 2× in `db.ts` queries) | `now()` as a column default; `now()` in the `consumeRetailerLink` `UPDATE` (`used_at = now() WHERE … AND expires_at > now()`). |
| `date(p.paid_at)` (`paymentHistoryForShop`) | Drops out: both sides are `DATE`, so `p.paid_at <= i.due_date`. |
| `PRAGMA journal_mode = WAL` / `PRAGMA foreign_keys = ON` (`getDb()`) | Deleted. Postgres enforces FKs always; there is no WAL-mode toggle. |
| `PRAGMA table_info(…)` / `PRAGMA foreign_key_list(shops)` (`ensureColumn`, FK warning) | Deleted with the migration runner (§3.4). The FK-presence warning goes away: the migration *creates* the FK, so there is no "old DB without it" state. |
| `info.lastInsertRowid` (every `create*` helper) | `INSERT … RETURNING id`, read `rows[0].id`. |
| `info.changes === 1` (conditional updates: `markPaymentAttemptExecuted`, `markPaymentAttemptFailed`, `consumeRetailerLink`, the `verified` transition in `settleBkashPaymentAtomic`) | `result.rowCount === 1` on the `UPDATE … RETURNING` / plain `UPDATE`. |
| `UNIQUE constraint failed: receipts.code` string-match retry (`closePromise`) | Catch Postgres error code **`23505`** (`unique_violation`) instead of parsing a message string. Any other error still aborts. |
| `SELECT … WHERE … ORDER BY id DESC LIMIT 1` | Unchanged (valid Postgres). |
| `COALESCE(SUM(…),0)` | Unchanged (valid Postgres). |
| `new Date(row.expires_at)` / `new Date(row.locked_until)` in code | `pg` returns `TIMESTAMPTZ` columns as JS `Date` objects by default, so `row.expires_at` is already a `Date` — the `new Date(...)` wrapping becomes redundant but harmless; simplify it during the port and let the types show it (`expires_at: Date` in row interfaces, or keep `string` and convert explicitly — pick one per file and be consistent). `DATE` columns come back as `Date` objects set to midnight UTC by default; format them with `toISOString().slice(0, 10)` where a `YYYY-MM-DD` string is needed downstream (e.g. receipt hashing, `isoWeekKey`). **This is a real bug risk** (§10): every place that today does string comparison on a date must be audited. |
| `db.exec(schema)` whole-file execution (`getDb()`) | The migration runner executes versioned migration files (§3.4). |

### 3.4 Migration runner — decision: `node-pg-migrate`

**Decision: `node-pg-migrate` (`node-pg-migrate@^7.9.0` — verify
the latest 7.x/8.x at install time), with migrations in
`migrations/*.js` (or `.ts` via `ts-node` — recommend plain `.js`
to avoid a build step in the migration path), run at startup from
`instrumentation.ts` (or `server/start.mjs` before `next start` —
pick the one place that owns startup and use it consistently)
and from a `npm run migrate` script.**

Justification vs the alternative (plain SQL files + a small
hand-written runner):

- **Versioned + reversible.** `node-pg-migrate` records applied
  migrations in a `pgmigrations` table and supports `down`
  migrations. A hand-rolled runner has to re-implement exactly
  that bookkeeping, and hand-rolled bookkeeping is where partial
  migrations go wrong.
- **It is the standard companion to `pg`.** Same placeholders,
  same Pool, same connection string; the migration that creates
  the schema and the code that queries it share one driver.
- **The `ensureColumn` history is the proof it is needed.**
  `lib/db.ts` currently carries **13 `ensureColumn` calls** (plus
  2 `CREATE UNIQUE INDEX IF NOT EXISTS` statements) that patch
  old databases at startup by inspecting `PRAGMA table_info`.
  That mechanism *is* a migration system — an implicit, unordered,
  unversioned, unreversible one. The Postgres migration must
  replace it with an explicit one, and the 13 `ensureColumn`
  columns become the first migrations' content where they are not
  already in the translated `schema.sql` (most already are; the
  migration files are generated from the *translated* schema, so
  the `ensureColumn` list is a checklist, not new work — see
  Appendix A notes).

**Migration file plan (first cut — to be finalised at
implementation time against a real Postgres):**

1. `0001_initial_schema` — all 19 tables, translated per §3.2,
   including both partial unique indexes and all FKs.
2. `0002_seed_distributors` — the `INSERT … ON CONFLICT (id)
   DO NOTHING` for distributors 1 and 2 (today in `getDb()`).
   Idempotent by construction.
3. No further migrations at cutover. Later schema changes get a
   new numbered file each; `ensureColumn` is deleted, never
   reintroduced.

**Rules for the new world:** migrations are append-only and
immutable once applied to staging/production; a mistake is fixed
by a *new* migration, never by editing an applied one; every
migration is tested on a throwaway Postgres before it touches
staging (§6).

---

## 4. How `lib/db.ts` helper signatures stay stable

### The seam

`lib/db.ts` is the **only** data-access module for the app and the
bridge: 52 files import it (41 app/lib/server files + 11 test
files, counted by grep — including dynamic `await import` in the
tests). The other files that touch the database directly are
`lib/ai-rate-limit.ts` (via `getDb()`), `prisma/seed.mjs`, and
`lib/admin-bootstrap.mjs` (which take their own `DatabaseSync`
handles — §7 covers their rewrite). The migration is therefore a
**`lib/db.ts` rewrite + an `await` pass over its callers**, not an
app rewrite — exactly as the header comment in `lib/db.ts`
already anticipates ("moving to hosted Postgres … is a db.ts
rewrite, not an app rewrite").

### What stays the same

- **Every function name, argument order, and return shape.**
  `lockPromiseAtomic(invoiceId, amount, promisedDate)` still
  returns `{ ok: true; promiseId; lockedBefore } | { ok: false;
  error; lockedBefore }`. `verifyReceipt(code)` still returns the
  same object. `listShops()` still returns `ShopRow[]`.
- **Row interfaces** (`ShopRow`, `InvoiceRow`, `PaymentRow`,
  `PromiseRow`, `CallRow`, `UserRow`, `SessionRow`,
  `RetailerLinkRow`, … — 18 exported interfaces/types in
  `lib/db.ts`), with exactly two deliberate exceptions: date
  columns that become `TIMESTAMPTZ`/`DATE` arrive as JS `Date`
  objects from `pg` (§3.3), and `expected_delivery_date` becomes
  `string | null` (§3.1). Decide per interface whether to type
  those fields as `Date` or convert back to ISO strings at the
  `db.ts` boundary. **Recommendation: convert back to strings at
  the boundary** (`toISOString()` / `slice(0, 10)`), so every
  caller above `db.ts` sees exactly the types it sees today and
  the blast radius stays inside `db.ts`. The cost is a small
  conversion helper per row type; the benefit is that 52 files do
  not need date-handling audits.
- **Business rules stay in code, not in SQL.** `checkPromiseLock`,
  `cashOutcome`, `isoWeekKey`, receipt hashing, phone
  canonicalisation — none of these move into the database.

### What changes, mechanically

- `getDb(): DatabaseSync` → `getPool(): pg.Pool` (module-level
  singleton; created from `process.env.DATABASE_URL`; throw a
  clear error at startup if it is unset — never silently fall
  back to SQLite, or a misconfigured deploy will write to a
  throwaway file and "lose" data).
- Every helper becomes `async` and `await`s `pool.query(...)`.
  Helpers that today call other helpers *inside* a transaction
  (`recordCashPaymentAtomic` calls `recordPayment` and
  `settleInvoice`; `settleBkashPaymentAtomic` calls
  `recordPayment` and `settleInvoice`; `lockPromiseAtomic` calls
  `lockedTotalForShop`) must take a **client** (checked-out
  connection) as an internal parameter, because a transaction in
  `pg` lives on one client, not on the pool. Pattern: public
  helper opens the transaction and passes its client to private
  `…Tx(client, …)` variants; the non-transactional public
  wrappers keep their names and delegate to the `…Tx` form with
  a pooled client. This is the one structural change inside
  `db.ts`; it is invisible to callers.
- `plain()` (the null-prototype normaliser) becomes unnecessary —
  `pg` returns plain objects — and can be deleted.
- The startup block in `getDb()` (schema exec, distributor seed,
  FK warning, 13 `ensureColumn` calls, 2 partial-index creates,
  phone canonicalisation loop) is deleted. The distributor seed
  becomes migration `0002` (§3.4). The phone-canonicalisation loop
  is a **one-off data fix**, not schema: run it once during the
  data import (§8) and drop it — Postgres shops are written
  canonical from day one by `createShop`.
- `DATABASE_FILE` is retired. Any code that still reads it after
  the migration is a bug; grep for it in CI or review.

### Transaction mapping — `BEGIN IMMEDIATE` → Postgres

There are **5 `BEGIN IMMEDIATE` sites** (4 in `lib/db.ts`, 1 in
`lib/ai-rate-limit.ts`). SQLite's `BEGIN IMMEDIATE` serialises
the *whole database* for the transaction's duration; Postgres
does not work that way, and a naive `BEGIN` would silently admit
the races SQLite was preventing. Each site needs its own
replacement:

| Site | Today (SQLite) | Postgres replacement |
|---|---|---|
| `recordCashPaymentAtomic` | `BEGIN IMMEDIATE`; re-check balance; conditional insert + settle | `BEGIN`; `SELECT … FROM invoices WHERE id = $1 FOR UPDATE` (row lock on the invoice); same re-check; `INSERT … RETURNING id`; `COMMIT`. The idempotency lookup is protected by the partial unique index — a concurrent duplicate insert fails with `23505`, which the code must catch and re-read as "duplicate" instead of erroring. |
| `settleBkashPaymentAtomic` | `BEGIN IMMEDIATE`; conditional `UPDATE … WHERE status IN ('created','executed')`, `changes === 1` checked | `BEGIN`; `SELECT … FROM payment_attempts WHERE id = $1 FOR UPDATE`; same checks; conditional `UPDATE … WHERE status IN ('created','executed') RETURNING id`, `rowCount === 1` checked; `COMMIT`. |
| `lockPromiseAtomic` | `BEGIN IMMEDIATE`; cap check + insert | `BEGIN`; `SELECT … FROM invoices WHERE id = $1 FOR UPDATE`; cap check via `lockedTotalForShop` *inside the same transaction* (it must read the client's snapshot, not the pool's); insert; `COMMIT`. **Plus the cross-invoice subtlety in §5** — the invoice row lock alone does not serialise two locks on *different* invoices for the *same retailer*. |
| `closePromise` | `BEGIN IMMEDIATE`; status update + receipt insert, `UNIQUE constraint failed` string-match retry | `BEGIN`; `SELECT … FROM promises WHERE id = $1 FOR UPDATE`; receipt insert with `ON CONFLICT (code) DO NOTHING … RETURNING` or catch `23505` and retry with a fresh code (up to 10 tries, as today). |
| `checkAiRateLimit` (`lib/ai-rate-limit.ts`) | `BEGIN IMMEDIATE`; read-then-write counter | Prefer a **single atomic upsert** and drop the transaction entirely: `INSERT … ON CONFLICT (session_hash, endpoint) DO UPDATE SET count = CASE WHEN <window expired> THEN 1 ELSE ai_rate_limits.count + 1 END, window_start = CASE … END … RETURNING count, window_start`. If the `CASE` form proves unreadable in review, keep `BEGIN` + `SELECT … FOR UPDATE` on the counter row. Either way the 429 semantics (deny *without* incrementing) must be preserved and tested. |

Isolation level: default `READ COMMITTED` is correct for all five
sites **with the row locks above**. Do not reach for
`SERIALIZABLE` — it would trade these explicit locks for
retry-on-serialization-failure logic across the whole app, which
is a bigger change for no benefit at this scale. If a future
audit finds a race the locks do not cover, that is the time to
revisit — with a failing test in hand.

### Helpers needing the most care

1. **`lockPromiseAtomic`** — the cap check spans *multiple shops*
   (same phone, any distributor) and the weekly window is computed
   in JS (`isoWeekKey`) over rows read inside the transaction.
   Needs the advisory-lock treatment in §5, and the
   `lockedTotalForShop`-inside-a-transaction refactor.
2. **`settleBkashPaymentAtomic`** — money + external callback
   idempotency. The conditional transition (`created`/`executed` →
   `verified`, `rowCount` checked) is the entire duplicate-callback
   defence; a port that drops the `WHERE status IN (…)` clause
   reintroduces the late-callback bug v0.11.0 Phase 1 fixed.
3. **`recordCashPaymentAtomic`** — idempotency-key duplicate path
   recomputes the outcome from payments `id <= original row`. In
   Postgres the same query works, but the duplicate *insert*
   path must handle `23505` (two concurrent first-submissions with
   the same key) by re-reading instead of failing.
4. **`consumeRetailerLink`** (via `consumeRetailerLinkToken` in
   `lib/retailer-links.ts`) — single-use proof is the conditional
   `UPDATE … WHERE used_at IS NULL AND expires_at > now()`
   returning `rowCount === 1`. One line, but it is a security
   property (a link consumed twice is a second retailer's session).
5. **`checkAiRateLimit`** — check-and-increment; the atomic-upsert
   form (§4 table) must preserve "deny without incrementing" and
   the 10-minute window rollover exactly.
6. **`closePromise`** — receipt-code retry loop; error-code
   handling changes from string matching to `23505`.
7. **`recordLoginFailure` / `isLoginLocked`** — the lockout state
   machine (5 failures → 15-minute lock, no extension while
   locked, expiry restarts counting from 1) is date arithmetic
   over `locked_until`; with `TIMESTAMPTZ` the comparisons move
   partly into SQL and partly stay in JS — keep them in JS over
   the `Date` objects `pg` returns, so the logic is reviewed in
   one place.
8. **`appendCallTurn` / `getCallHistory`** — read-modify-write of
   the `history` JSON text. Under concurrency two turns could
   overwrite each other (today SQLite's writer lock hides this;
   Postgres will not). Either `SELECT … FOR UPDATE` on the call
   row before appending, or accept last-writer-wins for a
   conversation log and note it. **Recommend `FOR UPDATE`** —
   the bridge and the TwiML route can both append to one call.
9. **`bumpCallNoInput`** — already a single atomic `UPDATE …
   SET no_input = no_input + 1`; ports trivially, but note it
   then re-reads the row — keep the re-read inside the same
   query with `RETURNING no_input` instead of a second round trip.

---

## 5. Concurrency + the bridge

### Sharing Postgres between app and bridge

Today the app and the media bridge share one SQLite file on one
disk, which is *why* they must run in one container. With
Postgres that constraint disappears: both processes connect to
the same database over the network with their own pools.

- **App pool** (`lib/db.ts`, `getPool()`): `max: 10`,
  `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 5_000`.
- **Bridge pool** (same `getPool()` via its `lib/db.ts` import):
  `max: 5` — the bridge is capped at 10 concurrent streams and
  does a handful of queries per turn, so 5 is generous.
- **Total: 15 connections** from the service, leaving headroom
  for a `psql` admin session, the seed/migration run, and the
  provider's own overhead. **Verify the plan's `max_connections`
  in the Render dashboard at implementation time** and adjust
  these numbers down if the plan allows fewer — never up without
  checking. (Render's free Postgres tier is small and, at the
  time of writing, time-limited — see §7. Do not size the pool
  from a guess.)
- Set the database timezone to UTC (`ALTER DATABASE … SET
  timezone TO 'UTC'` or `SET timezone = 'UTC'` per connection)
  so `CURRENT_DATE` and `now()` agree with the app's UTC
  assumptions (§3.1, `paid_at` default).
- **No more file locking.** There is no `-wal`/`-shm`, no
  `SQLITE_BUSY`, no single writer. Two processes — and, later,
  two containers — write concurrently and correctly, *provided*
  the row locks in §4 are in place. Anything that relied on
  SQLite serialising the whole database must be re-examined;
  §4's table is that examination.

### What replaces `BEGIN IMMEDIATE` serialisation

Three Postgres mechanisms, used where each fits:

1. **Row locks — `SELECT … FOR UPDATE`.** The default replacement
   for the four `db.ts` transactions: lock the invoice / attempt /
   promise row being decided on, then decide. Two transactions
   touching the *same* invoice serialise; transactions on different
   invoices proceed in parallel (which is the point — throughput
   goes up, correctness stays).
2. **Conditional `UPDATE … WHERE … RETURNING` + `rowCount`.**
   The single-use / single-transition proofs (`consumeRetailerLink`,
   `markPaymentAttemptExecuted/Failed`, the `verified` transition)
   were already written this way in SQLite; they port unchanged
   in shape and are the strongest pattern in the codebase — keep
   them everywhere a state machine must move exactly once.
3. **Advisory locks — `pg_advisory_xact_lock(hashtext(…))`.**
   Needed for exactly one case: **`lockPromiseAtomic` across
   distributors.** The cap is per *retailer phone*, not per
   invoice, so two concurrent locks on *different* invoices of the
   same retailer (e.g. Karim Traders under Distributor 1 and
   under Distributor 2) would each take a different invoice row
   lock and both pass the cap check — the race SQLite's
   whole-database lock prevented. The fix is a transaction-scoped
   advisory lock keyed on the canonical phone:
   `SELECT pg_advisory_xact_lock(hashtext($1))` with the
   canonical `01…` phone (or the shop id when the shop has no
   phone, matching `lockedTotalForShop`'s no-phone branch) taken
   *before* the cap check inside `lockPromiseAtomic`. The lock is
   released automatically at `COMMIT`/`ROLLBACK`. This is the
   subtlest concurrency point in the migration and needs a
   dedicated concurrent test (§6).
   - Alternative considered and rejected: `SERIALIZABLE`
     isolation for `lockPromiseAtomic` only — it would work, but
     it introduces retry-on-`40001` handling in one helper while
     everything else stays `READ COMMITTED`. The advisory lock is
     explicit, local, and testable.

### Bridge placement — recommendation: stay co-located

**Recommend the bridge stays in the same Render web service,
started by `server/start.mjs` exactly as today.** The DB being
shared removes the *only* reason the two processes had to share a
container (one SQLite file), but splitting the bridge into its
own service buys nothing yet and costs a second service, a second
deploy, and a second set of env vars — while the bridge's public
reachability problem (Render routes public traffic only to the
app's `$PORT`; see DEPLOY.md) is *unchanged* by this migration
and still needs a host where its port is publicly reachable for
live media-stream calls. Revisit the split when the bridge needs
independent scaling or its own public port — not as part of this
migration.

What *does* change for the bridge: it reads `DATABASE_URL`
instead of `DATABASE_FILE`, and its `lib/db.ts` calls become
`await`ed (its handlers are already `async`, so this is a small
diff). Its stream-token check (`timingSafeEqual` against
`calls.stream_token`) is unchanged — the token is data, not a
database feature.

---

## 6. Test strategy

### What can be tested without a live Postgres

- **Pure helpers** (no DB): `lib/rules.ts` (`checkPromiseLock`,
  `cashOutcome`, `isoWeekKey`), `lib/receipts.ts` (hash kinds),
  `lib/phones.ts` (canonicalisation), the receipt-code generator.
  These do not change in the migration and their tests run
  unchanged — they are the control group proving the rules did
  not move.
- **`pg-mem`** (in-memory Postgres emulation for Node) for SQL
  shape: the ported queries (placeholder numbering, `RETURNING`,
  `ON CONFLICT`, partial-index behaviour) can be exercised
  against `pg-mem` in the existing `node --test` suite with no
  server. **Honest limits:** `pg-mem` is an emulation, not
  Postgres. It does not support advisory locks
  (`pg_advisory_xact_lock`), its type coercion (notably
  `TIMESTAMPTZ`/`DATE` → JS values) differs from `pg`'s, and
  passing against `pg-mem` proves query *shape*, not Postgres
  behaviour. Treat `pg-mem` results as a smoke check only; a
  green `pg-mem` run is **not** evidence the migration works.
  (Alternative with the same caveat: `testcontainers` — needs
  Docker, which the sandbox also lacks.)

### What needs a live Postgres

- **Everything that matters.** The full 184-test suite re-run
  against a real Postgres (§6, below); the five transaction
  sites under concurrency; the advisory-lock case; the datetime
  edge cases (`paid_at` mixed content, `expected_delivery_date`
  `''` → `NULL`, `expires_at`/`locked_until` comparisons).
- **Locally:** `docker-compose` with a `postgres:16` (or newer
  — pick the major version Render provisions, and use the *same*
  major locally and on Render; do not develop against 16 and
  deploy to 15) service, one database per test run.
  The repo needs a `docker-compose.yml` (dev-only, not deployed)
  and a `DATABASE_URL` for tests (e.g.
  `postgres://duemate:<password>@localhost:5432/duemate_test` —
  placeholder credentials only; real values live in the local
  `.env`, never in the repo).
- **On staging:** a Render Postgres instance attached to a
  staging web service (§7), running the migrated build against
  a copy of production data (§8) before the production cutover.

### Which existing tests must be re-run against Postgres

All of them — but the DB-touching files are the gate, and they
need more than a re-run: their *setup* changes. Today 10 test
files point `process.env.DATABASE_FILE` at a per-file temp
`test.db` (`tests/auth.test.ts`, `tests/calls.test.ts`,
`tests/distributors.test.ts`, `tests/media-stream.test.ts`,
`tests/routes.test.ts`, `tests/security.test.ts`,
`tests/phase1.test.ts`, `tests/phase2.test.ts`,
`tests/phase3.test.ts`, `tests/phase4.test.ts`), and
`tests/media-harness.mjs` does the same for the bridge.
`node --test` runs test files in **parallel processes**, so the
temp-file-per-file isolation must be replaced with
**one database (or schema) per test file** under Postgres —
e.g. `duemate_test_auth`, `duemate_test_phase1`, … — created
before the run and dropped after, or a single test database with
per-file schemas and `search_path`. Pick one, document it in the
test files, and make the setup fail loudly if `DATABASE_URL` is
unset (never silently fall back to SQLite, or the suite will go
green against the wrong database).

Files and what they gate:

| Test file | What it proves under Postgres |
|---|---|
| `tests/auth.test.ts`, `tests/security.test.ts` | Login lockout state machine, session handling, staff guards. |
| `tests/calls.test.ts`, `tests/media-stream.test.ts`, `tests/media-harness.mjs` | Call rows, stream-token verification, bridge against Postgres (the bridge is a second process — run the harness against the shared test DB). |
| `tests/distributors.test.ts`, `tests/phase2.test.ts` | Cross-distributor cap sharing, weekly windows, `lockPromiseAtomic` under concurrency (add a concurrent test: two simultaneous locks that together exceed the cap must admit exactly one — this test *cannot* pass without the §5 advisory lock). |
| `tests/phase1.test.ts` | bKash attempt lifecycle, conditional transitions, duplicate-callback safety, retailer links (single-use under concurrency — add a parallel-consume test). |
| `tests/phase2.test.ts` (cash) | `recordCashPaymentAtomic` idempotency, duplicate-key conflict, concurrent first-submissions with the same key (expect one row + one duplicate result, not a `23505` error surfacing). |
| `tests/phase3.test.ts`, `tests/phase4.test.ts` | Receipts (`DM-1042` legacy hash still verifies after import), rate limits (deny-without-increment, window rollover), permissions provenance. |
| `tests/routes.test.ts`, `tests/bkash.test.ts` | Route-level behaviour end to end against Postgres. |
| `tests/rules.test.ts`, `tests/qr.test.ts`, `tests/importRows.test.ts` | Unchanged (pure helpers / import parsing) — run as the control group. |

**New tests the migration must add** (not optional): the
concurrent `lockPromiseAtomic` test, the parallel retailer-link
consume test, the concurrent same-key cash test, and a
duplicate-bKash-callback test — all four encode races SQLite
hid and Postgres exposes. **Acceptance criterion:** the full
suite (184 tests as of v0.11.0, plus the new concurrency tests)
green against a real Postgres, twice in a row, before staging
cutover is even discussed.

---

## 7. Render Postgres service definition

### Recommended shape

One web service + one Postgres database, both declared in
`render.yaml` (Blueprint). The **disk is deleted** and
`DATABASE_FILE` is retired. The bridge stays co-located (§5).

```yaml
# Sketch — validate against Render's current Blueprint docs at
# implementation time; this has NOT been applied or deployed.
services:
  - type: web
    name: duemate
    env: docker
    dockerfilePath: ./Dockerfile
    plan: starter
    region: singapore
    startCommand: node server/start.mjs
    # NOTE: no `disk:` block any more — the SQLite file is gone.
    envVars:
      - key: NODE_VERSION
        value: "22"
      - key: DATABASE_URL
        fromDatabase:
          name: duemate-db
          property: connectionString
      # … all other env vars unchanged (GROQ_API_KEY, TWILIO_*,
      # BKASH_*, NEXT_PUBLIC_APP_URL, MEDIA_STREAM_URL,
      # MEDIA_BRIDGE_PORT, DUEMATE_ADMIN_PASSWORD,
      # RETAILER_LINK_SECRET, RECEIPT_HMAC_SECRET, CALL_HOURS_*)
      # DATABASE_FILE is REMOVED. Do not leave it set: a stale
      # DATABASE_FILE on a Postgres build is a trap for the next
      # person who greps for how the app finds its data.

databases:
  - name: duemate-db
    plan: basic
    region: singapore
    # postgresVersion: "16"   # pin the major version; use the same
    # major locally (docker-compose) and on Render.
```

Notes on the sketch:

- **`plan: basic`, not `free`.** At the time of writing,
  Render's free Postgres tier is time-limited (90 days) and is
  not a production database. Staging may use `free` *only* if
  its expiry is calendared and its data is treated as
  disposable; production uses `basic` (paid) or higher. Verify
  current Render pricing and limits at implementation time —
  do not take this paragraph's word for it.
- **`DATABASE_URL` via `fromDatabase`** is Render's mechanism
  for injecting the connection string; the value never appears
  in the repo. It must be a **pooled** connection string if
  Render offers one for the plan, or the app's own `Pool`
  (§5) is the only pooling — check at implementation time and
  note the choice in `render.yaml` comments.
- **Region stays Singapore** (closest to Bangladesh), same as
  the web service — the app and the database must be in the
  same region or every query pays cross-region latency.
- **No change to the Dockerfile** except that `npm ci` now
  installs `pg` + `@types/pg` (via the updated `package.json` /
  lockfile). Tesseract, ffmpeg, and python3 are unaffected.
- **`server/start.mjs` is unchanged in shape** (seed → bridge
  if configured → Next.js), but the seed it runs is the Postgres
  seed (below), and the "seed the disk database" comments must
  be updated so nobody goes looking for a disk.
- **Backups:** enable Render's backup/retention for the
  database at creation time and record the retention window in
  DEPLOY.md. A database without a tested restore is not a
  durable database — the cutover rehearsal (§8) should include
  one restore-from-backup drill on staging.

### The seed story

`prisma/seed.mjs` (97 lines; note: despite the directory name
there is **no Prisma schema or client** in this repo — the seed
uses `node:sqlite` directly) is rewritten to use `pg`:

- It reads **`DATABASE_URL`** (not `DATABASE_FILE`), connects
  with a one-off `Pool`/`Client`, runs the migrations first
  (or assumes they ran — pick one and document it; recommend
  the seed *assumes* migrations ran, so `start.mjs` order is
  migrate → seed → app), then inserts the demo data with the
  same rows and the same `INSERT … ON CONFLICT (id) DO NOTHING`
  guards.
- The **admin bootstrap is unchanged in behaviour**:
  `DUEMATE_ADMIN_PASSWORD` (≥ 8 chars) creates the first admin
  only when no users exist; `password_changed_at` stays `NULL`
  so the forced change still triggers; setting the variable
  later creates or resets nothing. What changes is the
  mechanism: `lib/admin-bootstrap.mjs` takes a `DatabaseSync`
  handle today (`db.prepare(…).get()/.run()`), so it needs a
  small `pg`-compatible adapter (an object with `get`/`run`
  over `pool.query`) or a rewrite to `async` `pg` calls.
  **Recommend the rewrite** — an adapter that pretends `pg` is
  `node:sqlite` is the sync-lookalike mistake in miniature.
  The seed's demo rows (5 shops, 5 invoices, 1 dispute,
  2 promises, receipt `DM-1042` with its legacy SHA-256 hash)
  are inserted unchanged — the legacy receipt must still
  verify after the move (§6, §8).
- The seed stays **idempotent**: "Already seeded" early-exit
  when shops exist, exactly as today. The start script keeps
  running it on every boot; on Postgres that is a cheap
  `SELECT COUNT(*)` plus the admin-bootstrap check.
- **Timezone:** the seed writes date-only strings for
  `due_date`/`promised_date`/`paid_at` — these become `DATE`
  literals under Postgres and need no conversion.

---

## 8. Cutover steps

Ordered checklist. Do not skip or reorder steps 1–4: the first
time this sequence runs end to end must be on **staging**, with
production data copied, never on production itself.

### Before cutover day

1. **Freeze the migration.** `lib/db.ts` rewritten, all callers
   `await`ed, full suite green against local Postgres twice
   (§6). No feature work lands during the cutover window.
2. **Provision staging.** Render Postgres (`basic` or `free`
   per §7) + staging web service from the migrated branch.
   Record the staging `DATABASE_URL` only in Render — never in
   the repo, chat, or screenshots.
3. **Get the SQLite file off the Render disk.** The production
   file lives at `/app/data/duemate.db` on the web service's
   disk. Copy it down (Render Shell/SSH, or a one-off job that
   uploads it to a private location) and **verify its integrity
   first**: `sqlite3 duemate.db "PRAGMA integrity_check;"` must
   return `ok`, and `.tables` must show all 19 tables. Keep
   this file — it is the rollback source (§9). Also copy the
   `-wal` file if one exists and checkpoint it (`PRAGMA
   wal_checkpoint(TRUNCATE);`) *before* copying, or the copy
   may be missing recently committed rows.
4. **Rehearse the import on staging** (steps 5–7 below against
   staging, with the copied file) until it runs clean twice.

### Cutover day

5. **Export from SQLite.** `sqlite3 .dump` is **not** sufficient
   — it emits SQLite dialect (different defaults, `AUTOINCREMENT`,
   `datetime('now')`) that Postgres will reject. Use one of:
   - **(Recommended) `pgloader`.** Purpose-built for
     SQLite → Postgres: `pgloader sqlite:///<path>/duemate.db
     postgresql://<user>:<password>@<host>:<port>/<db>` (with
     placeholders for the real credentials; never paste a real
     connection string into a doc, a ticket, or chat). It handles
     type mapping, sequences, and indexes, and reports per-table
     row counts. It needs to run where it can reach both the
     SQLite file (local copy from step 3) and the Postgres
     instance (network-reachable). Validate its type mapping
     against §3.2 on staging first — particularly `paid_at`
     (mixed content), `expected_delivery_date` (`''` → `NULL`),
     and the `INTEGER 0/1` → `BOOLEAN` columns.
   - **(Fallback) a small throwaway export script.** Node,
     reads each table from SQLite with the *current* code's
     queries, writes one JSON/CSV file per table (or
     Postgres `COPY` input), normalising datetimes per §3.1
     (timestamps as UTC ISO, `paid_at` to date-only,
     `expected_delivery_date` `''` → `NULL`, booleans `0/1` →
     `false/true`). More code to write and to get wrong than
     `pgloader`; use it only if `pgloader` proves unusable.
   Either way, **import into the *migrated* schema** (migrations
   already applied to the target database), not into a
   `pgloader`-created schema — the migration files are the
   schema's source of truth (§3.4).
6. **Verify row counts per table** (all 19 — no exceptions) plus
   content spot-checks, on staging first and then production:

   ```sql
   -- Run against SQLite (source) and Postgres (target) and diff.
   -- Example shape; repeat for all 19 tables in Appendix A.
   SELECT 'shops' AS t, COUNT(*) FROM shops
   UNION ALL SELECT 'invoices', COUNT(*) FROM invoices
   UNION ALL SELECT 'payments', COUNT(*) FROM payments
   -- … and so on for every table …
   ```

   Counts must match **exactly**. Then the content checks:
   `SUM(amount)` over `invoices` and `payments` matches;
   every `payments.attempt_id` still points at a
   `payment_attempts` row; every `shops.distributor_id`
   exists in `distributors`; receipt `DM-1042` still verifies
   via `GET /api/receipts/verify?code=DM-1042`; the admin
   user exists and `password_changed_at` is untouched.
7. **Reset sequences.** For every table with an `IDENTITY` id:
   `SELECT setval(pg_get_serial_sequence('shops','id'),
   (SELECT MAX(id) FROM shops));` — repeat for all 19 tables
   (or the script in step 5 does it). Then prove it: insert one
   throwaway row per table on staging and confirm the id is
   above the imported max, then delete it.
8. **Switch `DATABASE_URL`.** Point the production web service
   at the imported database (Render dashboard: set
   `DATABASE_URL` from the `duemate-db` database, remove
   `DATABASE_FILE`). Redeploy. The old disk and its SQLite file
   stay attached and untouched (§9) — do **not** delete the
   disk on cutover day.
9. **Smoke tests** (in order; any failure stops the rollout and
   starts §9):
   1. App boots; migrations report "already applied", no
      pending migrations.
   2. Staff login as admin at `/login` (and a non-admin staff
      login, if one exists).
   3. Dashboard loads with the imported shops/invoices.
   4. Promise lock: create a promise on an OPEN invoice
      (verify the cap math against the imported LOCKED rows),
      then close it KEPT and verify a receipt is minted and
      verifies at `/receipts/verify`.
   5. bKash callback path: replay a *sandbox* callback for an
      existing attempt (or run the sandbox checkout end to end)
      and confirm exactly one payment row and a SETTLED
      invoice — and that a duplicate callback settles nothing
      twice.
   6. Receipt verify: `DM-1042` returns valid/legacy.
   7. Retailer link: mint a link, open it once (works), open
      it again (refused as used).
   8. Cash payment with a fresh idempotency key settles
      correctly; the same key retried returns the duplicate
      result, not a second row.
   10. **Go-live criteria** (all must hold): row counts exact
      (§8 step 6); all 9 smoke tests pass; no errors in the
      Render logs for 30 minutes of normal use; the 184-test
      suite (plus new concurrency tests) is green against the
      *staging* database built from the same import; the
      rollback file and the pre-migration deploy are both
      confirmed available (§9). Only then is the cutover
      declared done — and only then may the disk-deletion be
      *scheduled* (not executed) for 30 days later.

---

## 9. Rollback

If any go-live criterion (§8 step 10) fails, roll back. The
rollback is a **redeploy + env flip**, not a data migration
backwards, and it has an honest data-loss window — read the
whole section before cutover day.

1. **Stop the Postgres build.** In the Render dashboard, roll
   the web service back to the **pre-migration deploy** (the
   last SQLite build — keep its deploy available and
   identifiable before cutover; if Render has already pruned
   it, redeploy the pre-migration commit). The Postgres build
   cannot read SQLite, so there is no "flip one env var"
   rollback — the *code* must go back too.
2. **Restore the env.** Set `DATABASE_FILE=/app/data/duemate.db`
   again (the disk was never deleted — §8 step 8) and remove
   `DATABASE_URL`. The app will open the SQLite file exactly
   as it left it.
3. **Verify.** Boot, log in, confirm the dashboard shows the
   pre-cutover data, and run smoke tests 2–4 and 6 from §8
   against the SQLite build.
4. **The data-loss window (stated honestly).** Any rows written
   to Postgres **after** the cutover — new promises, payments,
   calls, disputes, retailer sessions — **do not exist in the
   SQLite file** and will not come back by flipping the env.
   There is no automated reverse migration. If the cutover
   fails *during* the smoke tests (minutes in, before real
   users have written anything), the window is empty and the
   rollback is clean. If it fails *hours* in, after live use,
   the Postgres rows must be reconciled by hand (export the
   new rows from Postgres, re-enter or replay them against
   SQLite — payments need particular care, since a payment
   recorded in Postgres and then "lost" in rollback is a
   payment the retailer believes was made). **This is why the
   smoke tests run immediately after the switch and why
   go-live is not declared until they pass.** Keep the
   cutover window short, announce it, and do not take live
   payments during it.
5. **Keep the Postgres database** (do not delete it) until the
   rollback is verified and the post-mortem is written — it is
   the evidence for what went wrong and the source for any
   manual reconciliation in step 4.
6. **Keep the SQLite file and the disk for 30 days after a
   successful cutover** before deleting them, even when
   everything looks fine. Disk space is cheap; the only copy
   of pre-migration data is not.

---

## 10. Risks + honest limits

### What is unverified

- **There is no Postgres in the sandbox this plan was written
  in** — no server, no Docker, no `psql`, no `pgloader`.
  **Every SQL snippet in this document is unexecuted.** The
  translation table (§3), the `render.yaml` sketch (§7), the
  `pgloader` invocation (§8), and the sequence-reset SQL (§8)
  must all be validated on a real Postgres before cutover.
  The plan's value is the inventory (Appendices A and B) and
  the sequence — not the SQL text.
- The `render.yaml` `databases:` / `fromDatabase` syntax is
  written from knowledge of Render's Blueprint format; confirm
  it against Render's current docs at implementation time.
- `pg` / `node-pg-migrate` version ranges (§2, §3.4) are floors
  to verify at install time, not claims about the newest
  release.

### Riskiest translations

1. **Datetime handling (§3.1).** The `TEXT`-everywhere convention
   hides three different things (UTC timestamps without a
   designator, date-only strings, epoch-ms integers) and one
   mixed-content column (`paid_at`). A wrong assumption here
   silently shifts dates or breaks comparisons (`expires_at`,
   `locked_until`, weekly windows). Mitigation: the import
   script's normalisation rules are explicit in §3.1; add
   tests that import known rows and assert the Postgres values.
2. **The `ensureColumn` → migration-runner switch (§3.4).**
   Thirteen implicit patches become explicit versioned files.
   The risk is a column the new schema forgets (the
   `ensureColumn` list is the checklist — Appendix A notes
   each one). Mitigation: diff the migrated schema against
   `lib/schema.sql` + the `ensureColumn` list column by column
   before the first staging import.
3. **The sync → async refactor blast radius (§2, §4).**
   75 helpers, 52 files, 39 route handlers, plus the seed, the
   bridge, and 11 test files. A missed `await` returns a
   `Promise` where a row was expected and fails loudly (good)
   or, worse, a missing `await` inside a transaction helper
   interleaves queries across clients (bad). Mitigation: the
   full suite against live Postgres (§6) plus TypeScript
   (`tsc`) — a forgotten `await` on a `Promise<Row>` where a
   `Row` is used is usually a type error, which is why the
   `tsc` gate matters.
4. **The cross-distributor lock race (§5).** SQLite hid it;
   Postgres exposes it; only the advisory lock plus a
   dedicated concurrent test closes it. If the test is skipped,
   the migration ships a double-lock bug.
5. **`pg`'s date/time return types (§3.3).** `TIMESTAMPTZ` →
   `Date`, `DATE` → midnight-UTC `Date`. Every string
   comparison, `toISOString().slice(0, 10)`, and receipt-hash
   input that touches a date must be audited. The recommended
   boundary conversion (§4) contains this inside `db.ts`, but
   it must actually be done, not assumed.
6. **Connection management in Next.js.** A `Pool` created per
   request (e.g. inside a route handler instead of at module
   scope) will exhaust connections under load; a pool created
   in an Edge runtime will fail outright. The pool must be a
   module-level singleton in the Node runtime, and the
   implementation must confirm no route uses the Edge runtime.
7. **Import fidelity (§8).** `pgloader`'s type mapping, or a
   hand-written export script's normalisation, is the one
   place where production data can be silently corrupted.
   The per-table row counts and `SUM(amount)` checks are the
   minimum; add a hash comparison (e.g. `md5` over ordered
   key columns per table) if the team wants stronger proof.

### Estimated size of the change (rough, to be refined at implementation)

| Piece | Size (counted from the tree) |
|---|---|
| `lib/db.ts` rewrite | 1,364 lines, 75 exported functions, 94 `prepare(` calls, 5 transaction sites (4 here + 1 in `ai-rate-limit.ts`), 13 `ensureColumn` calls deleted |
| `lib/schema.sql` → migrations | 242 lines → ~2 migration files (initial schema + distributor seed); `schema.sql` frozen or deleted |
| `lib/ai-rate-limit.ts` | 153 lines; 1 transaction site rewritten (atomic upsert or `FOR UPDATE`) |
| `lib/retailer-links.ts`, `lib/auth.ts`, `lib/call.ts`, `lib/phone.ts` | `await` pass only (no logic change); `lib/call.ts` is 214 lines, `lib/auth.ts` 186 lines |
| `prisma/seed.mjs` + `lib/admin-bootstrap.mjs` | 97 lines + bootstrap rewritten to `async pg` |
| `server/media-bridge.mjs` | 571 lines; `await` pass on its 9 `db.ts` imports; `DATABASE_URL` instead of `DATABASE_FILE` |
| Callers | 52 files import `lib/db.ts` (41 app/lib/server + 11 test); 31 of the 39 route handlers import it directly (the other 8 reach the DB through `lib/call.ts`, `lib/auth.ts`, `lib/retailer-links.ts`, etc.); 4 server components |
| Tests | 14 test files, 184 tests; setup rewritten (one DB/schema per file); 4 new concurrency tests added |
| Config/docs | `package.json` (+`pg`, `@types/pg`, `node-pg-migrate`), `render.yaml` (disk removed, database added), `DEPLOY.md` (SQLite sections rewritten), `docker-compose.yml` (new, dev-only), `Dockerfile` (no change except via lockfile) |
| **Total, rough** | **~2,000–2,500 lines changed across ~55 files; the `db.ts` rewrite is the bulk of it.** Estimate: 1–2 focused days for the `db.ts` rewrite + `await` pass, a day for the test-setup rewrite and concurrency tests, and a day for staging import rehearsal and cutover — plus review time. Treat this as an order-of-magnitude estimate, not a commitment. |

### What this plan deliberately does not decide

- The Postgres provider if not Render (Neon/Supabase are named
  in DEPLOY.md as alternatives; the plan is written for Render
  Postgres and notes where a different provider would change
  §7).
- The exact `pg`/`node-pg-migrate` patch versions (verify at
  install time).
- Whether `lib/schema.sql` is deleted or frozen (decide at
  implementation time; never keep two live copies).
- Whether the `DATE`/`TIMESTAMPTZ` boundary conversion (§4) or
  `Date`-typed interfaces are used (recommendation given;
  implementation may choose the other with a note in review).

---

## Appendix A — Table inventory (19 tables, from `lib/schema.sql`)

Counted by grepping `CREATE TABLE` in `lib/schema.sql`: **19**.
Every table below must appear in the migrated schema, the import
verification (§8 step 6), and the sequence reset (§8 step 7).

| # | Table | Key facts for the migration |
|---|---|---|
| 1 | `distributors` | Seed rows 1–2 (migration `0002`). |
| 2 | `shops` | FK `distributor_id → distributors(id)` (v0.11.0 Phase 3 item 3e); `delivery_rule` JSON-in-TEXT; phone canonicalisation one-off fix at import. |
| 3 | `invoices` | `number UNIQUE`; `due_date` → `DATE`; `status` OPEN/SETTLED/DISPUTED. |
| 4 | `promises` | `promised_date` → `DATE`; `delivery_late_days` (ensureColumn). |
| 5 | `payments` | `attempt_id` FK (ensureColumn), `idempotency_key` (ensureColumn) + partial unique index; `paid_at` mixed content (§3.1). |
| 6 | `disputes` | `category` (ensureColumn). |
| 7 | `shop_permissions` | PK-on-FK `shop_id`; `captured_by`/`captured_at`/`scope` (ensureColumn). |
| 8 | `escalations` | — |
| 9 | `receipts` | `code UNIQUE`; `hash` (ensureColumn); legacy `DM-1042` must still verify. |
| 10 | `confirmations` | — |
| 11 | `deliveries` | `expected_delivery_date` `''` → `NULL` (§3.1). |
| 12 | `calls` | `stream_token` (ensureColumn); `history` JSON-in-TEXT. |
| 13 | `login_attempts` | PK `username` (no FK, by design); `locked_until` → `tstz`. |
| 14 | `payment_attempts` | `bkash_payment_id UNIQUE` + partial unique index; `idempotency_key UNIQUE`. |
| 15 | `retailer_links` | `token_hash UNIQUE`; `used_at`/`expires_at` → `tstz`. |
| 16 | `retailer_sessions` | `token_hash UNIQUE`; `expires_at` → `tstz`. |
| 17 | `users` | `username UNIQUE`; `password_changed_at` → `tstz` (nullable); `active` → `BOOLEAN`. |
| 18 | `ai_rate_limits` | Composite PK `(session_hash, endpoint)`; `window_start BIGINT` (epoch ms, unchanged). |
| 19 | `sessions` | FK `user_id → users(id)`; `expires_at` → `tstz`. |

`ensureColumn` columns (13 calls in `getDb()`, `lib/db.ts`):
`calls.stream_token`, `promises.delivery_late_days`,
`shops.delivery_rule`, `shops.distributor_id`,
`disputes.category`, `receipts.hash`, `payments.paid_at`,
`payments.attempt_id`, `payments.idempotency_key`,
`shop_permissions.captured_by`, `shop_permissions.captured_at`,
`shop_permissions.scope`, `deliveries.expected_delivery_date`.
Plus 2 `CREATE UNIQUE INDEX IF NOT EXISTS` statements
(`idx_payment_attempts_bkash_payment_id`,
`idx_payments_idempotency_key`) — all covered by the §3.2 table.

---

## Appendix B — Helper inventory (75 exported functions, from `lib/db.ts`)

Counted by grepping `^export function` in `lib/db.ts`: **75**
(`getDb` + 74 data helpers). Every one becomes `async` under
§2 Option A; names, arguments, and return shapes stay the same.
(Also exported: 18 interfaces/types and the constants
`MAX_LOGIN_FAILURES`, `LOGIN_LOCK_MINUTES`, `DISPUTE_CATEGORIES`.)

- **Connection:** `getDb`
- **Distributors/shops:** `listDistributors`,
  `getDistributorNameForShop`, `getShopRule`, `setShopRule`,
  `listShops`, `createShop`
- **Invoices:** `listInvoices`, `createInvoice`, `settleInvoice`,
  `updateInvoiceDueDate`, `paidTotalForInvoice`,
  `paymentHistoryForShop`, `outstandingTotal`
- **Payments:** `recordPayment`, `recordCashPaymentAtomic`,
  `listPayments`
- **bKash attempts:** `createPaymentAttempt`, `getPaymentAttempt`,
  `getPaymentAttemptByBkashId`, `updatePaymentAttempt`,
  `markPaymentAttemptExecuted`, `markPaymentAttemptFailed`,
  `settleBkashPaymentAtomic`
- **Promises:** `listPromises`, `lockedTotalForShop`,
  `createPromise`, `lockPromiseAtomic`, `setPromiseDelay`,
  `closePromise`
- **Receipts:** `listReceipts`, `verifyReceipt`
- **Disputes/confirmations:** `openDispute`, `confirmBalance`,
  `listConfirmationsForInvoice`, `resolveDispute`,
  `openDisputeReason`
- **Deliveries:** `recordDelivery`, `getDeliveryById`,
  `getDeliveryForPromise`
- **Permissions:** `getPermissions`, `getPermissionRecords`,
  `setPermission`
- **Escalations:** `createEscalation`, `listEscalations`
- **Calls:** `recordCall`, `getCallBySid`, `getCall`,
  `listCallsForInvoice`, `updateCallStatus`, `setCallOutcome`,
  `appendCallTurn`, `getCallHistory`, `bumpCallNoInput`
- **Users/sessions:** `toPublicUser`, `createUser`,
  `getUserByUsername`, `getUserById`, `listUsers`,
  `setUserActive`, `setUserPassword`, `createSession`,
  `getSessionByTokenHash`, `deleteSession`,
  `deleteSessionsForUser`
- **Login throttling:** `getLoginAttempt`, `isLoginLocked`,
  `recordLoginFailure`, `resetLoginFailures`
- **Retailer links/sessions:** `createRetailerLink`,
  `getRetailerLinkByTokenHash`, `consumeRetailerLink`,
  `createRetailerSession`, `getRetailerSessionByTokenHash`,
  `deleteRetailerSession`

Files that import `lib/db.ts` (52, counted by grep — static
`from` imports plus the tests' dynamic `await import`): 41
app/lib/server files — 31 of the 39 route handlers directly (the
other 8 reach the DB through `lib/call.ts`, `lib/auth.ts`,
`lib/retailer-links.ts`, etc.), the 4 server components
(`app/page.tsx`, `app/admin/page.tsx`, `app/retailer/page.tsx`,
`app/receipts/verify/page.tsx`), 5 lib modules
(`lib/auth.ts`, `lib/call.ts`, `lib/phone.ts`,
`lib/retailer-links.ts`, `lib/ai-rate-limit.ts`), and
`server/media-bridge.mjs` — and 11 test files
(`tests/auth.test.ts`, `tests/calls.test.ts`,
`tests/distributors.test.ts`, `tests/media-stream.test.ts`,
`tests/routes.test.ts`, `tests/security.test.ts`,
`tests/phase1.test.ts`, `tests/phase2.test.ts`,
`tests/phase3.test.ts`, `tests/phase4.test.ts`,
`tests/media-harness.mjs`). (`lib/rules.ts` only mentions
`lib/db.ts` in a comment; it is not an importer. `prisma/seed.mjs`
and `lib/admin-bootstrap.mjs` touch the database with their own
`DatabaseSync` handles instead — see §4 and §7.)

---

## Appendix C — Pre-implementation checklist (for the engineer who picks this up)

- [ ] Real Postgres available (local `docker-compose` + Render
      Postgres on staging) — §6.
- [ ] `pg` + `@types/pg` + `node-pg-migrate` installed; versions
      pinned in `package-lock.json` — §2, §3.4.
- [ ] Migration `0001` generated from §3.2; column-by-column diff
      against `schema.sql` + the 13 `ensureColumn` columns — §10.
- [ ] `lib/db.ts` rewritten per §4; `tsc` clean; every caller
      `await`ed — §4.
- [ ] The 4 new concurrency tests written and failing before the
      advisory lock, passing after — §5, §6.
- [ ] Full suite green against live Postgres, twice — §6.
- [ ] Staging import rehearsed twice from a copy of production
      data; row counts exact; `DM-1042` verifies — §8.
- [ ] Rollback deploy identified and `DATABASE_FILE` value
      recorded before cutover — §9.
- [ ] `DEPLOY.md` and `render.yaml` updated in the same change
      as the code — §7. (Do not ship the migration with stale
      deploy docs; the SQLite warnings in DEPLOY.md must be
      replaced, not left to contradict the new setup.)
