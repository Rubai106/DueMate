// Postgres data access (v0.18.0) — the ONLY data-access module for the
// app and the bridge. Replaces the SQLite implementation (node:sqlite
// DatabaseSync) with a `pg` Pool. Every exported helper is async and
// returns the same names, arguments, and return shapes as before; only
// `async`/`await` was added at the call sites. The schema lives in
// migrations/ (node-pg-migrate), run at startup — there is no
// lib/schema.sql any more and no DATABASE_FILE.
//
// Boundary rule (migration plan §4): `pg` returns TIMESTAMPTZ as JS
// Date objects, DATE as 'YYYY-MM-DD' strings, BOOLEAN as booleans and
// BIGINT as strings. This module converts back to the shapes callers
// have always seen — ISO strings for timestamps, 'YYYY-MM-DD' for
// dates, 0/1 numbers for the flag columns, '' for the absent-date
// markers — so the conversion stays inside this file and no caller
// needs a date-handling audit. The two deliberate exceptions: dates
// that were ''-as-absent in SQLite are nullable in Postgres and come
// back as '' (expected_delivery_date, expired_at) or undefined
// (original_promised_date) at the boundary.
//
// Transactions: a transaction lives on ONE checked-out client. Public
// helpers that must run inside a caller's transaction take an optional
// trailing `client` argument; the `…Tx` variants are the same work on
// a supplied client, and `withTx` opens the transaction. A helper that
// is only ever called inside a transaction exists only as a `…Tx`
// function. Never share a client across concurrent callers, and never
// hold a module-level "current client" — Next.js serves requests
// concurrently.

import pg from "pg";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { billStates } from "./bill-states.ts";
import { parseDeliveryRule, cashOutcome, isoWeekKey, checkPromiseLock, shiftDueDate, applyDeliveryRule, validatePromiseDate, promiseOptions, instalmentPlanDates, type DeliveryRule } from "./rules.ts";
import { consentKind, NO_CONTACT_SQL } from "./consent.ts";
import { canonicaliseBDPhone, isUsableBDPhone } from "./phones.ts";
import { dhakaTodayISO, isPromiseExpired } from "./dates.ts";
import { isRealCalendarDate } from "./importRows.ts";
import {
  IMPORT_CONFIRM_LIMITS,
  ImportRequestValidationError,
  validateImportRows,
} from "./importConfirmValidation.ts";
import { evidenceFingerprint, evidenceMatches, receiptHash, verifyReceiptHashKind, generateReceiptCode, type ReceiptHashKind } from "./receipts.ts";
import { formatTaka } from "./format.ts";
import { promiseCoverage } from "./promise-coverage.ts";
import { REKEEPABLE_SQL, billCoverageTx, coverageOf, keptStanding } from "./bill-coverage.ts";

// `pg` parses BIGINT (COUNT, SUM, window_start) as a string to avoid
// precision loss; every BIGINT in this schema is a small integer
// (counts, sums of whole taka, epoch milliseconds), so parse it as a
// Number at the driver, before any caller can trip over "3" + 1 = "31".
pg.types.setTypeParser(pg.types.builtins.INT8, (v: string) => parseInt(v, 10));
// DATE arrives as a raw 'YYYY-MM-DD' string — exactly the shape the
// callers already use — instead of a midnight Date that toISOString()
// could shift across a timezone.
pg.types.setTypeParser(pg.types.builtins.DATE, (v: string) => v);

export type DbClient = pg.PoolClient;
type Queryable = pg.Pool | pg.PoolClient;

let pool: pg.Pool | null = null;

/** The module-level Pool singleton. Created lazily on first use from
 *  DATABASE_URL — never at import time, so `next build` (which
 *  imports these modules without a database) stays clean. Throws a
 *  clear error when DATABASE_URL is unset: a misconfigured deploy
 *  must fail loudly, never silently fall back to SQLite.
 *
 *  DUEMATE_TEST_SCHEMA (tests only): run every query in a named
 *  schema via search_path, so each test file gets its own isolated
 *  schema in the shared test database. DUEMATE_PG_POOL_MAX caps the
 *  pool (tests set it low — node --test runs files in parallel). */
export function getPool(): pg.Pool {
  if (pool) return pool;
  const url = (process.env.DATABASE_URL ?? "").trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set — the Postgres database URL is required (see .env.example). " +
        "DueMate no longer falls back to SQLite."
    );
  }
  const testSchema = (process.env.DUEMATE_TEST_SCHEMA ?? "").trim();
  if (testSchema && !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(testSchema)) {
    throw new Error(`invalid DUEMATE_TEST_SCHEMA: ${testSchema}`);
  }
  pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DUEMATE_PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000, // burst queueing: 20 concurrent users share 10 clients; wait, don't error
    // v0.21.2 (final audit B20): jit=off. The ledger views use correlated
    // sub-queries whose cost estimates cross PostgreSQL's JIT threshold once
    // a workspace has a few thousand invoices; JIT then spent ~490 ms
    // compiling every read that runs in ~60 ms. For short OLTP queries JIT
    // is pure overhead. statement_timeout bounds any runaway query.
    options:
      "-c timezone=UTC -c jit=off -c statement_timeout=30000" +
      (testSchema ? ` -c search_path=${testSchema}` : ""),
  });
  pool.on("error", (err) => {
    console.error("[DueMate] idle pool client error:", err instanceof Error ? err.message : err);
  });
  return pool;
}

/** Close the Pool singleton. Tests call this in their `after` hooks
 *  before dropping their schema. Safe to call when no connection was
 *  opened, and safe to call twice — getPool() simply reopens on next
 *  use. */
export async function closeDb(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

// --- Row conversion (the boundary, see the header) -----------------------

// Flag columns the interfaces type as 0/1 numbers (matched, active,
// calls_allowed, enabled) — `pg` returns booleans for them.
const BOOL_TO_NUM = new Set(["matched", "active", "calls_allowed", "enabled", "is_platform_admin"]);
// Nullable timestamp/date columns whose callers still read '' for
// "absent" (expired_at, expected_delivery_date).
const NULL_TO_EMPTY = new Set(["expired_at", "expected_delivery_date"]);

/** Convert one `pg` row to the shapes the callers have always seen:
 *  TIMESTAMPTZ Date -> ISO string, BOOLEAN -> 0/1 for the flag
 *  columns, NULL -> '' for the absent-date markers, NULL
 *  original_promised_date -> key dropped (the interface types it as
 *  optional). DATE columns already arrive as strings (type parser
 *  above) and pass through untouched. */
function convertRow<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === "boolean" && BOOL_TO_NUM.has(k)) out[k] = v ? 1 : 0;
    else if (v === null && NULL_TO_EMPTY.has(k)) out[k] = "";
    else if (v === null && k === "original_promised_date") {
      // Absent: leave the key off (PromiseRow types it as optional).
    } else out[k] = v;
  }
  return out as T;
}

function convertRows<T>(rows: Record<string, unknown>[]): T[] {
  return rows.map((r) => convertRow<T>(r));
}

/** Run a query on the pool (or a supplied client inside a
 *  transaction) and return the converted rows. */
async function q<T>(sql: string, params: unknown[] = [], client: Queryable = getPool()): Promise<T[]> {
  const res = await client.query(sql, params as never[]);
  return convertRows<T>(res.rows as Record<string, unknown>[]);
}

/** First converted row, or undefined. */
async function qOne<T>(sql: string, params: unknown[] = [], client: Queryable = getPool()): Promise<T | undefined> {
  const rows = await q<T>(sql, params, client);
  return rows[0];
}

/** Run a query and return the raw result (for INSERT/UPDATE/DELETE
 *  where the caller checks rowCount or RETURNING). */
async function exec(sql: string, params: unknown[] = [], client: Queryable = getPool()): Promise<pg.QueryResult> {
  return client.query(sql, params as never[]);
}

/** True when the error is a Postgres unique violation (23505). */
function isUniqueViolation(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { code?: unknown }).code === "23505"
  );
}

/** Run `fn` inside one transaction on a checked-out client: BEGIN,
 *  fn(client), COMMIT — or ROLLBACK on any error. The client is
 *  always released. A failed statement aborts a Postgres transaction,
 *  so `fn` must not catch-and-continue after a query error: use
 *  ON CONFLICT ... DO NOTHING (and check the result) instead of
 *  catching 23505 inside a transaction. */
export async function withTx<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
  opts?: { isolation?: "repeatable read" | "serializable" }
): Promise<T> {
  const client = await getPool().connect();
  try {
    // Isolation is a fixed allowlist, never caller text.
    await client.query(
      opts?.isolation === "repeatable read"
        ? "BEGIN ISOLATION LEVEL REPEATABLE READ"
        : opts?.isolation === "serializable"
          ? "BEGIN ISOLATION LEVEL SERIALIZABLE"
          : "BEGIN"
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Already rolled back — nothing to do.
    }
    throw e;
  } finally {
    client.release();
  }
}

// --- Startup maintenance -------------------------------------------------
// What the old getDb() did on every open, now explicit: run once at
// server start (instrumentation.ts) and by the test setup, after the
// migrations. Idempotent — safe to run on every boot.

/** v0.11.18, review P1: old databases were seeded BEFORE the demo-staff
 *  gate (v0.11.17) and still hold demo-staff-d1 / demo-staff-d2 with
 *  published passwords. The gate only protects fresh seeds — re-running
 *  the seed on an old database exits at once ("Already seeded"), so
 *  nothing ever removed them. On every startup, disable those two
 *  known accounts and delete their sessions — UNLESS demo accounts are
 *  explicitly enabled for a disposable demo environment
 *  (DUEMATE_SEED_DEMO_STAFF=true). Idempotent: an account that is
 *  already disabled is left alone, and the console warns only when
 *  something actually changed. resolveSession (lib/auth.ts) already
 *  rejects sessions for inactive users, so active=false alone locks
 *  the account out; deleting the session rows means no stale session
 *  can linger either. */
export async function disableStaleDemoAccounts(): Promise<{ disabled: number }> {
  if (String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() === "true") {
    return { disabled: 0 };
  }
  const ids = await q<{ id: number }>(
    "SELECT id FROM users WHERE username IN ('demo-staff-d1', 'demo-staff-d2')"
  );
  if (ids.length === 0) return { disabled: 0 };
  const changed = await withTx(async (client) => {
    const res = await client.query(
      "UPDATE users SET active = false WHERE username IN ('demo-staff-d1', 'demo-staff-d2') AND active = true"
    );
    for (const { id } of ids) {
      await client.query("DELETE FROM sessions WHERE user_id = $1", [id]);
    }
    return res.rowCount ?? 0;
  });
  if (changed > 0) {
    console.warn(
      `[DueMate] Disabled ${changed} published-password sample account(s) (demo-staff-d1/demo-staff-d2) on upgrade — ` +
        "set DUEMATE_SEED_DEMO_STAFF=true only on a disposable sample database to keep them."
    );
  }
  return { disabled: changed };
}

/** v0.11.17, per-distributor auto-call settings: one row per
 *  distributor. The migration creates the distributor-1 row; a
 *  distributor with no row yet gets the distributor 1 values as its
 *  starting point: the old global values on an upgraded database, the
 *  defaults on a fresh one. Idempotent. */
export async function ensurePerDistributorAutoCallSettings(): Promise<void> {
  await exec(
    "INSERT INTO auto_call_settings (distributor_id, enabled, window_start, window_end, days_overdue, max_per_day) " +
      "SELECT d.id, s.enabled, s.window_start, s.window_end, s.days_overdue, s.max_per_day " +
      "FROM distributors d JOIN auto_call_settings s ON s.distributor_id = 1 " +
      "WHERE d.id <> 1 AND NOT EXISTS (SELECT 1 FROM auto_call_settings x WHERE x.distributor_id = d.id)"
  );
}

/** Test-schema preparation only (tests/pg-test-setup.mjs), on a fresh
 *  database. v0.28.0 (OPS-4): never call this at server start. The phone
 *  loop rewrites shops.phone, and the contact triggers treat any changed
 *  text as a new contact: on an upgraded database it would silently
 *  revoke real call permissions and retailer links. The server calls
 *  disableStaleDemoAccounts() alone (instrumentation.ts). */
export async function runStartupMaintenance(): Promise<void> {
  await disableStaleDemoAccounts();
  await ensurePerDistributorAutoCallSettings();
  const shops = await q<{ id: number; phone: string }>("SELECT id, phone FROM shops");
  for (const s of shops) {
    const canonical = canonicaliseBDPhone(s.phone);
    if (canonical !== s.phone) {
      await exec("UPDATE shops SET phone = $1 WHERE id = $2", [canonical, s.id]);
    }
  }
}

export interface ShopRow {
  id: number;
  name: string;
  phone: string;
  weekly_cap: number;
  business_id: number;
  delivery_rule: string;
  distributor_id: number;
}

export interface DistributorRow {
  id: number;
  name: string;
  // v0.21.0, self-serve registration: a distributor is a workspace.
  // 'trial' (self-registered, 30 days, limits + approval gate),
  // 'approved' (limits lifted, calling/bKash unlocked — every
  // pre-existing distributor is grandfathered here by the migration
  // default), 'suspended' (platform admin action; sign-in blocked).
  status: string; // trial | approved | suspended
  owner_name: string | null;
  owner_mobile: string | null;
  trial_ends_at: string | null;
  approved_at: string | null;
  suspended_at: string | null;
  onboarding_dismissed_at: string | null;
  // v0.21.1: NULL until a platform admin records how the owner's
  // control of the business and number was checked (no OTP exists).
  owner_mobile_verified_at?: string | null;
  created_at: string;
}

export async function listDistributors(): Promise<DistributorRow[]> {
  return q<DistributorRow>("SELECT * FROM distributors ORDER BY id");
}

/** The distributor a shop belongs to, by name — null when unknown. */
export async function getDistributorNameForShop(shopId: number): Promise<string | null> {
  const row = await qOne<{ name: string | null }>(
    `SELECT d.name AS name FROM shops s
     LEFT JOIN distributors d ON d.id = s.distributor_id
     WHERE s.id = $1`,
    [shopId]
  );
  return row?.name ?? null;
}

/** A shop's Two-Way Promise delivery rule, parsed with a safe fallback. */
export async function getShopRule(shopId: number): Promise<DeliveryRule> {
  const row = await qOne<{ delivery_rule: string }>(
    "SELECT delivery_rule FROM shops WHERE id = $1",
    [shopId]
  );
  return parseDeliveryRule(row?.delivery_rule);
}

/** Lock the tenant relationship, its current policy, then the invoice. Membership edits use the same order.
 *  v0.28.0 (OPS-1): every shops/businesses lock is FOR NO KEY UPDATE. It
 *  still serialises these paths against each other, but FOR UPDATE also
 *  blocked the foreign-key check of any insert naming the shop, so a
 *  credit note or cash split already holding the bill deadlocked with a
 *  retailer promise. Never use plain FOR UPDATE on these two tables. */
async function lockPolicy(client: DbClient, shopId: number) {
  const shop = await qOne<{business_id:number}>("SELECT business_id FROM shops WHERE id=$1 FOR NO KEY UPDATE",[shopId],client);
  if (!shop) return undefined;
  return qOne<{id:number;weekly_cap:number;version:number}>("SELECT * FROM businesses WHERE id=$1 FOR NO KEY UPDATE",[shop.business_id],client);
}
export async function setShopWeeklyCap(shopId: number, weeklyCap: number): Promise<void> {
  // Cap 0 is refused, not stored: a 0 cap silently blocks every
  // promise (checkPromiseLock can never pass) while reading like a
  // deliberate limit. Pausing commitments is the stop/consent path,
  // not a zero cap.
  if (!Number.isInteger(weeklyCap) || weeklyCap <= 0 || weeklyCap > 2147483647) throw Error("The weekly limit must be more than ৳0 — use whole taka within the supported range");
  await withTx(async client => {
    const prev = await lockPolicy(client,shopId);
    if (!prev) throw Error("Shop missing");
    // The cap may not drop below what is already committed this week
    // (locked promises across the business, Monday–Sunday Dhaka week):
    // a cap of 0 under a live ৳100 promise would silently break the
    // Promise Lock invariant. Reject with the committed figure.
    const committed = Number((await client.query(
      `SELECT coalesce(sum(p.amount),0)::bigint AS total FROM promises p
        JOIN invoices i ON i.id = p.invoice_id JOIN shops s ON s.id = i.shop_id
       WHERE s.business_id = $1 AND p.status = 'LOCKED'
         AND p.promised_date BETWEEN date_trunc('week', $2::date)::date
                                 AND date_trunc('week', $2::date)::date + 6`,
      [prev.id, dhakaTodayISO()])).rows[0]?.total ?? 0);
    if (weeklyCap < committed)
      throw Error(`Your weekly limit cannot be below the ${formatTaka(committed)} already committed this week. Choose ${formatTaka(committed)} or more, or wait until next week.`);
    await client.query("UPDATE businesses SET weekly_cap=$1,version=version+1 WHERE id=$2",[weeklyCap,prev.id]);
    await client.query(`INSERT INTO capacity_events(shop_id,business_id,kind,actor,reason,details)
      VALUES($1,$2,'cap','retailer','Retailer revised weekly limit',$3)`,[shopId,prev.id,JSON.stringify({prior:prev.weekly_cap,cap:weeklyCap,version:prev.version+1})]);
  });
}
export async function retailerShop(id:number) {
  return qOne<ShopRow>("SELECT s.*,b.weekly_cap FROM shops s JOIN businesses b ON b.id=s.business_id WHERE s.id=$1",[id]);
}
export async function retailerInvoices(shopId:number, number?:string) {
  return q<InvoiceRow & {confirmation:{amount:number;note:string;created_at:string;balance_version:number|null}|null;dispute_reason:string|null;resolution_note:string|null}>(`
    SELECT f.*,to_jsonb(cf) AS confirmation,
      (SELECT reason FROM disputes WHERE invoice_id=f.id AND status='OPEN' ORDER BY id DESC LIMIT 1) AS dispute_reason,
      (SELECT resolution_note FROM disputes WHERE invoice_id=f.id AND status='RESOLVED' ORDER BY id DESC LIMIT 1) AS resolution_note
    FROM invoice_financial_state f LEFT JOIN LATERAL (
      SELECT amount,note,created_at,balance_version FROM confirmations WHERE invoice_id=f.id ORDER BY id DESC LIMIT 1
    ) cf ON true WHERE shop_id=$1 AND ($2::text IS NULL OR upper(number)=upper($2)) ORDER BY due_date,id`,[shopId,number||null]);
}
export async function invoiceById(id:number,shopId?:number) {
  return qOne<InvoiceRow>("SELECT * FROM invoice_financial_state WHERE id=$1 AND ($2::int IS NULL OR shop_id=$2)",[id,shopId??null]);
}
/** Not an id Postgres can hold (1.5, 9999999999): no such row, not an error. */
const notAnId = (id: number) => !Number.isInteger(id) || id <= 0 || id > 2147483647;

export async function tenantInvoice(id:number, distributorId:number) {
  if (notAnId(id)) return undefined;
  return qOne<InvoiceRow>("SELECT i.* FROM invoice_financial_state i JOIN shops s ON s.id=i.shop_id WHERE i.id=$1 AND s.distributor_id=$2",[id,distributorId]);
}
export async function isDisposableDemo() {
  return process.env.DUEMATE_DEMO_DATASET === "true" && (await qOne<{disposable:boolean}>("SELECT disposable FROM dataset_settings"))?.disposable === true;
}

/** v0.25.1: demo scope is per-workspace, not only per-dataset. The
 *  seeded demo distributor workspaces (distributors.is_demo) may run
 *  bKash sandbox checkout on the operational live database; every
 *  registered workspace is operational and may not. A disposable
 *  demo dataset is demo scope for every workspace in it. */
export async function isDemoWorkspaceForInvoice(invoiceId: number, client?: DbClient): Promise<boolean> {
  const row = await qOne<{ is_demo: boolean }>(
    `SELECT dist.is_demo FROM invoices i
     JOIN shops s ON s.id = i.shop_id
     JOIN distributors dist ON dist.id = s.distributor_id
     WHERE i.id = $1`, [invoiceId], client);
  return row?.is_demo === true;
}
export async function isDemoScopeForInvoice(invoiceId: number, client?: DbClient): Promise<boolean> {
  if (await isDemoWorkspaceForInvoice(invoiceId, client)) return true;
  const row = await qOne<{ disposable: boolean }>("SELECT disposable FROM dataset_settings", [], client);
  return row?.disposable === true;
}

/** THE sample scope for Practice (consent gate + whether practice
 *  saves sample records): the disposable demo dataset OR a seeded
 *  sample workspace (distributors.is_demo) on the operational
 *  database — the same per-workspace scope bKash sandbox already
 *  uses (isDemoScopeForInvoice). Practice used to check only the
 *  disposable dataset, so a seed-demo shop that started practice in
 *  one scope was consent-blocked in the other with no explanation.
 *  Every practice surface (page, respond route, call gate) must use
 *  these two helpers so the verdict is deterministic. */
export async function isSampleScopeWorkspace(distributorId: number): Promise<boolean> {
  return (await isDisposableDemo()) || (await isSampleWorkspace(distributorId));
}
export async function isSampleScopeForInvoice(invoiceId: number): Promise<boolean> {
  return (await isDisposableDemo()) || (await isDemoWorkspaceForInvoice(invoiceId));
}

export async function setShopRule(shopId: number, rule: DeliveryRule): Promise<void> {
  await exec("UPDATE shops SET delivery_rule = $1 WHERE id = $2", [JSON.stringify(rule), shopId]);
}

/** v0.22.0 — the amount still owed before payments: face value minus
 *  APPROVED credit notes (returns, damage, schemes…). Face value itself
 *  never changes; every "remaining", over-payment and settlement check
 *  uses this. A credit note is not a payment and is never added to paid. */
export function netFace(inv: { amount: number; credited_total?: number | string | null }): number {
  return Number(inv.amount) - Number(inv.credited_total ?? 0);
}

export interface InvoiceRow {
  id: number;
  shop_id: number;
  number: string;
  amount: number;
  due_date: string;
  status: string;
  balance_version?: number;
  credited_total?: number | string;
  pending_adjustments?: number | string;
  allocated_total?: number;
  pending_declarations?: number;
  historical_amount?: number;
  historical_hold?: boolean;
  historical_stage?: "investigating" | "reconciliation" | null;
  written_off?: number | string;
  collectible?: number;
  /** Open human-help escalation: collection paused even if OPEN. */
  human_help?: boolean;
  accounting_remainder?: number;
  stored_status?:string;
}

export async function listShops(distributorId?: number): Promise<ShopRow[]> {
  // v0.11.16, tenant isolation (review P0): a distributor's staff see
  // only their own distributor's shops. No argument keeps the old
  // global read — used only by server internals that are not
  // tenant-scoped (the retailer page, the cross-tenant Lock sum) and
  // by tests; every staff-facing route/page must pass the session
  // user's distributor id.
  if (distributorId === undefined) {
    return q<ShopRow>("SELECT s.*,b.weekly_cap FROM shops s JOIN businesses b ON b.id=s.business_id ORDER BY s.id");
  }
  return q<ShopRow>("SELECT s.*,b.weekly_cap FROM shops s JOIN businesses b ON b.id=s.business_id WHERE s.distributor_id = $1 ORDER BY s.id", [distributorId]);
}

export async function listInvoices(distributorId?: number): Promise<InvoiceRow[]> {
  // human_help: an open escalation pauses collection on a bill whose
  // stored status may still be OPEN — ranking and "can be collected"
  // must see it, not only the contact policy.
  const human = "EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = i.id AND e.status = 'OPEN') AS human_help";
  if (distributorId === undefined) {
    return q<InvoiceRow>(`SELECT i.*, ${human} FROM invoice_financial_state i ORDER BY i.due_date`);
  }
  return q<InvoiceRow>(
    `SELECT i.*, ${human} FROM ${billStates()} i ORDER BY i.due_date, i.id`,
    [distributorId]
  );
}

/** True when this workspace is a seeded sample workspace
 *  (distributors.is_demo) — its records are sample data even on the
 *  operational live database, so measured-impact surfaces must
 *  exclude them and say so, never present them as performance. */
export async function isSampleWorkspace(distributorId: number): Promise<boolean> {
  const row = await qOne<{ is_demo: boolean }>(
    "SELECT is_demo FROM distributors WHERE id = $1", [distributorId]);
  return row?.is_demo === true;
}

export const INVOICES_DEFAULT_LIMIT = 200;
export const INVOICES_MAX_LIMIT = 1000;

// v0.21.3 (R2): one page of a distributor's invoices plus the total
// count, for the HTTP list endpoint. listInvoices above stays unbounded
// for internal logic that genuinely needs the whole set (queue,
// auto-call, cap checks); the wire response must not grow with the
// ledger. Ordering adds the id tiebreak so pages are stable when many
// invoices share a due date.
export async function listInvoicesPage(
  distributorId: number,
  limit: number,
  offset: number
): Promise<{ rows: InvoiceRow[]; total: number }> {
  // v0.28.0 (OPS-6): choose the page of ids first, then compute balances
  // for those rows only. Sorting the view itself computed every balance in
  // the workspace for each page. Same rows, same order: due_date and id
  // come straight from invoices, and the view has one row per invoice.
  const rows = await q<InvoiceRow>(
    `SELECT f.* FROM (
       SELECT i.id FROM invoices i JOIN shops s ON s.id = i.shop_id
        WHERE s.distributor_id = $1 ORDER BY i.due_date, i.id LIMIT $2 OFFSET $3) page
     CROSS JOIN LATERAL (SELECT v.* FROM invoice_financial_state v WHERE v.id = page.id) f
     ORDER BY f.due_date, f.id`,
    [distributorId, limit, offset]
  );
  const count = await qOne<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM invoices i JOIN shops s ON s.id = i.shop_id
     WHERE s.distributor_id = $1`,
    [distributorId]
  );
  return { rows, total: count?.total ?? 0 };
}

/** The most recently created invoices, newest first (v0.27.2, P3).
 *  The Balance-explanation landing list used to take the last page
 *  of the due-date ordering and reverse it, which is neither
 *  creation order nor chronological — the newest bill could sit
 *  last or be missing. Creation order is id order. */
export async function listRecentInvoices(distributorId: number, limit: number): Promise<InvoiceRow[]> {
  return q<InvoiceRow>(
    `SELECT i.* FROM invoice_financial_state i JOIN shops s ON s.id = i.shop_id
     WHERE s.distributor_id = $1 ORDER BY i.id DESC LIMIT $2`,
    [distributorId, Math.max(1, Math.min(50, limit))]
  );
}

async function createShopTx(client: Queryable, name: string, phone: string, weeklyCap: number, distributorId = 1): Promise<number> {
  if (!Number.isInteger(weeklyCap) || weeklyCap <= 0 || weeklyCap > 2147483647)
    throw Error("The weekly limit must be more than ৳0 — use whole taka within the supported range");
  // Phones are stored canonical (01XXXXXXXXX) at write time — see
  // lib/phones.ts. An empty phone stays empty: a shop imported with no
  // phone is unlinked to any retailer (it can never share a cap with
  // another shop, and the import confirm gate already flags it
  // uncertain for a human to fix).
  const res = await client.query(
    "INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, canonicaliseBDPhone(phone), weeklyCap, distributorId]
  );
  return Number(res.rows[0].id);
}

export async function createShop(name: string, phone: string, weeklyCap: number, distributorId = 1, address = ""): Promise<number> {
  if (!address) return createShopTx(getPool(), name, phone, weeklyCap, distributorId);
  return withTx(async (client) => {
    const id = await createShopTx(client, name, phone, weeklyCap, distributorId);
    await client.query("UPDATE shops SET address = $1 WHERE id = $2", [address, id]);
    return id;
  });
}

/** Exact duplicate shop in the same workspace (v0.23.8): same name
 *  (case/space-insensitive) AND same canonical phone. Two identical
 *  rows are indistinguishable in every picker, so creation is refused
 *  with a plain message. Same phone with a different name stays a
 *  warning only (shared contact is legitimate). */
export async function findDuplicateShop(distributorId: number, name: string, phone: string): Promise<{ id: number; name: string } | null> {
  const canonical = canonicaliseBDPhone(phone);
  if (!canonical) return null;
  const row = await qOne<{ id: number; name: string }>(
    "SELECT id, name FROM shops WHERE distributor_id = $1 AND phone = $2 AND lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($3), '\\s+', ' ', 'g')) LIMIT 1",
    [distributorId, canonical, name]
  );
  return row ?? null;
}

/** v0.17.0, F-08: true when another shop of this workspace already uses
 *  this phone, on the canonical form (+880/880/01 are one number). An
 *  empty phone never matches. v0.28.0 (AUTH-3): scoped to the workspace —
 *  the old cross-distributor check told any trial signup whether a number
 *  was someone else's customer. */
export async function hasShopWithPhone(phone: string, excludeShopId: number | undefined, distributorId: number): Promise<boolean> {
  const canonical = canonicaliseBDPhone(phone);
  if (!canonical) return false;
  const row = await qOne<{ id: number }>(
    "SELECT id FROM shops WHERE phone = $1 AND id <> $2 AND distributor_id = $3 LIMIT 1",
    [canonical, excludeShopId ?? -1, distributorId]
  );
  return !!row;
}

export function normaliseInvoiceNumber(number: string): string {
  return String(number ?? "").trim().toUpperCase();
}
async function createInvoiceTx(client: Queryable, shopId: number, number: string, amount: number, dueDate: string): Promise<number> {
  // v0.23.5: one canonical invoice-number form (trimmed, upper case) on
  // every creation path — manual entry used to keep the typed case while
  // import upper-cased, so INV-1 and inv-1 could coexist and lookups missed.
  const res = await client.query(
    "INSERT INTO invoices (shop_id, number, amount, due_date) VALUES ($1, $2, $3, $4) RETURNING id",
    [shopId, normaliseInvoiceNumber(number), amount, dueDate]
  );
  return Number(res.rows[0].id);
}

export async function createInvoice(
  shopId: number,
  number: string,
  amount: number,
  dueDate: string,
  /** Goods or a note, kept in the bill's history. It changes no money. */
  note?: { text: string; actor: number }
): Promise<number> {
  if (!note?.text) return createInvoiceTx(getPool(), shopId, number, amount, dueDate);
  return withTx(async (client) => {
    const id = await createInvoiceTx(client, shopId, number, amount, dueDate);
    await client.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'bill note',$3)", [id, String(note.actor), JSON.stringify({ note: note.text })]);
    return id;
  });
}

export interface ImportConfirmInput {
  phone?: string;
  shopName: string;
  number: string;
  amount: number;
  dueDate: string;
  uncertain?: boolean;
  paid?: number;
  khataDate?: string;
  khataBalance?: number;
  note?: string;
}

export interface ImportConfirmResult {
  created: number;
  skipped: string[];
  errors: { row: string; error: string }[];
  // v0.14.0, Batch 3, audit J-P1-14: one warning per shop the import
  // created with no usable phone. Import rows carry no phone, so a
  // newly created shop always has none — calls + WhatsApp are off
  // until someone adds a number. A warning, never a block.
  warnings: string[];
  // v0.22.0: per-row outcomes and the recorded batch (when batch info was given).
  outcomes?: ImportRowOutcome[];
  batchId?: number;
  // v0.23.5: invoices this import actually created, so the route can
  // emit invoice.created webhooks after the transaction commits.
  createdInvoices?: { id: number; number: string; shop_id: number; amount: number; due_date: string; status: string }[];
  duplicateOf?: { batchId: number; createdAt: string; createdBy: string; rowsCreated: number };
}

/** Atomic import confirm (v0.12.0, §16 item 18). A batch is
 *  all-or-nothing: every row is validated FIRST (including the
 *  global invoice-number check — numbers are globally unique, so a
 *  number that exists under ANOTHER distributor is a skip, never an
 *  insert that fails halfway), and only then do the inserts run, in
 *  ONE transaction. The old loop created the shop and then failed on
 *  the invoice, leaving a partial shop behind, and a crash mid-loop
 *  left earlier rows saved with no report. Here a failure inside the
 *  transaction rolls everything back and throws, so the route can
 *  answer 500 with nothing persisted. Per-row validation problems
 *  are NOT batch failures: those rows are skipped with a row-level
 *  reason and the valid rows still save — the batch is atomic for
 *  what it does save. */
/** Thrown by confirmImportAtomic when a trial workspace's import
 *  would pass its shop/invoice cap (v0.21.0). The route maps it to
 *  a 403 with this message; nothing is saved. */
export class TrialLimitError extends Error {}

export interface ImportRowOutcome {
  row: number; // 1-based position in the submitted rows (the file's data rows)
  shopName: string;
  number: string;
  amount: number | null;
  dueDate: string;
  outcome: "created" | "already_exists" | "invalid";
  reason: string;
  invoiceId?: number;
  /** Written as already paid in the khata: reported cash, waiting for the owner. */
  cashReported?: number;
}

export interface ImportBatchInfo {
  createdBy: number;
  sourceKind: "csv" | "xlsx" | "photo" | "manual";
  sourceName: string;
}

/** Canonical SHA-256 of the submitted rows: the identity of an import, so
 *  sending the same data again (a double click, a retried upload, the
 *  same daily file twice) is recognised instead of re-processed. Computed
 *  on the server from what will be imported, never trusted from the client. */
export function importContentHash(rows: ImportConfirmInput[]): string {
  const validRows = validateImportRows(rows);
  const canon = validRows.map((r) => [
    r.shopName.trim().replace(/\s+/g, " ").toLowerCase(),
    r.number.trim().toUpperCase(),
    r.amount,
    r.dueDate,
    ...(r.paid ? [r.paid] : []),
  ]);
  return createHash("sha256").update(JSON.stringify(canon)).digest("hex");
}

/** v0.22.0 — import invoices as ONE recorded batch.
 *  Every row gets an outcome: created, already_exists (never overwritten)
 *  or invalid (with the exact reason). Validation, the trial limits and the
 *  inserts run in one transaction under a per-workspace import lock, so two
 *  uploads at once cannot both pass the duplicate or limit checks. The
 *  batch row (who, when, file name, content hash, per-row outcomes, totals)
 *  is written in the same transaction and every created invoice points to
 *  it. Re-sending identical content returns the earlier batch and writes
 *  nothing. A trial-limit breach refuses the whole batch. */
export async function confirmImportAtomic(
  rows: ImportConfirmInput[],
  distributorId: number,
  // Plan caps (lib/workspace.ts importPlanLimits): null = unlimited.
  // label/remedy keep the trial wording for status-derived trials
  // and name the plan limit otherwise.
  limits?: { maxShops: number | null; maxInvoices: number | null; label?: string; remedy?: string },
  batch?: ImportBatchInfo
): Promise<ImportConfirmResult> {
  // Defence in depth for direct callers: the route validates before
  // this point, and the same structural gate runs here before the
  // content hash or any transaction is opened.
  const validRows = validateImportRows(rows);
  if (!Number.isSafeInteger(distributorId) || distributorId <= 0) {
    throw new ImportRequestValidationError("distributor is invalid");
  }
  if (batch) {
    if (!Number.isSafeInteger(batch.createdBy) || batch.createdBy <= 0) {
      throw new ImportRequestValidationError("import creator is invalid");
    }
    if (!["csv", "xlsx", "photo", "manual"].includes(batch.sourceKind)) {
      throw new ImportRequestValidationError("sourceKind is not supported");
    }
    if (
      typeof batch.sourceName !== "string" ||
      [...batch.sourceName].length > IMPORT_CONFIRM_LIMITS.maxSourceNameChars ||
      /[\u0000-\u001f\u007f]/.test(batch.sourceName)
    ) {
      throw new ImportRequestValidationError("Source file name is invalid");
    }
  }
  const contentHash = importContentHash(validRows);
  return await withTx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('duemate:import:' || $1::text))", [distributorId]);
    if (batch) {
      const prior = await qOne<{ id: number; created_at: string; created_by_name: string; rows_created: number }>(
        `SELECT b.id, b.created_at, u.username AS created_by_name, b.rows_created
         FROM import_batches b JOIN users u ON u.id = b.created_by
         WHERE b.distributor_id = $1 AND b.source_sha256 = $2`,
        [distributorId, contentHash],
        client
      );
      if (prior) {
        return {
          created: 0, skipped: [], errors: [], warnings: [],
          duplicateOf: { batchId: prior.id, createdAt: prior.created_at, createdBy: prior.created_by_name, rowsCreated: prior.rows_created },
        };
      }
    }
    const shopRows = (await client.query("SELECT id, name FROM shops WHERE distributor_id = $1", [distributorId])).rows as { id: number; name: string }[];
    const norm = (n: string) => n.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
    // v0.23.5: duplicate shop names are ambiguous — a name matching two
    // shops must not silently land on whichever row the map kept last.
    const shopIdsByName = new Map<string, number[]>();
    for (const s of shopRows) {
      const k = norm(s.name);
      shopIdsByName.set(k, [...(shopIdsByName.get(k) ?? []), Number(s.id)]);
    }
    const shopByName = new Map([...shopIdsByName].filter(([, ids]) => ids.length === 1).map(([k, ids]) => [k, ids[0]]));
    const existing = new Map(
      ((await client.query("SELECT id, upper(number) AS number FROM invoices WHERE distributor_id = $1", [distributorId])).rows as { id: number; number: string }[])
        .map((r) => [r.number, Number(r.id)])
    );
    const seenInBatch = new Map<string, number>();
    const outcomes: ImportRowOutcome[] = [];
    const valid: (ImportConfirmInput & { idx: number })[] = [];
    let amountInFile = 0;
    validRows.forEach((r, i) => {
      const shopName = r.shopName.trim().replace(/\s+/g, " ");
      const number = r.number.trim().toUpperCase();
      const amount = r.amount;
      const dueDate = r.dueDate;
      if (
        Number.isInteger(amount) &&
        amount > 0 &&
        amount <= IMPORT_CONFIRM_LIMITS.maxAmount
      ) amountInFile += amount;
      let reason = "";
      let outcome: ImportRowOutcome["outcome"] = "invalid";
      if (!shopName) reason = "shop name is required";
      else if ((shopIdsByName.get(norm(shopName))?.length ?? 0) > 1)
        reason = `shop name "${shopName}" matches ${shopIdsByName.get(norm(shopName))!.length} shops in this workspace — rename or merge the duplicate shops, then import again`;
      else if (!number) reason = "invoice number is required";
      else if (!Number.isInteger(amount) || amount <= 0 || amount > IMPORT_CONFIRM_LIMITS.maxAmount) reason = "amount must be a whole number of taka above 0";
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) reason = "due date must be a real date in yyyy-mm-dd form";
      else if (!isRealCalendarDate(dueDate)) reason = `due date "${dueDate}" is not a real calendar date`;
      else if ((r.paid ?? 0) > amount) reason = `paid ${formatTaka(r.paid!)} is more than the bill of ${formatTaka(amount)}`;
      else if (seenInBatch.has(number)) reason = `invoice ${number} appears twice in this file (first on row ${seenInBatch.get(number)}) — only the first is imported`;
      else if (existing.has(number)) { outcome = "already_exists"; reason = `invoice ${number} already exists — skipped, never overwritten${r.paid ? `. The page says ${formatTaka(r.paid)} was paid; that was not recorded` : ""}`; }
      else outcome = "created";
      // Only a row that will be (or already is) in the ledger claims its number
      // for the rest of the file; an invalid row does not block a later valid one.
      if (number && outcome !== "invalid") seenInBatch.set(number, i + 1);
      outcomes.push({
        row: i + 1,
        shopName,
        number,
        amount:
          Number.isFinite(amount) && Math.abs(amount) <= IMPORT_CONFIRM_LIMITS.maxAmount
            ? amount
            : null,
        dueDate,
        outcome,
        reason,
      });
      if (outcome === "created") valid.push({ ...r, shopName, number, amount, dueDate, idx: i });
    });
    if (limits) {
      const label = limits.label ?? "Trial limit reached";
      const remedy = limits.remedy ?? "Approval lifts the limit — nothing was saved.";
      const newShopNames = new Set(valid.map((r) => norm(r.shopName)).filter((n) => !shopByName.has(n)));
      if (limits.maxShops !== null && shopRows.length + newShopNames.size > limits.maxShops) {
        throw new TrialLimitError(
          `${label}: ${limits.maxShops} shops. This import would create ` +
            `${newShopNames.size} new shop(s) on top of your ${shopRows.length}. ` +
            remedy
        );
      }
      if (limits.maxInvoices !== null && existing.size + valid.length > limits.maxInvoices) {
        throw new TrialLimitError(
          `${label}: ${limits.maxInvoices} invoices. This import would add ` +
            `${valid.length} on top of your ${existing.size}. ` +
            remedy
        );
      }
    }
    let createdCount = 0;
    const warnings: string[] = [];
    const by = batch && valid.some((r) => r.paid || r.khataDate || r.note) ? (await qOne<{ username: string }>("SELECT username FROM users WHERE id = $1", [batch.createdBy], client))?.username ?? null : null;
    // A new shop gets the number written beside it. Two different numbers for
    // one shop is a guess nobody should make, so it is left empty and said.
    const phonesByName = new Map<string, Set<string>>();
    for (const r of validRows) {
      const phone = canonicaliseBDPhone(r.phone ?? ""), k = norm(r.shopName);
      if (isUsableBDPhone(phone)) phonesByName.set(k, (phonesByName.get(k) ?? new Set()).add(phone));
    }
    const createdIds: number[] = [];
    const createdInvoices: NonNullable<ImportConfirmResult["createdInvoices"]> = [];
    for (const r of valid) {
      let shopId = shopByName.get(norm(r.shopName));
      if (!shopId) {
        const phones = [...(phonesByName.get(norm(r.shopName)) ?? [])], phone = phones.length === 1 ? phones[0] : "";
        shopId = await createShopTx(client, r.shopName, phone, 50000, distributorId);
        shopByName.set(norm(r.shopName), shopId);
        if (!phone) warnings.push(`Shop “${r.shopName}” was created with no phone${phones.length > 1 ? " because the file has two different numbers for it" : ""} — calls + WhatsApp off.`);
      }
      const invoiceId = await createInvoiceTx(client, shopId, r.number, r.amount, r.dueDate);
      outcomes[r.idx].invoiceId = invoiceId;
      createdIds.push(invoiceId);
      // From a khata photo. "Paid" on the page is a claim, so it is reported
      // cash like any other: the bill falls only when the owner confirms it.
      // The note stays a note: not a promise, not a problem, until a person
      // records one.
      if (r.paid && by) {
        await recordPaymentTx(client, invoiceId, r.paid, "CASH", `CASH · recorded by ${by}`, false, undefined, null, `khata:${invoiceId}`);
        outcomes[r.idx].cashReported = r.paid;
      }
      if (by && (r.khataDate || r.note)) await client.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'copied from khata',$3)",
        [invoiceId, String(batch!.createdBy), JSON.stringify({ date: r.khataDate ?? null, baki: r.amount, paid: r.paid ?? null, balance: r.khataBalance ?? null, note: r.note ?? null })]);
      createdInvoices.push({ id: invoiceId, number: r.number, shop_id: shopId, amount: r.amount, due_date: r.dueDate, status: "OPEN" });
      createdCount++;
    }
    let batchId: number | undefined;
    if (batch) {
      // Written once, with every row's outcome; the table is append-only.
      batchId = Number((await client.query(
        `INSERT INTO import_batches (distributor_id, created_by, source_kind, source_name, source_sha256,
           rows_in_file, rows_created, rows_skipped, amount_in_file, amount_created, outcomes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [distributorId, batch.createdBy, batch.sourceKind, batch.sourceName, contentHash,
         validRows.length, createdCount, validRows.length - createdCount, amountInFile,
         valid.reduce((sum, r) => sum + r.amount, 0), JSON.stringify(outcomes)]
      )).rows[0].id);
      if (createdIds.length) {
        await client.query("UPDATE invoices SET import_batch_id = $1 WHERE id = ANY($2::int[])", [batchId, createdIds]);
      }
    }
    const skipped = outcomes.filter((o) => o.outcome !== "created").map((o) => o.number || o.shopName || `row ${o.row}`);
    const errors = outcomes.filter((o) => o.outcome !== "created").map((o) => ({ row: o.number || o.shopName || `row ${o.row}`, error: o.reason }));
    return { created: createdCount, skipped, errors, warnings, outcomes, batchId, createdInvoices };
  });
}

/** True when a distributor's data is exactly the demo seed (v0.12.0,
 *  §16 item 11): every shop and invoice is one of the seeded names /
 *  numbers. The "Demo data" badge is shown only then — once a real
 *  shop or invoice exists, the data is no longer (only) demo data and
 *  the badge goes away. A heuristic by necessity: the seed writes no
 *  marker column, so the seeded names/numbers ARE the marker. */
export async function isDemoSeedData(distributorId: number): Promise<boolean> {
  if (!await isDisposableDemo()) return false;
  const seedShops = new Set(["Rahela Store", "Karim Traders", "Alam Store", "New Market Store","Karim Traders (Distributor 2)"]);
  const seedInvoices = new Set(["INV-218", "INV-219", "INV-221", "INV-223", "INV-225","STAGE-250"]);
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  if (invoices.length === 0) return false;
  return (
    shops.every((s) => seedShops.has(s.name)) &&
    invoices.every((i) => seedInvoices.has(i.number))
  );
}

/** Demo entry gate (v0.12.1, post-§16 owner-approved batch, audit
 *  J-P0-02): the "Explore the demo" button on /login exists ONLY when
 *  all three hold — the demo seed flag is on, the published-password
 *  demo account demo-staff-d1 exists and is active, AND distributor
 *  1's data is exactly the demo seed. Any one failing hides the entry
 *  and makes POST /api/auth/demo refuse: a real production deploy
 *  (flag off, or real shops in the database) can never offer a
 *  password-free sign-in. Checked server-side on every call — the
 *  button's visibility in the browser is never trusted. */
export async function demoEntryAvailable(): Promise<{ available: boolean; username?: string }> {
  if (String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() !== "true") {
    return { available: false };
  }
  const user = await getUserByUsername("demo-staff-d1");
  if (!user || user.active !== 1) return { available: false };
  if (!(await isDemoSeedData(1))) return { available: false };
  return { available: true, username: "demo-staff-d1" };
}

export interface PaymentRow {
  environment?:string;
  assignment_reason?:string;
  assigned_by?:string;
  /** Split allocation (v0.22.3): taka of this receipt already linked
   *  to invoices through allocation lines (0 for ordinary payments). */
  allocated_amount?:number;
  reviewed_amount?:number|null;
  reversed?:boolean;
  id: number;
  invoice_id: number | null;
  shop_id: number | null;
  amount: number;
  source: string;
  reference: string;
  matched: number;
  attempt_id: number | null;
  idempotency_key: string | null;
  // When the money actually arrived (ISO date) — the column exists in
  // the schema and listPayments selects *, so it is present at runtime.
  paid_at: string;
  created_at: string;
}

async function recordPaymentTx(
  client: Queryable,
  invoiceId: number | null,
  amount: number,
  source: string,
  reference: string,
  matched: boolean,
  paidAt?: string,
  attemptId?: number | null,
  idempotencyKey?: string | null,
  // v0.11.13, offline cash: the shop for invoice-less payments.
  shopId?: number | null
): Promise<number> {
  const res = await client.query(
    "INSERT INTO payments (invoice_id, shop_id, amount, source, reference, matched, paid_at, attempt_id, idempotency_key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
    [
      invoiceId,
      shopId ?? null,
      amount,
      source,
      reference,
      matched,
      paidAt ?? dhakaTodayISO(),
      attemptId ?? null,
      idempotencyKey ?? null,
    ]
  );
  return Number(res.rows[0].id);
}

export async function recordPayment(
  invoiceId: number | null,
  amount: number,
  source: string,
  reference: string,
  matched: boolean,
  paidAt?: string,
  attemptId?: number | null,
  idempotencyKey?: string | null,
  // v0.11.13, offline cash: the shop for invoice-less payments.
  shopId?: number | null
): Promise<number> {
  return recordPaymentTx(getPool(), invoiceId, amount, source, reference, matched, paidAt, attemptId, idempotencyKey, shopId);
}

async function paidTotalForInvoiceTx(client: Queryable, invoiceId: number): Promise<number> {
  const row = await qOne<{ total: number }>(
    "SELECT COALESCE(SUM(amount),0) AS total FROM allocated_payments WHERE invoice_id = $1",
    [invoiceId],
    client
  );
  return row?.total ?? 0;
}

export async function paidTotalForInvoice(invoiceId: number): Promise<number> {
  return paidTotalForInvoiceTx(getPool(), invoiceId);
}

export type CashAtomicResult =
  | {
      ok: true;
      duplicate: boolean;
      paymentId: number;
      outcome: "pending" | "installment" | "settled" | "overpaid";
      paidTotal: number;
      excess: number;
      remaining: number;
    }
  | { ok: false; reason: string };

/** Atomic cash RECORD (v0.11.0, Phase 2 item 2f; pending-confirm in
 *  v0.11.7). Staff record cash they collected; the payment is inserted
 *  UNMATCHED (matched = false) — it does NOT settle the invoice and does
 *  NOT count in paidTotalForInvoice until the owner confirms it via
 *  confirmCashPaymentAtomic. Insert + invoice check happen in ONE
 *  transaction, so a concurrent submission cannot record on a stale
 *  balance, and a retried submission with the same idempotency key
 *  returns the original result instead of a second row: the same
 *  paymentId — a key reused for a DIFFERENT invoice/amount is a
 *  conflict (ok: false), never a silent match. A duplicate of a payment
 *  the owner has since confirmed reports the confirmed outcome
 *  (installment/settled/overpaid) instead of "pending"; a duplicate of
 *  a still-pending payment reports "pending".
 *
 *  Postgres note: two concurrent first-submissions with the same key
 *  race on the partial unique index — the loser gets a 23505, which
 *  aborts its transaction, so the whole attempt retries once and then
 *  takes the duplicate path (the winner's row is visible by then). */
export async function legacyCashKey(tenant:number, username:string, kind:"invoice"|"unreferenced", key:string) {
  const actor = "CASH · recorded by " + username;
  const existing = await qOne<{id:number}>(`SELECT p.id FROM payments p
    LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
    WHERE p.source='CASH' AND p.idempotency_key=$1 AND s.distributor_id=$2 AND
      (($3='invoice' AND i.id IS NOT NULL AND p.reference=$4) OR
       ($3='unreferenced' AND (i.id IS NULL OR EXISTS (SELECT FROM cash_assignments WHERE payment_id=p.id)) AND starts_with(p.reference,$4 || ' · unreferenced (')))`,
    [key,tenant,kind,actor]);
  return Boolean(existing);
}

export async function recordCashPaymentAtomic(
  invoiceId: number,
  amount: number,
  source: string,
  reference: string,
  idempotencyKey: string,
  paidAt?: string
): Promise<CashAtomicResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withTx(async (client) => {
        // The bill first, then the key: a retry that overlaps the first request
        // waits here and then finds what that request saved.
        const invoice = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId], client);
        const existing = await qOne<PaymentRow>(
          "SELECT * FROM payments WHERE idempotency_key = $1",
          [idempotencyKey],
          client
        );
        if (existing) {
          if (existing.invoice_id !== invoiceId || existing.amount !== amount) {
            return { ok: false, reason: "idempotency key already used for a different payment" } as CashAtomicResult;
          }
          // Current allocated total, not as-of the original payment:
          // a retry after later confirmed payments must report today's
          // paid total / remaining, not a stale snapshot.
          const paidRow = { total: await paidTotalForInvoiceTx(client, invoiceId) };
          // Outcome stays as-of THIS payment (installment vs settled
          // when it confirmed); paidTotal/remaining are current.
          const asOfRow = await qOne<{ total: number }>(
            "SELECT COALESCE(SUM(amount),0) AS total FROM allocated_payments WHERE invoice_id = $1 AND id <= $2",
            [invoiceId, existing.id], client
          );
          const invoice = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1", [invoiceId], client);
          const invoiceAmount = invoice ? netFace(invoice) : paidRow?.total ?? 0;
          // A still-pending record is "pending"; one the owner has since
          // confirmed reports its confirmed outcome.
          const { outcome, excess } =
            existing.matched === 1
              ? cashOutcome(asOfRow?.total ?? 0, invoiceAmount)
              : { outcome: "pending" as const, excess: 0 };
          return {
            ok: true,
            duplicate: true,
            paymentId: existing.id,
            outcome,
            paidTotal: paidRow?.total ?? 0,
            excess,
            remaining: Math.max(0, invoiceAmount - (paidRow?.total ?? 0)),
          } as CashAtomicResult;
        }
        if (!invoice) {
          return { ok: false, reason: "invoice not found" } as CashAtomicResult;
        }
        if ((await client.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0]?.historical_hold) return {ok:false,reason:"Historical review blocks collection"} as CashAtomicResult;
        if (invoice.status !== "OPEN") {
          return { ok: false, reason: `invoice is ${invoice.status.toLowerCase()}` } as CashAtomicResult;
        }
        // Overpayment is refused at RECORD time (v0.23.8, live test:
        // 9999 recorded against a 300 invoice, then unconfirmable and
        // stuck pending). Cash above what is still owed can never be
        // confirmed, so it must never enter the pending list. Money
        // above the balance belongs in unreferenced cash, where the
        // owner assigns it deliberately.
        const alreadyPaid = await paidTotalForInvoiceTx(client, invoiceId);
        const stillOwed = Math.max(0, netFace(invoice) - alreadyPaid);
        if (amount > stillOwed) {
          return { ok: false, reason: `That is more than the ${formatTaka(stillOwed)} still owed on this invoice. Record only what is owed here, or record the extra as cash received offline.` } as CashAtomicResult;
        }
        // The same cash reported by the SR and again by the office: only one
        // could ever be confirmed, so reports never add up to more than is owed.
        const waiting = Number((await client.query("SELECT pending_declarations FROM invoice_financial_state WHERE id=$1", [invoiceId])).rows[0].pending_declarations);
        if (amount + waiting > stillOwed) {
          const room = Math.max(0, stillOwed - waiting);
          return { ok: false, reason: `${formatTaka(waiting)} cash is already reported on this bill and waiting for the owner to check. ` +
            (room > 0 ? `Only ${formatTaka(room)} more can be reported.` : "Nothing more can be reported until it is checked.") } as CashAtomicResult;
        }
        // Pending by design (v0.11.7): matched = false, no settle — the
        // owner confirms it separately (confirmCashPaymentAtomic).
        const paymentId = await recordPaymentTx(client, invoiceId, amount, source, reference, false, paidAt, null, idempotencyKey);
        const paidTotal = await paidTotalForInvoiceTx(client, invoiceId);
        return {
          ok: true,
          duplicate: false,
          paymentId,
          outcome: "pending",
          paidTotal,
          excess: 0,
          remaining: Math.max(0, netFace(invoice) - paidTotal),
        } as CashAtomicResult;
      });
    } catch (e) {
      if (attempt === 0 && isUniqueViolation(e)) continue;
      throw e;
    }
  }
  throw new Error("recordCashPaymentAtomic: retry exhausted");
}

export type UnreferencedCashResult =
  | {
      ok: true;
      duplicate: boolean;
      paymentId: number;
      amount: number;
    }
  | { ok: false; reason: string };

/** Atomic record of cash received offline with no invoice to attach
 *  it to (v0.11.13). Same rules as the invoice Cash block: the
 *  payment is inserted UNMATCHED (matched = false) — it counts for
 *  nothing until the owner confirms it via confirmCashPaymentAtomic,
 *  which confirms custody. Assignment is a separate owner decision.
 *  The shop is stored on the payment row (shop_id) since there is no
 *  invoice to reach it through. Same idempotency contract as
 *  recordCashPaymentAtomic: a retried submission with the same key
 *  returns the original payment instead of a second row; a key reused
 *  for a different shop or amount is a conflict. */
export async function recordUnreferencedCashAtomic(
  shopId: number,
  amount: number,
  reference: string,
  idempotencyKey: string
): Promise<UnreferencedCashResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withTx(async (client) => {
        const existing = await qOne<PaymentRow>(
          "SELECT * FROM payments WHERE idempotency_key = $1",
          [idempotencyKey],
          client
        );
        if (existing) {
          if (existing.shop_id !== shopId || existing.amount !== amount || (existing.invoice_id !== null && !(await client.query("SELECT FROM cash_assignments WHERE payment_id=$1",[existing.id])).rowCount)) {
            return { ok: false, reason: "idempotency key already used for a different payment" } as UnreferencedCashResult;
          }
          return { ok: true, duplicate: true, paymentId: existing.id, amount: existing.amount } as UnreferencedCashResult;
        }
        const shop = await qOne<ShopRow>("SELECT * FROM shops WHERE id = $1", [shopId], client);
        if (!shop) {
          return { ok: false, reason: "shop not found" } as UnreferencedCashResult;
        }
        const paymentId = await recordPaymentTx(client, null, amount, "CASH", reference, false, undefined, null, idempotencyKey, shopId);
        return { ok: true, duplicate: false, paymentId, amount } as UnreferencedCashResult;
      });
    } catch (e) {
      if (attempt === 0 && isUniqueViolation(e)) continue;
      throw e;
    }
  }
  throw new Error("recordUnreferencedCashAtomic: retry exhausted");
}

export type ConfirmCashResult =
  | {
      ok: true;
      paymentId: number;
      outcome: "installment" | "settled" | "overpaid" | "confirmed";
      paidTotal: number;
      excess: number;
      remaining: number;
      settled: boolean;
      /** The code of the payment receipt; none while no bill is named. */
      receiptCode?: string;
    }
  | { ok: false; reason: string };

/** Owner confirmation of a staff-recorded cash payment (v0.11.7).
 *  Atomically flips ONE unmatched CASH payment to matched = true, with
 *  the invoice balance re-checked inside the transaction: the payment
 *  must exist, be a cash payment, and still be unconfirmed, and the
 *  invoice must still be OPEN — anything else is a 409 reason, never
 *  a silent apply. The invoice settles only when matched payments
 *  now cover it in full (same cashOutcome rule as the bKash path);
 *  paying more than the balance still settles it and reports the
 *  excess, never silently swallowed. Conditional on matched = false, so
 *  two concurrent confirms give one success and one 409. An
 *  unreferenced cash payment (v0.11.13, no invoice) confirms the
 *  same way but settles nothing — it just counts in the collected
 *  totals. */
export async function confirmCashPaymentAtomic(paymentId: number, tenant?:number): Promise<ConfirmCashResult> {
  return await withTx(async (client) => {
    const payment = await qOne<PaymentRow>(`SELECT p.* FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id LEFT JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
      WHERE p.id=$1 AND ($2::int IS NULL OR s.distributor_id=$2) FOR UPDATE OF p`,[paymentId,tenant??null],client);
    if (!payment) {
      return { ok: false, reason: "payment not found" } as ConfirmCashResult;
    }
    if (payment.source !== "CASH") {
      return { ok: false, reason: "payment is not a cash payment" } as ConfirmCashResult;
    }
    if((await client.query("SELECT 1 FROM allocation_reversals WHERE payment_id=$1",[paymentId])).rowCount)
      return {ok:false,reason:"Allocation reversed. Owner review required."} as ConfirmCashResult;
    if (payment.matched !== 0) {
      return { ok: false, reason: "payment is already confirmed" } as ConfirmCashResult;
    }
    // Unreferenced cash (v0.11.13): no invoice to settle against —
    // confirmation alone never reduces an invoice. The flip
    // is still conditional on matched = false, so two concurrent confirms
    // give one success and one 409.
    if (payment.invoice_id === null) {
      const flipped = await client.query(
        "UPDATE payments SET matched = true WHERE id = $1 AND matched = false",
        [paymentId]
      );
      if ((flipped.rowCount ?? 0) !== 1) {
        return { ok: false, reason: "payment is already confirmed" } as ConfirmCashResult;
      }
      return {
        ok: true,
        paymentId,
        outcome: "confirmed",
        paidTotal: payment.amount,
        excess: 0,
        remaining: 0,
        settled: false,
      } as ConfirmCashResult;
    }
    const invoice = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [payment.invoice_id], client);
    if (!invoice) {
      return { ok: false, reason: "invoice not found" } as ConfirmCashResult;
    }
    if (invoice.status !== "OPEN") {
      return { ok: false, reason: `invoice is ${invoice.status.toLowerCase()} — a confirmed payment cannot be applied to it` } as ConfirmCashResult;
    }
    if ((await client.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[invoice.id])).rows[0]?.historical_hold)
      return {ok:false,reason:"Resolve historical payments before confirming cash"} as ConfirmCashResult;
    if (payment.amount > netFace(invoice) - await paidTotalForInvoiceTx(client,invoice.id)) return {ok:false,reason:"Cash exceeds the outstanding balance. Request allocation review."} as ConfirmCashResult;
    const flipped = await client.query(
      "UPDATE payments SET matched = true WHERE id = $1 AND matched = false",
      [paymentId]
    );
    if ((flipped.rowCount ?? 0) !== 1) {
      return { ok: false, reason: "payment is already confirmed" } as ConfirmCashResult;
    }
    const receiptCode = await issueEvidence(client,"payment",invoice.id,payment.id,payment.amount,dhakaTodayISO(),"owner-confirmed cash");
    const paidTotal = await paidTotalForInvoiceTx(client, payment.invoice_id!);
    const { outcome, excess } = cashOutcome(paidTotal, netFace(invoice));
    const settled = outcome !== "installment";
    if (settled) await settleInvoiceTx(client, payment.invoice_id!); else await closeFulfilledPromisesTx(client, payment.invoice_id!);
    return {
      ok: true,
      paymentId,
      outcome,
      paidTotal,
      excess,
      remaining: Math.max(0, netFace(invoice) - paidTotal),
      settled,
      receiptCode,
    } as ConfirmCashResult;
  });
}

export interface PendingCashRow {
  id: number;
  // NULL for unreferenced cash (v0.11.13): no invoice to attach to.
  invoiceId: number | null;
  invoiceNumber: string | null;
  shopName: string;
  amount: number;
  recordedBy: string;
  createdAt: string;
  /** v0.26.0: what the bill still owes (null for unreferenced cash), so a
   *  legacy entry larger than the bill is flagged instead of offered for
   *  a confirmation that can only fail. */
  invoiceRemaining?: number | null;
  /** The retailer's own words while this bill is disputed. The cash cannot
   *  be confirmed until that case is decided, so both accounts are shown. */
  dispute?: { reason: string; amount: number | null; byRetailer: boolean } | null;
  /** The AI call that asked the shop about this entry: one in progress, else
   *  the last that got an answer, else the last. `said`: what the
   *  shop says it gave (0: nothing, null: no clear amount). It is their word
   *  and changes nothing: only the owner confirms cash. */
  check?: CashCheck | null;
}
export interface CashCheck { status: string; outcome: string | null; said: number | null; at: string; /** the open dispute on this bill is about this cash */ disputed: boolean }
const CASH_CHECK = `(SELECT json_build_object('status',a.status,'outcome',a.outcome,'said',(a.brief->>'said')::int,'at',coalesce(a.ended_at,a.scheduled_for),
                     'disputed',EXISTS (SELECT 1 FROM disputes x WHERE x.invoice_id=a.invoice_id AND x.status='OPEN' AND x.category='MISSING_PAYMENT' AND x.opened_by LIKE '%ai-call:'||a.id))
                   FROM ai_calls a WHERE a.invoice_id=p.invoice_id AND a.brief->>'kind'='cash' AND (a.brief->>'paymentId')::int=p.id
                     AND NOT (a.status='cancelled' AND a.outcome IS NULL)
                   ORDER BY a.status IN ('scheduled','calling','ringing','connected') DESC, (a.outcome IN ('payment_reported','dispute')) IS TRUE DESC, a.id DESC LIMIT 1)`;

/** Cash the staff recorded but the owner has not confirmed yet
 *  (v0.11.7): unmatched CASH payments, newest first. `recorded_by`
 *  is parsed from the payment reference ("CASH · recorded by
 *  <username>") — the recorder is the authenticated session user,
 *  never a free-text name from the client. Unreferenced cash
 *  (v0.11.13) has no invoice, so the joins are LEFT joins and the
 *  shop comes from the payment row itself. */
export async function listPendingCashPayments(distributorId?: number): Promise<PendingCashRow[]> {
  // v0.11.16, tenant isolation (review P0): scoped to one
  // distributor's shops when an id is given; the unscoped read stays
  // for server internals only. The shop join is COALESCE(invoice's
  // shop, payment's own shop) so unreferenced cash (no invoice) still
  // resolves to its shop.
  const sql =
    distributorId === undefined
      ? `SELECT p.id, p.invoice_id, i.number AS invoice_number, s.name AS shop_name,
                p.amount, p.reference, p.created_at,
                (SELECT greatest(f.accounting_remainder,0) FROM invoice_financial_state f WHERE f.id = p.invoice_id) AS invoice_remaining,
                (SELECT json_build_object('reason',d.reason,'amount',d.disputed_amount,'byRetailer',d.opened_by='retailer') FROM disputes d WHERE d.invoice_id=p.invoice_id AND d.status='OPEN' ORDER BY d.id DESC LIMIT 1) AS dispute,
                ${CASH_CHECK} AS check
         FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN shops s ON s.id = COALESCE(i.shop_id, p.shop_id)
         WHERE p.source = 'CASH' AND p.matched = false AND NOT EXISTS (SELECT 1 FROM allocation_reversals rev WHERE rev.payment_id=p.id)
         ORDER BY p.id DESC`
      : `SELECT p.id, p.invoice_id, i.number AS invoice_number, s.name AS shop_name,
                p.amount, p.reference, p.created_at,
                (SELECT greatest(f.accounting_remainder,0) FROM invoice_financial_state f WHERE f.id = p.invoice_id) AS invoice_remaining,
                (SELECT json_build_object('reason',d.reason,'amount',d.disputed_amount,'byRetailer',d.opened_by='retailer') FROM disputes d WHERE d.invoice_id=p.invoice_id AND d.status='OPEN' ORDER BY d.id DESC LIMIT 1) AS dispute,
                ${CASH_CHECK} AS check
         FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN shops s ON s.id = COALESCE(i.shop_id, p.shop_id)
         WHERE p.source = 'CASH' AND p.matched = false AND NOT EXISTS (SELECT 1 FROM allocation_reversals rev WHERE rev.payment_id=p.id) AND s.distributor_id = $1
         ORDER BY p.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  const rows = await q<{
    id: number;
    invoice_id: number | null;
    invoice_number: string | null;
    shop_name: string;
    amount: number;
    reference: string;
    created_at: string;
    invoice_remaining: number | null;
    dispute: { reason: string; amount: number | null; byRetailer: boolean } | null;
    check: CashCheck | null;
  }>(sql, args);
  return rows.map((r) => ({
    id: r.id,
    invoiceRemaining: r.invoice_remaining === null || r.invoice_remaining === undefined ? null : Number(r.invoice_remaining),
    dispute: r.dispute ?? null,
    check: r.check ?? null,
    invoiceId: r.invoice_id ?? null,
    invoiceNumber: r.invoice_number ?? null,
    shopName: r.shop_name,
    amount: r.amount,
    recordedBy: r.reference
      .replace(/^CASH · (?:recorded by |reported by (?=SR ))/, "")
      .replace(/ · unreferenced.*$/, "")
      .trim(),
    createdAt: r.created_at,
  }));
}

export interface BkashTrxNoteRow {
  id: number;
  invoiceId: number;
  invoiceNumber: string;
  shopName: string;
  trxNumber: string;
  recordedBy: string;
  createdAt: string;
}

/** A bKash transaction number staff wrote down after the retailer
 *  paid on their own phone (v0.11.7). The number is a human note
 *  only — it never settles or verifies anything; only the owner
 *  checking it against the bKash statement and marking paid does
 *  that. `recorded_by` is the authenticated session username. */
export async function recordBkashTrxNote(
  invoiceId: number,
  trxNumber: string,
  recordedBy: string
): Promise<number> {
  const res = await exec(
    "INSERT INTO bkash_trx_notes (invoice_id, trx_number, recorded_by) VALUES ($1, $2, $3) RETURNING id",
    [invoiceId, trxNumber, recordedBy]
  );
  return Number(res.rows[0].id);
}

export async function listBkashTrxNotes(distributorId?: number): Promise<BkashTrxNoteRow[]> {
  // v0.11.16, tenant isolation (review P0): scoped to one
  // distributor's shops when an id is given.
  const sql =
    distributorId === undefined
      ? `SELECT n.id, n.invoice_id, i.number AS invoice_number, s.name AS shop_name,
                n.trx_number, n.recorded_by, n.created_at
         FROM bkash_trx_notes n
         JOIN invoices i ON i.id = n.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY n.id DESC`
      : `SELECT n.id, n.invoice_id, i.number AS invoice_number, s.name AS shop_name,
                n.trx_number, n.recorded_by, n.created_at
         FROM bkash_trx_notes n
         JOIN invoices i ON i.id = n.invoice_id
         JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1
         ORDER BY n.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  const rows = await q<{
    id: number;
    invoice_id: number;
    invoice_number: string;
    shop_name: string;
    trx_number: string;
    recorded_by: string;
    created_at: string;
  }>(sql, args);
  return rows.map((r) => ({
    id: r.id,
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
    shopName: r.shop_name,
    trxNumber: r.trx_number,
    recordedBy: r.recorded_by,
    createdAt: r.created_at,
  }));
}

/** On-time payment history for one shop: matched payments on its invoices,
 *  split into paid on/before the invoice due date vs late. */
/** v0.21.2 (final audit B19): payment history for EVERY shop of a workspace
 *  in one query — the queue used to run paymentHistoryForShop once per
 *  open invoice (10,000 queries for a 10,000-invoice ledger). */
export async function paymentHistoryByShop(distributorId: number): Promise<Map<number, { paidOnTime: number; totalPaid: number }>> {
  const rows = await q<{ shop_id: number; total: number; on_time: number }>(
    `SELECT i.shop_id, COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN p.paid_at <= i.due_date THEN 1 ELSE 0 END), 0) AS on_time
     FROM allocated_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE i.distributor_id = $1 GROUP BY i.shop_id`,
    [distributorId]
  );
  return new Map(rows.map((r) => [Number(r.shop_id), { paidOnTime: Number(r.on_time), totalPaid: Number(r.total) }]));
}

/** The latest call per invoice for a workspace, one query (final audit B19). */
export async function latestCallByInvoice(distributorId: number): Promise<Map<number, CallRow>> {
  const rows = await q<CallRow>(
    `SELECT DISTINCT ON (c.invoice_id) c.* FROM calls c JOIN invoices i ON i.id = c.invoice_id
     WHERE i.distributor_id = $1 ORDER BY c.invoice_id, c.id DESC`,
    [distributorId]
  );
  return new Map(rows.map((r) => [Number(r.invoice_id), r]));
}

/** The open dispute reason per invoice for a workspace, one query (B19). */
export async function openDisputeReasons(distributorId: number): Promise<Map<number, string>> {
  const rows = await q<{ invoice_id: number; reason: string }>(
    `SELECT DISTINCT ON (d.invoice_id) d.invoice_id, d.reason FROM disputes d JOIN invoices i ON i.id = d.invoice_id
     WHERE i.distributor_id = $1 AND d.status = 'OPEN' ORDER BY d.invoice_id, d.id DESC`,
    [distributorId]
  );
  return new Map(rows.map((r) => [Number(r.invoice_id), r.reason]));
}

export async function paymentHistoryForShop(shopId: number): Promise<{ paidOnTime: number; totalPaid: number }> {
  const row = await qOne<{ total: number; on_time: number }>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN p.paid_at <= i.due_date THEN 1 ELSE 0 END), 0) AS on_time
     FROM allocated_payments p JOIN invoices i ON i.id = p.invoice_id
     WHERE i.shop_id = $1`,
    [shopId]
  );
  return { paidOnTime: row?.on_time ?? 0, totalPaid: row?.total ?? 0 };
}

/** Mint a PromiseProof receipt for a promise on a caller-supplied
 *  client inside the caller's transaction (v0.12.0, §16 item 1): the
 *  same code/hash loop closePromise uses — random DM- code,
 *  HMAC-SHA256 of the promise's own facts, retry on a UNIQUE
 *  collision — but settling and receipting commit or roll back
 *  together. Returns the existing receipt when one is already there
 *  (a promise is receipted once, never twice).
 *
 *  Postgres note: a unique violation aborts the enclosing
 *  transaction, so the collision retry uses INSERT ... ON CONFLICT
 *  (code) DO NOTHING and checks whether a row came back — no error
 *  is ever raised inside the transaction. */
async function mintReceiptForPromiseTx(
  client: pg.PoolClient,
  promiseId: number
): Promise<{ code: string; hash: string } | null> {
  const existing = await qOne<{ code: string; hash: string }>(
    "SELECT code, hash FROM receipts WHERE promise_id = $1",
    [promiseId],
    client
  );
  if (existing) return { code: existing.code, hash: existing.hash };
  const promise = await qOne<{ amount: number; promised_date: string }>(
    "SELECT amount, promised_date FROM promises WHERE id = $1",
    [promiseId],
    client
  );
  if (!promise) return null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateReceiptCode();
    const hash = receiptHash(code, promiseId, promise.amount, promise.promised_date);
    const res = await client.query(
      "INSERT INTO receipts (promise_id, code, hash) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING RETURNING id",
      [promiseId, code, hash]
    );
    if ((res.rowCount ?? 0) === 1) return { code, hash };
  }
  return null;
}

// --- v0.28.0: which verified money covers which promise: lib/bill-coverage.ts

/** v0.28.0 (F8): taka of verified money behind each promise of a bill, for
 *  screens, so a button is never offered that the server will refuse. */
export async function coveredByPromise(invoiceId: number): Promise<Map<number, number>> {
  return withTx(async (c) => {
    return coverageOf(await billCoverageTx(c, invoiceId)).covered;
  });
}

/** v0.28.0 (FIN-13): the receipt, the plan row and the status move
 *  together, and only when this call is the one that closed the promise.
 *  kept_at is the clock, not now(): now() is when the transaction started,
 *  which can be before the money of another confirmation this one waited
 *  for. A promise un-kept by a reversal or set aside (REKEEPABLE_SQL) may be
 *  kept again; past its date it is recorded as paid late. */
async function markPromiseKeptTx(client: pg.PoolClient, promiseId: number): Promise<boolean> {
  const changed = await client.query(`UPDATE promises p SET status='KEPT',kept_at=clock_timestamp(),
      expired_at=CASE WHEN status='REVIEW' AND promised_date<$2::date THEN coalesce(expired_at,clock_timestamp()) ELSE expired_at END
    WHERE id=$1 AND (status='LOCKED' OR (status='BROKEN' AND expired_at IS NOT NULL)
      OR ${REKEEPABLE_SQL})`, [promiseId, dhakaTodayISO()]);
  if (changed.rowCount !== 1) return false;
  await client.query("UPDATE instalment_plans SET status='KEPT' WHERE promise_id=$1", [promiseId]);
  await mintReceiptForPromiseTx(client, promiseId);
  return true;
}

/** Move a LOCKED promise that no longer fits to REVIEW, with the reason on
 *  record: it holds no capacity, and verified money that covers it later
 *  still keeps it. */
async function setPromiseAsideTx(client: DbClient, invoiceId: number, promiseId: number, reason: string): Promise<void> {
  await client.query("UPDATE promises SET status='REVIEW' WHERE id=$1", [promiseId]);
  await client.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,'system','promise set aside',$2)",
    [invoiceId, JSON.stringify({ promiseId, reason })]);
}

/** Close every promise verified money covers — even when the invoice still
 * has a balance. An EXPIRED promise paid later is kept too: its expired_at
 * marker stays, so the history still shows it was late. A promise a person
 * marked BROKEN (no expired_at) never becomes KEPT here. */
async function closeFulfilledPromisesTx(client: pg.PoolClient, invoiceId: number): Promise<void> {
  await expireOverduePromisesTx(client, dhakaTodayISO(), invoiceId);
  const bill = await billCoverageTx(client, invoiceId, true);
  const { whole } = coverageOf(bill);
  for (const p of bill.promises)
    if ((p.status === "LOCKED" || (p.status === "BROKEN" && p.expired) || p.unkept) && whole.has(p.id))
      await markPromiseKeptTx(client, p.id);
}

/** v0.28.0 (FIN-12): after an owner decides a reversal, a promise that WAS
 *  covered and no longer is stops counting as kept: BROKEN (expired) when
 *  its date has passed, otherwise REVIEW. The original receipt stays; the
 *  change is an event, and verifyReceipt reports it. */
export async function recheckKeptPromisesTx(client: DbClient, invoiceId: number, actor: string): Promise<void> {
  const bill = await billCoverageTx(client, invoiceId, true);
  for (const p of bill.promises) {
    if (p.status !== "KEPT") continue;
    const standing = keptStanding(bill, p);
    if (!standing.backed || standing.coveredIfRestored) continue;
    const next = p.promisedDate < dhakaTodayISO() ? "BROKEN" : "REVIEW";
    await client.query("UPDATE promises SET status=$2,kept_at=NULL,expired_at=CASE WHEN $2='BROKEN' THEN coalesce(expired_at,now()) ELSE expired_at END WHERE id=$1", [p.id, next]);
    await client.query("UPDATE instalment_plans SET status=$2 WHERE promise_id=$1", [p.id, next]);
    await client.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'promise no longer covered',$3)",
      [invoiceId, actor, JSON.stringify({ promiseId: p.id, amount: p.amount, promisedDate: p.promisedDate, status: next })]);
  }
}

/** Settle an invoice — and, v0.12.0 §16 item 1, release its promise.
 *  Settling used to leave the invoice's LOCKED promise ACTIVE, still
 *  consuming the retailer's weekly capacity after the money was in.
 *  Now the invoice status flip and the promise close (KEPT, with its
 *  PromiseProof receipt, when verified money covers it) happen together: the paid promise stops
 *  counting against the cap the moment the invoice settles, on every
 *  rail — cash confirm, bKash verify, reconciliation apply, and the
 *  simulated checkout all settle through here.
 *
 *  Transaction-aware: callers that already hold a transaction pass
 *  their client, and the work runs inside it; otherwise this opens
 *  its own transaction. Either way the status flip and the promise
 *  close commit or roll back together. */
async function settleInvoiceTx(client: pg.PoolClient, invoiceId: number): Promise<void> {
  // Promise expiry (v0.17.0, F-01): expire overdue promises
  // first, in this transaction — a promise paid after its date
  // must close as KEPT with the expiry still recorded (paid late),
  // not as a plain LOCKED promise that never expired.
  await expireOverduePromisesTx(client, dhakaTodayISO(), invoiceId);
  await client.query("UPDATE invoices SET status = 'SETTLED' WHERE id = $1", [invoiceId]);
  // v0.28.0 (FIN-9): a settled bill is not proof that a promise was paid —
  // a credit note or a write-off settles it too. Verified money decides:
  // covered promises (late ones included) are KEPT; a LOCKED one nobody
  // paid for goes to REVIEW with no receipt, so it stops holding capacity.
  await closeFulfilledPromisesTx(client, invoiceId);
  for (const p of await q<{ id: number }>("SELECT id FROM promises WHERE invoice_id=$1 AND status='LOCKED' ORDER BY id", [invoiceId], client))
    await setPromiseAsideTx(client, invoiceId, p.id, "the bill was settled without a payment that covers it");
  await closeInstalmentPlanForInvoiceTx(client, invoiceId);
}

export async function settleInvoice(invoiceId: number, client?: pg.PoolClient): Promise<void> {
  if (client) {
    await settleInvoiceTx(client, invoiceId);
    return;
  }
  await withTx(async (c) => settleInvoiceTx(c, invoiceId));
}

export interface PaymentAttemptRow {
  environment?: string;
  id: number;
  invoice_id: number;
  amount: number;
  bkash_payment_id: string | null;
  bkash_url?: string | null;
  bkash_trx_id: string | null;
  // created | executed | pending_verification | verified | failed.
  // pending_verification (v0.11.2) is the retryable state: a transient
  // verification failure (network/timeout/5xx, or a query saying the
  // transaction is still pending) parks the attempt here instead of
  // failing it — see lib/bkash-verify.ts. It is a deliberately
  // SEPARATE state from created/executed, not a reuse of either:
  // created/executed describe where the checkout IS in its lifecycle
  // (session made at bKash / retailer returned and execute ran),
  // while pending_verification describes a verification OUTCOME —
  // "bKash was asked and the answer is not known yet". Reusing
  // 'created' would conflate "never executed" with "execute/query
  // failed transiently", and reusing 'executed' would lose the fact
  // that verification was attempted and is awaiting a retry; the
  // conditional transitions below also need to tell the states apart.
  status: string;
  // UTC timestamp — the moment this attempt's reservation of its
  // amount against the invoice balance expires (30 minutes after
  // creation). NULL on rows predating the column: no reservation.
  reserved_until: string | null;
  idempotency_key: string;
  created_at: string;
}

/** Mint a bKash payment attempt. A fresh idempotency key (random UUID)
 *  is generated per create, so a retried create never reuses a paymentID.
 *  Creating the attempt RESERVES its amount (v0.11.2, review P1 1a):
 *  reserved_until is 30 minutes after creation, and
 *  reservedTotalForInvoice counts it against the invoice balance until
 *  then — or until the attempt leaves created/executed/
 *  pending_verification (verified/failed hold no reservation). */
export async function createPaymentAttempt(invoiceId: number, amount: number): Promise<PaymentAttemptRow> {
  const key = randomUUID();
  const rows = await q<PaymentAttemptRow>(
    "INSERT INTO payment_attempts (invoice_id, amount, idempotency_key, reserved_until,environment) VALUES ($1, $2, $3, now() + interval '30 minutes',$4) RETURNING *",
    [invoiceId, amount, key, process.env.BKASH_SANDBOX === "false" ? "operational" : "sandbox"]
  );
  return rows[0]!;
}

/** Amount currently RESERVED against one invoice by open bKash
 *  checkouts (v0.11.2, review P1 1a): the sum of attempt amounts in
 *  status created/executed/pending_verification whose reserved_until
 *  is still in the future. Expired reservations no longer count — the
 *  time comparison alone frees the balance, no cleanup job needed.
 *  Verified/failed attempts hold no reservation (their status change
 *  ends it). Available balance = invoice.amount − paidTotal − this. */
export async function reservedTotalForInvoice(invoiceId: number): Promise<number> {
  const row = await qOne<{ total: number }>(
    `SELECT COALESCE(SUM(amount),0) AS total FROM payment_attempts
     WHERE invoice_id = $1 AND status IN ('created', 'executed', 'pending_verification')
       AND reserved_until IS NOT NULL AND reserved_until > now()`,
    [invoiceId]
  );
  return row?.total ?? 0;
}

/** Atomically reserve + mint a bKash checkout attempt (v0.11.2, review
 *  P1 1a). The available-balance check and the INSERT run in ONE
 *  transaction, so two concurrent creates cannot both pass on a stale
 *  balance: the second sees the first's reservation. Returns
 *  { attempt } on success, or { available } when the amount exceeds
 *  invoice.amount − paidTotal − active reservations — the caller
 *  surfaces `available` in its error (no other internal numbers). The
 *  invoice must exist and be OPEN; anything else is a caller error,
 *  not a reservation failure. */
/** The still-open bKash checkout for an invoice, if any: created at
 *  bKash, not yet executed, reservation unexpired, hosted URL known.
 *  An identical retry returns this checkout instead of refusing on
 *  its own reservation (v0.25.2). */
export async function openBkashAttemptForInvoice(invoiceId: number): Promise<PaymentAttemptRow | null> {
  const row = await qOne<PaymentAttemptRow>(
    `SELECT * FROM payment_attempts
     WHERE invoice_id = $1 AND status = 'created' AND bkash_url IS NOT NULL
       AND reserved_until IS NOT NULL AND reserved_until > now()
     ORDER BY id DESC LIMIT 1`,
    [invoiceId]
  );
  return row ?? null;
}

export async function createReservedPaymentAttempt(
  invoiceId: number,
  amount: number
): Promise<{ attempt: PaymentAttemptRow } | { available: number }> {
  return await withTx(async (client) => {
    const invoice = await qOne<InvoiceRow>(
      "SELECT * FROM invoices WHERE id = $1 FOR UPDATE",
      [invoiceId],
      client
    );
    if (!invoice || invoice.status !== "OPEN") {
      throw new Error(invoice ? `invoice is ${invoice.status.toLowerCase()}` : "invoice not found");
    }
    const paidRow = await qOne<{ total: number }>(
      "SELECT COALESCE(SUM(amount),0) AS total FROM allocated_payments WHERE invoice_id = $1",
      [invoiceId],
      client
    );
    const reservedRow = await qOne<{ total: number }>(
      `SELECT COALESCE(SUM(amount),0) AS total FROM payment_attempts
       WHERE invoice_id = $1 AND status IN ('created', 'executed', 'pending_verification')
         AND reserved_until IS NOT NULL AND reserved_until > now()`,
      [invoiceId],
      client
    );
    const available = netFace(invoice) - (paidRow?.total ?? 0) - (reservedRow?.total ?? 0);
    if (amount > available) {
      return { available };
    }
    const key = randomUUID();
    const rows = await q<PaymentAttemptRow>(
      "INSERT INTO payment_attempts (invoice_id, amount, idempotency_key, reserved_until,environment) VALUES ($1, $2, $3, now() + interval '30 minutes',$4) RETURNING *",
      [invoiceId, amount, key, process.env.BKASH_SANDBOX === "false" ? "operational" : "sandbox"],
      client
    );
    return { attempt: rows[0]! };
  });
}

export async function getPaymentAttempt(id: number): Promise<PaymentAttemptRow | null> {
  const row = await qOne<PaymentAttemptRow>("SELECT * FROM payment_attempts WHERE id = $1", [id]);
  return row ?? null;
}

export async function getPaymentAttemptByBkashId(paymentID: string): Promise<PaymentAttemptRow | null> {
  const row = await qOne<PaymentAttemptRow>(
    "SELECT * FROM payment_attempts WHERE bkash_payment_id = $1 ORDER BY id DESC LIMIT 1",
    [paymentID]
  );
  return row ?? null;
}

export async function updatePaymentAttempt(
  id: number,
  fields: Partial<Pick<PaymentAttemptRow, "bkash_payment_id" | "bkash_trx_id" | "status" | "bkash_url">>
): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (fields.bkash_payment_id !== undefined) {
    sets.push(`bkash_payment_id = $${sets.length + 1}`);
    values.push(fields.bkash_payment_id);
  }
  if (fields.bkash_trx_id !== undefined) {
    sets.push(`bkash_trx_id = $${sets.length + 1}`);
    values.push(fields.bkash_trx_id);
  }
  if (fields.bkash_url !== undefined) {
    sets.push(`bkash_url = $${sets.length + 1}`);
    values.push(fields.bkash_url);
  }
  if (fields.status !== undefined) {
    sets.push(`status = $${sets.length + 1}`);
    values.push(fields.status);
  }
  if (sets.length === 0) return;
  values.push(id);
  await exec(`UPDATE payment_attempts SET ${sets.join(", ")} WHERE id = $${values.length}`, values);
}

export async function listPayments(distributorId?: number): Promise<PaymentRow[]> {
  if (distributorId === undefined) {
    return q<PaymentRow>("SELECT * FROM payments ORDER BY id DESC");
  }
  return q<PaymentRow>(
    `SELECT p.*, ca.reason AS assignment_reason, owner.username AS assigned_by,(SELECT applied FROM allocation_reviews a WHERE a.original_payment=p.id) AS reviewed_amount,EXISTS(SELECT FROM allocation_reversals r WHERE r.payment_id=p.id) AS reversed,
       (SELECT coalesce(sum(child.amount),0)::int FROM cash_assignments ca2 JOIN payments child ON child.id=ca2.allocation_payment_id
          WHERE ca2.payment_id=p.id AND child.matched) AS allocated_amount,
       CASE WHEN p.environment IN ('simulation','legacy-review') OR
       (p.environment IN ('demo','sandbox') AND NOT (SELECT disposable FROM dataset_settings)
        AND NOT EXISTS (SELECT FROM distributors dist WHERE dist.id = $1 AND dist.is_demo)) THEN false ELSE p.matched END AS matched FROM payments p
     LEFT JOIN LATERAL (SELECT reason, actor_id FROM cash_assignments
          WHERE payment_id=p.id OR allocation_payment_id=p.id ORDER BY id DESC LIMIT 1) ca ON true
     LEFT JOIN users owner ON owner.id=ca.actor_id
     LEFT JOIN invoices i ON i.id = p.invoice_id
     LEFT JOIN shops s ON s.id = COALESCE(i.shop_id, p.shop_id)
     WHERE s.distributor_id = $1 ORDER BY p.id DESC`,
    [distributorId]
  );
}

/** Conditional attempt transitions (v0.11.0, Phase 1 item 1d). A
 *  duplicate callback that arrives late must NEVER overwrite a
 *  'verified' attempt: the live smoke run caught the unconditional
 *  executed/failed updates doing exactly that (a late callback reset
 *  a verified attempt to 'executed', then to 'failed'). Both helpers
 *  move only from created/executed and report whether they moved.
 *  v0.11.2: all three transitions also accept 'pending_verification'
 *  as a starting state — a retry (callback or staff reconcile) must
 *  be able to move a retryable attempt forward to executed, failed,
 *  or verified, and a second transient failure must be able to park
 *  it again.
 *  Recovery: 'failed' is also a starting state. A failed verdict can
 *  be WRONG — the 2026-12-20 sandbox payment completed at bKash but
 *  the status query raced it (2033 "Transaction not found") and the
 *  attempt was terminally failed, stranding the money with no path
 *  back. So failed is no longer terminal: a fresh verification
 *  (duplicate callback, or the owner re-check in reconcile) may move
 *  it to executed/pending_verification, and settleBkashPaymentAtomic
 *  may verify it — but only on a fresh query that says Completed for
 *  the exact amount (lib/bkash-verify.ts is the only caller that
 *  proves that), and the provider_postings unique trxID still stops
 *  the same money being recorded twice. 'verified' is the only
 *  terminal state: nothing moves out of it. */
export async function markPaymentAttemptExecuted(id: number): Promise<boolean> {
  const res = await exec(
    "UPDATE payment_attempts SET status = 'executed' WHERE id = $1 AND status IN ('created', 'executed', 'pending_verification', 'failed')",
    [id]
  );
  return (res.rowCount ?? 0) === 1;
}

export async function markPaymentAttemptFailed(id: number, trxID?: string): Promise<boolean> {
  // A stored trxID is never overwritten by a later, different one:
  // the first transaction ID recorded for an attempt is its identity,
  // and a callback/re-check reporting another is a mismatch for owner
  // review (settleBkashPaymentAtomic refuses it), not a silent rewrite
  // that makes the callback and the stored record disagree.
  const clean = trxID?.trim() ? trxID.trim() : undefined;
  const res =
    clean !== undefined
      ? await exec(
          "UPDATE payment_attempts SET status = 'failed', bkash_trx_id = coalesce(nullif(bkash_trx_id, ''), $1) WHERE id = $2 AND status IN ('created', 'executed', 'pending_verification', 'failed')",
          [clean, id]
        )
      : await exec(
          "UPDATE payment_attempts SET status = 'failed' WHERE id = $1 AND status IN ('created', 'executed', 'pending_verification', 'failed')",
          [id]
        );
  return (res.rowCount ?? 0) === 1;
}

/** Park an attempt as retryable (v0.11.2, review P1 1b): a transient
 *  verification failure (network/timeout/5xx from bKash, or a query
 *  saying the transaction is still pending/processing) leaves the
 *  attempt in 'pending_verification' instead of failing it. Moves
 *  from created/executed/pending_verification/failed (a failed
 *  attempt being re-checked that hits a transient error parks here,
 *  visible for another re-check) — a verified attempt is never
 *  parked. Returns whether it moved. */
export async function markPaymentAttemptPendingVerification(id: number): Promise<boolean> {
  const res = await exec(
    "UPDATE payment_attempts SET status = 'pending_verification' WHERE id = $1 AND status IN ('created', 'executed', 'pending_verification', 'failed')",
    [id]
  );
  return (res.rowCount ?? 0) === 1;
}

/** Atomic bKash settlement (v0.11.0, Phase 1 item 1d; installment-aware
 *  in v0.11.1). Records the payment AND marks the attempt verified
 *  inside ONE transaction, with a conditional transition: the attempt
 *  moves only from created/executed to verified. The invoice settles
 *  ONLY when matched payments now cover it in full (same
 *  cashOutcome rule as the cash path) — a partial bKash payment is
 *  recorded, the attempt is verified, the invoice stays OPEN with the
 *  remaining balance, and a later payment can cover the rest.
 *  v0.11.2: the starting states gain 'pending_verification' (a
 *  retryable attempt settles exactly like a created/executed one),
 *  and verified money that CANNOT be applied is no longer refused
 *  with nothing recorded: when the amount exceeds the remaining
 *  balance, or the invoice is no longer OPEN — the two-checkouts-race
 *  case, where a second checkout was verified after the first covered
 *  the balance — the payment IS recorded with matched = false (so it
 *  never counts toward the balance) and a payment_reconciliations row
 *  is opened for staff to resolve (apply when room opens, or resolve
 *  with a note). The attempt is still marked verified — bKash did
 *  confirm the money — and the result carries unmatched: true plus
 *  the reconciliation id, so the caller can say so instead of
 *  dropping collected money silently.
 *  Recovery: 'failed' is a starting state too, so a completed-but-
 *  failed attempt (query raced the execute, 2033) settles on a fresh
 *  Completed proof; if its invoice was meanwhile covered another
 *  way, it lands in the unmatched/reconciliation path above instead
 *  of vanishing. */
export async function settleBkashPaymentAtomic(
  attemptId: number,
  invoiceId: number,
  amount: number,
  trxID: string
): Promise<{
  settled: boolean;
  alreadyVerified?: boolean;
  paymentId?: number;
  unmatched?: boolean;
  reconciliationId?: number;
  remaining: number;
  invoiceStatus: string;
  reason?: string;
}> {
  return await withTx(async (client) => {
    const attempt = await qOne<PaymentAttemptRow>(
      "SELECT * FROM payment_attempts WHERE id = $1 FOR UPDATE",
      [attemptId],
      client
    );
    if (!attempt) {
      return { settled: false, remaining: 0, invoiceStatus: "UNKNOWN", reason: "unknown payment attempt" };
    }
    if (attempt.status === "verified") {
      return { settled: false, alreadyVerified: true, remaining: 0, invoiceStatus: "UNKNOWN" };
    }
    // 'failed' may settle too — recovery for a wrong terminal verdict
    // (see the transition comment above). This function does not
    // itself prove the money moved: the caller (lib/bkash-verify.ts)
    // must have a fresh query saying Completed for the exact amount,
    // and the provider_postings insert below refuses a trxID that
    // was already recorded, so recovery can never double-record.
    if (attempt.status !== "created" && attempt.status !== "executed" && attempt.status !== "pending_verification" && attempt.status !== "failed") {
      return { settled: false, remaining: 0, invoiceStatus: "UNKNOWN", reason: `payment attempt is ${attempt.status}` };
    }
    const invoice = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId], client);
    if (!invoice) {
      return { settled: false, remaining: 0, invoiceStatus: "UNKNOWN", reason: "invoice not found" };
    }
    const paidRow = await qOne<{ total: number }>(
      "SELECT COALESCE(SUM(amount),0) AS total FROM allocated_payments WHERE invoice_id = $1",
      [invoiceId],
      client
    );
    const remaining = netFace(invoice) - (paidRow?.total ?? 0);
    trxID = trxID.trim();
    // Stored-vs-callback trxID mismatch: an attempt that already
    // carries a transaction ID (recorded by an earlier terminal
    // verdict) may only settle on THAT transaction. A query now
    // naming a different one is a different transaction — refuse
    // before any posting/payment row is written and leave the stored
    // ID untouched, so the callback answer and the record can never
    // silently diverge. Owner review decides which is real.
    const storedTrx = attempt.bkash_trx_id?.trim();
    if (storedTrx && storedTrx !== trxID)
      return { settled: false, remaining, invoiceStatus: invoice.status,
        reason: "bKash transaction ID does not match the one already recorded for this payment — owner review required" };
    const env = process.env.BKASH_SANDBOX === "false" ? "operational" : "sandbox";
    const demoScope = await isDemoScopeForInvoice(invoiceId, client);
    if (attempt.invoice_id !== invoiceId || attempt.amount !== amount || !Number.isSafeInteger(amount) || amount<=0 || !trxID.trim() ||
        attempt.environment !== env || (env === "sandbox" && !demoScope) || (env === "operational" && demoScope))
      return {settled:false,remaining,invoiceStatus:invoice.status,reason:"Payment evidence or environment requires review"};
    const posting=await client.query("INSERT INTO provider_postings(environment,transaction_id,attempt_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[env,trxID,attemptId]);
    if (!posting.rowCount) return {settled:false,remaining,invoiceStatus:invoice.status,reason:"Provider transaction already recorded"};
    const held=(await client.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0]?.historical_hold;
    if (held || invoice.status !== "OPEN" || amount > remaining) {
      // Verified money that cannot be applied — record it unmatched
      // and open a reconciliation item instead of dropping it. The
      // attempt is verified (bKash confirmed the money); the payment
      // row is matched = false, so paid totals and the invoice balance
      // are untouched. Staff close the item via the reconcile route.
      const reason = held ? "historical payment review — confirmed funds awaiting allocation" :
        invoice.status !== "OPEN"
          ? `invoice is ${invoice.status.toLowerCase()} — payment recorded for reconciliation`
          : "amount exceeds the invoice balance — recorded for reconciliation";
      const changed = await client.query(
        "UPDATE payment_attempts SET status = 'verified', bkash_trx_id = $1 WHERE id = $2 AND status IN ('created', 'executed', 'pending_verification', 'failed')",
        [trxID, attemptId]
      );
      if ((changed.rowCount ?? 0) !== 1) {
        return { settled: false, alreadyVerified: true, remaining, invoiceStatus: invoice.status };
      }
      const paymentId = await recordPaymentTx(client, invoiceId, amount, "BKASH", trxID, false, undefined, attemptId);
      const rec = await createPaymentReconciliationTx(client, attemptId, invoiceId, paymentId, amount, trxID, reason);
      return {
        settled: false,
        paymentId,
        unmatched: true,
        reconciliationId: rec.id,
        remaining,
        invoiceStatus: invoice.status,
        reason,
      };
    }
    // Conditional transition: only created/executed/pending_verification
    // -> verified.
    const changed = await client.query(
      "UPDATE payment_attempts SET status = 'verified', bkash_trx_id = $1 WHERE id = $2 AND status IN ('created', 'executed', 'pending_verification', 'failed')",
      [trxID, attemptId]
    );
    if ((changed.rowCount ?? 0) !== 1) {
      return { settled: false, alreadyVerified: true, remaining, invoiceStatus: invoice.status };
    }
    const paymentId = await recordPaymentTx(client, invoiceId, amount, "BKASH", trxID, true, undefined, attemptId);
    await issueEvidence(client,"payment",invoiceId,paymentId,amount,dhakaTodayISO(),"verified bKash allocation");
    // Installment-aware (v0.11.1): settle only when matched payments
    // now cover the invoice in full — the same cashOutcome rule the
    // cash path uses. A partial payment leaves the invoice OPEN.
    const paidTotal = await paidTotalForInvoiceTx(client, invoiceId);
    const { outcome } = cashOutcome(paidTotal, netFace(invoice));
    const settled = outcome !== "installment";
    if (settled) await settleInvoiceTx(client, invoiceId); else await closeFulfilledPromisesTx(client, invoiceId);
    return {
      settled,
      paymentId,
      remaining: Math.max(0, netFace(invoice) - paidTotal),
      invoiceStatus: settled ? "SETTLED" : "OPEN",
    };
  });
}

export interface PaymentReconciliationRow {
  id: number;
  attempt_id: number;
  invoice_id: number;
  payment_id: number | null;
  amount: number;
  trx_id: string | null;
  reason: string;
  status: string; // OPEN | RESOLVED
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}

/** Open a reconciliation item for verified-but-unapplied bKash money
 *  (v0.11.2, review P1 1a). Called inside settleBkashPaymentAtomic's
 *  transaction — the payment row, the attempt verification and this
 *  item commit or roll back together, so collected money can never be
 *  recorded without its trail. */
async function createPaymentReconciliationTx(
  client: Queryable,
  attemptId: number,
  invoiceId: number,
  paymentId: number,
  amount: number,
  trxID: string,
  reason: string
): Promise<PaymentReconciliationRow> {
  const rows = await q<PaymentReconciliationRow>(
    "INSERT INTO payment_reconciliations (attempt_id, invoice_id, payment_id, amount, trx_id, reason) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
    [attemptId, invoiceId, paymentId, amount, trxID, reason],
    client
  );
  return rows[0]!;
}

export async function createPaymentReconciliation(
  attemptId: number,
  invoiceId: number,
  paymentId: number,
  amount: number,
  trxID: string,
  reason: string
): Promise<PaymentReconciliationRow> {
  return createPaymentReconciliationTx(getPool(), attemptId, invoiceId, paymentId, amount, trxID, reason);
}

export async function getPaymentReconciliation(id: number): Promise<PaymentReconciliationRow | null> {
  const row = await qOne<PaymentReconciliationRow>("SELECT * FROM payment_reconciliations WHERE id = $1", [id]);
  return row ?? null;
}

/** Open payment reconciliations — v0.12.0, §16 item 7, SCOPED. This
 *  used to take no distributor and return every distributor's
 *  financial records to any caller: a staff user could see another
 *  distributor's unapplied bKash money. With a distributor id it
 *  returns only that distributor's items (through the invoice's
 *  shop); without one it keeps the old unscoped behaviour for
 *  server-side diagnostics only — staff-facing callers must pass
 *  their distributor. */
export async function listOpenPaymentReconciliations(distributorId?: number): Promise<PaymentReconciliationRow[]> {
  // One open item per verified payment (v0.25.6, D4): dedupe by
  // transaction id when there is one (the same completed payment can
  // leave rows under more than one attempt), else by attempt. The
  // count on the Money page is this list's length — they agree by
  // construction.
  if (distributorId === undefined) {
    return q<PaymentReconciliationRow>(
      `SELECT * FROM (
         SELECT DISTINCT ON (coalesce(trx_id, 'attempt:' || attempt_id::text)) *
           FROM payment_reconciliations WHERE status = 'OPEN'
          ORDER BY coalesce(trx_id, 'attempt:' || attempt_id::text), id DESC
       ) deduped ORDER BY id`
    );
  }
  return q<PaymentReconciliationRow>(
    `SELECT * FROM (
       SELECT DISTINCT ON (coalesce(pr.trx_id, 'attempt:' || pr.attempt_id::text)) pr.*
         FROM payment_reconciliations pr
       JOIN invoices i ON i.id = pr.invoice_id
       JOIN shops s ON s.id = i.shop_id
       WHERE pr.status = 'OPEN' AND s.distributor_id = $1
       ORDER BY coalesce(pr.trx_id, 'attempt:' || pr.attempt_id::text), pr.id DESC
     ) deduped ORDER BY id`,
    [distributorId]
  );
}

/** How long a bKash attempt may sit in 'pending_verification'
 *  ("waiting for bKash to confirm") before it is stale. The
 *  callback's own retry window is ~30s and auto-rechecks run for
 *  ~20 minutes; a row still waiting two hours later is not going to
 *  resolve itself (auto-recheck timers do not survive a restart),
 *  and it inflated every waiting count meanwhile. */
export const BKASH_STALE_PENDING_HOURS = 2;

/** Mark stale waiting attempts failed so the waiting rows/counts
 *  clear. Scoped to one distributor; attempts with an OPEN
 *  reconciliation item are left alone (verified money awaiting a
 *  decision is never swept). 'failed' is recoverable, not final:
 *  the owner re-check (Settlement → bKash reconciliation, recent
 *  failed attempts) settles it on a fresh Completed query proof,
 *  exactly like any other failed attempt — so no completed payment
 *  is stranded by the sweep, it just stops reading as "waiting".
 *  Returns how many rows were marked. Called lazily wherever the
 *  waiting set is listed or counted, so no cron is needed. */
export async function expireStaleBkashAttempts(distributorId: number): Promise<number> {
  const res = await exec(
    `UPDATE payment_attempts pa SET status = 'failed'
       FROM invoices i JOIN shops s ON s.id = i.shop_id
      WHERE pa.invoice_id = i.id AND s.distributor_id = $1
        AND pa.status IN ('pending_verification', 'executed')
        AND pa.created_at < now() - ($2 || ' hours')::interval
        AND NOT EXISTS (SELECT 1 FROM payment_reconciliations pr
                         WHERE pr.attempt_id = pa.id AND pr.status = 'OPEN')`,
    [distributorId, String(BKASH_STALE_PENDING_HOURS)]
  );
  return res.rowCount ?? 0;
}

export interface BkashAttemptNeedingVerificationRow extends PaymentAttemptRow {
  invoice_number: string;
  invoice_status: string;
}

/** bKash attempts the owner may need to re-check, SCOPED to one
 *  distributor (through the invoice's shop): every
 *  'pending_verification' attempt (bKash's answer was not known when
 *  last asked), plus recent 'failed' attempts that reached bKash —
 *  a failed verdict can be wrong when the status query raced the
 *  execute (2033 "Transaction not found" on a payment that then
 *  Completed), and until now those had no recovery path at all.
 *  Failed attempts are bounded to the latest 20 so ordinary
 *  cancelled/failed checkouts do not flood the panel; re-checking
 *  one settles only on a fresh Completed query (reconcile route). */
export async function listBkashAttemptsNeedingVerification(
  distributorId: number
): Promise<BkashAttemptNeedingVerificationRow[]> {
  // Stale waiting rows (>2h) are marked failed first, so the panel
  // never shows an old "awaiting confirmation" that nothing is
  // actually re-checking (expireStaleBkashAttempts).
  await expireStaleBkashAttempts(distributorId);
  // Every pending_verification attempt is listed (money bKash has not
  // answered for must never be crowded out of the panel); failed
  // attempts stay bounded to the latest 20 from the last 7 days, so
  // old cancelled/failed checkouts clear off the panel on their own.
  // Dedupe by bKash payment id (v0.25.6, D4): one checkout, one row,
  // however many attempt rows point at it. Failed attempts on an
  // already-SETTLED invoice are excluded — the bill is paid, there is
  // nothing to recover, and they flooded the panel. A
  // pending_verification attempt on a settled invoice stays: bKash
  // has not answered, and if the money did move it must surface as a
  // reconciliation item, never vanish.
  return q<BkashAttemptNeedingVerificationRow>(
    `SELECT * FROM (SELECT DISTINCT ON (bkash_payment_id) * FROM (
       SELECT pa.*, i.number AS invoice_number, i.status AS invoice_status
         FROM payment_attempts pa
         JOIN invoices i ON i.id = pa.invoice_id
         JOIN shops s ON s.id = i.shop_id
        WHERE s.distributor_id = $1
          AND pa.bkash_payment_id IS NOT NULL
          AND pa.status = 'pending_verification'
          -- An attempt with an OPEN reconciliation item is already
          -- listed as that item; never show the same attempt twice.
          AND NOT EXISTS (SELECT 1 FROM payment_reconciliations pr
                           WHERE pr.attempt_id = pa.id AND pr.status = 'OPEN')
       UNION ALL
       SELECT * FROM (
         SELECT pa.*, i.number AS invoice_number, i.status AS invoice_status
           FROM payment_attempts pa
           JOIN invoices i ON i.id = pa.invoice_id
           JOIN shops s ON s.id = i.shop_id
          WHERE s.distributor_id = $1
            AND pa.bkash_payment_id IS NOT NULL
            AND pa.status = 'failed'
            AND pa.created_at > now() - interval '7 days'
            AND i.status <> 'SETTLED'
            AND NOT EXISTS (SELECT 1 FROM payment_reconciliations pr
                             WHERE pr.attempt_id = pa.id AND pr.status = 'OPEN')
          ORDER BY pa.id DESC
          LIMIT 20
       ) recent_failed
     ) attempts ORDER BY bkash_payment_id, (status = 'pending_verification') DESC, id DESC) deduped
     ORDER BY (status = 'pending_verification') DESC, id DESC`,
    [distributorId]
  );
}

/** Resolve an OPEN reconciliation with a note and no ledger change
 *  (v0.11.2) — e.g. the money was refunded to the retailer offline,
 *  or written off. The note is required by the route and stored, so
 *  the item's history says HOW it closed. Conditional on OPEN: a
 *  second resolve reports false instead of overwriting the first. */
export async function resolvePaymentReconciliation(id: number, note: string): Promise<boolean> {
  const res = await exec(
    "UPDATE payment_reconciliations SET status = 'RESOLVED', resolution_note = $1, resolved_at = now() WHERE id = $2 AND status = 'OPEN'",
    [note, id]
  );
  return (res.rowCount ?? 0) === 1;
}

/** Apply an OPEN reconciliation to its invoice (v0.11.2) — the
 *  unmatched payment becomes a matched one. Atomic: the invoice must
 *  still be OPEN and the remaining balance must cover the amount —
 *  "room opens" when the invoice is corrected upward, or an earlier
 *  matched payment is reversed, so the check is re-done inside the
 *  transaction, never trusted from an earlier read. When the payment
 *  now covers the invoice in full the invoice settles (same cashOutcome
 *  rule as the cash/bKash paths). Returns { applied: true, ... } on
 *  success, or { applied: false, reason } when the item is not OPEN or
 *  there is still no room — the item stays OPEN for a later retry or a
 *  resolve-with-note. */
export async function applyPaymentReconciliation(
  id: number
): Promise<
  | { applied: true; paymentId: number; settled: boolean; remaining: number; invoiceStatus: string }
  | { applied: false; reason: string }
> {
  return await withTx(async (client) => {
    // v0.28.0 (FIN-6): lock the item before reading its status. A
    // "refunded offline" note could commit while Apply waited for the
    // invoice, and the refunded money then settled the bill too.
    const rec = await qOne<PaymentReconciliationRow>(
      "SELECT * FROM payment_reconciliations WHERE id = $1 FOR UPDATE",
      [id],
      client
    );
    if (!rec) {
      return { applied: false, reason: "reconciliation not found" };
    }
    if (rec.status !== "OPEN") {
      return { applied: false, reason: `reconciliation is ${rec.status.toLowerCase()}` };
    }
    const payment = rec.payment_id
      ? await qOne<PaymentRow>("SELECT * FROM payments WHERE id = $1", [rec.payment_id], client)
      : undefined;
    if (!payment || payment.matched !== 0) {
      return { applied: false, reason: "unmatched payment not found" };
    }
    const invoice = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [rec.invoice_id], client);
    if (!invoice) {
      return { applied: false, reason: "invoice not found" };
    }
    if (invoice.status !== "OPEN") {
      return { applied: false, reason: `invoice is ${invoice.status.toLowerCase()} — no room to apply` };
    }
    if ((await client.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[invoice.id])).rows[0]?.historical_hold)
      return {applied:false,reason:"Historical payment review blocks allocation"};
    if((await client.query("SELECT 1 FROM allocation_reversals WHERE payment_id=$1",[payment.id])).rowCount) return {applied:false,reason:"Allocation reversed"};
    const paidRow = await qOne<{ total: number }>(
      "SELECT COALESCE(SUM(amount),0) AS total FROM allocated_payments WHERE invoice_id = $1",
      [rec.invoice_id],
      client
    );
    const remaining = netFace(invoice) - (paidRow?.total ?? 0);
    if (rec.amount > remaining) {
      return { applied: false, reason: `amount exceeds the invoice balance of ${formatTaka(remaining)} — no room to apply yet` };
    }
    // Conditional: only an unmatched payment flips to matched.
    const flipped = await client.query(
      "UPDATE payments SET matched = true WHERE id = $1 AND matched = false",
      [payment.id]
    );
    if ((flipped.rowCount ?? 0) !== 1) {
      return { applied: false, reason: "payment was already applied" };
    }
    await issueEvidence(client,"payment",invoice.id,payment.id,rec.amount,dhakaTodayISO(),"owner-reconciled provider payment");
    const paidTotal = netFace(invoice) - remaining + rec.amount;
    const { outcome } = cashOutcome(paidTotal, netFace(invoice));
    const settled = outcome !== "installment";
    if (settled) await settleInvoiceTx(client, rec.invoice_id); else await closeFulfilledPromisesTx(client, rec.invoice_id);
    const note = `Applied to invoice ${invoice.number} — room opened after reconciliation.`;
    const closed = await client.query(
      "UPDATE payment_reconciliations SET status = 'RESOLVED', resolution_note = $1, resolved_at = now() WHERE id = $2 AND status = 'OPEN'",
      [note, id]
    );
    // v0.28.0: cannot happen under the row lock; throwing rolls the money back.
    if (closed.rowCount !== 1) throw Error("The reconciliation item changed while it was being applied");
    return {
      applied: true,
      paymentId: payment.id,
      settled,
      remaining: Math.max(0, netFace(invoice) - paidTotal),
      invoiceStatus: settled ? "SETTLED" : "OPEN",
    };
  });
}

export interface PromiseRow {
  id: number;
  invoice_id: number;
  amount: number;
  promised_date: string;
  // v0.12.0, §16 item 4: promised_date before the first delivery
  // shift ('' = never shifted).
  original_promised_date?: string;
  status: string;
  created_at: string;
  delivery_late_days: number;
  // v0.17.0, F-01: UTC datetime the promise expired ('' = never).
  expired_at: string;
  shop_id?: number;
  invoice_number?: string;
  shop_name?: string;
}

export async function listPromises(distributorId?: number): Promise<PromiseRow[]> {
  // v0.11.16, tenant isolation (review P0): scoped to one distributor's
  // shops when an id is given. The shared Promise Lock sum
  // (lockedTotalForShop) deliberately stays cross-tenant — see its
  // comment — but this LIST never is.
  const sql =
    distributorId === undefined
      ? `SELECT p.*, i.number AS invoice_number, i.shop_id AS shop_id, s.name AS shop_name
         FROM promises p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY p.id DESC`
      : `SELECT p.*, i.number AS invoice_number, i.shop_id AS shop_id, s.name AS shop_name
         FROM promises p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1
         ORDER BY p.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  return q<PromiseRow>(sql, args);
}

/** Sum only members of this recorded business in the applicable Monday-to-Sunday period. */
async function lockedTotalForShopTx(client: Queryable, shopId: number, weekDateISO?: string, todayISO?: string, excludePromise?:number): Promise<number> {
  const row = await qOne<{total:number}>(`SELECT COALESCE(SUM(p.amount),0) AS total
    FROM shops own JOIN shops s ON s.business_id=own.business_id JOIN invoices i ON i.shop_id=s.id
    JOIN promises p ON p.invoice_id=i.id WHERE own.id=$1 AND p.status='LOCKED' AND i.status='OPEN'
    AND p.promised_date >= $2::date AND ($3::date IS NULL OR
      p.promised_date BETWEEN date_trunc('week',$3::date)::date AND date_trunc('week',$3::date)::date+6)
    AND ($4::int IS NULL OR p.id<>$4)`,[shopId,todayISO??dhakaTodayISO(),weekDateISO??null,excludePromise??null],client);
  return row?.total ?? 0;
}

export async function lockedTotalForShop(shopId: number, weekDateISO?: string, todayISO?: string): Promise<number> {
  return lockedTotalForShopTx(getPool(), shopId, weekDateISO, todayISO);
}

export async function createPromise(
  invoiceId: number,
  amount: number,
  promisedDate: string
): Promise<number> {
  const res = await exec(
    "INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES ($1, $2, $3, 'LOCKED') RETURNING id",
    [invoiceId, amount, promisedDate]
  );
  return Number(res.rows[0].id);
}

// ---------------------------------------------------------------------------
// Instalment plans (v0.14.0, Batch 3, audit J-P1-02).
//
// When a retailer picks an instalment option, the FULL plan — amounts
// + dates — is stored as one row per instalment. Only the first row is
// LOCKED (it carries the locked promise's id); the later rows are
// TO_ARRANGE: a schedule, never a locked promise. A plan row is never
// counted by lockedTotalForShop and never listed by listPromises —
// only a real LOCKED promise is either.
// ---------------------------------------------------------------------------

export interface InstalmentPlanRow {
  id: number;
  invoice_id: number;
  plan_index: number;
  amount: number;
  due_date: string;
  status: string; // TO_ARRANGE | LOCKED | KEPT | BROKEN | CLOSED
  promise_id: number | null;
  invoice_number?: string;
  shop_name?: string;
  created_at: string;
}

/** All plan rows for one distributor's shops (or all when no id is
 *  given), oldest plan first, rows in plan order. */
export async function listInstalmentPlans(distributorId?: number): Promise<InstalmentPlanRow[]> {
  const sql =
    distributorId === undefined
      ? `SELECT p.*, i.number AS invoice_number, s.name AS shop_name
         FROM instalment_plans p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY p.invoice_id, p.created_at, p.plan_index`
      : `SELECT p.*, i.number AS invoice_number, s.name AS shop_name
         FROM instalment_plans p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1
         ORDER BY p.invoice_id, p.created_at, p.plan_index`;
  const args = distributorId === undefined ? [] : [distributorId];
  return q<InstalmentPlanRow>(sql, args);
}

/** The next instalment still to arrange for one invoice — the
 *  earliest-due TO_ARRANGE row — or null when the invoice has no
 *  open plan. */
export async function nextInstalmentForInvoice(invoiceId: number): Promise<InstalmentPlanRow | null> {
  const row = await qOne<InstalmentPlanRow>(
    "SELECT * FROM instalment_plans WHERE invoice_id = $1 AND status = 'TO_ARRANGE' ORDER BY due_date, plan_index LIMIT 1",
    [invoiceId]
  );
  return row ?? null;
}

/** Insert a full plan inside the caller's transaction (the lock's own
 *  transaction — plan and promise commit or roll back together).
 *  Row 1 is LOCKED and carries the locked promise's id; the rest are
 *  TO_ARRANGE. */
async function createInstalmentPlanTx(
  client: pg.PoolClient,
  invoiceId: number,
  amounts: number[],
  dates: string[],
  firstPromiseId: number
): Promise<void> {
  for (let i = 0; i < amounts.length; i++) {
    await client.query(
      "INSERT INTO instalment_plans (invoice_id, plan_index, amount, due_date, status, promise_id) VALUES ($1, $2, $3, $4, $5, $6)",
      [
        invoiceId,
        i + 1,
        amounts[i],
        dates[i],
        i === 0 ? "LOCKED" : "TO_ARRANGE",
        i === 0 ? firstPromiseId : null,
      ]
    );
  }
}

/** Close a plan when its invoice settles (inside the caller's
 *  transaction): rows whose promise was kept — by the settle itself
 *  or earlier — read KEPT; anything still to arrange, or still
 *  locked, closes with the invoice. */
async function closeInstalmentPlanForInvoiceTx(client: pg.PoolClient, invoiceId: number): Promise<void> {
  await client.query(
    `UPDATE instalment_plans SET status = 'KEPT' WHERE invoice_id = $1
     AND promise_id IS NOT NULL
     AND promise_id IN (SELECT id FROM promises WHERE invoice_id = $2 AND status = 'KEPT')`,
    [invoiceId, invoiceId]
  );
  await client.query(
    "UPDATE instalment_plans SET status = 'CLOSED' WHERE invoice_id = $1 AND status IN ('TO_ARRANGE', 'LOCKED')",
    [invoiceId]
  );
}

/** Expire overdue promises (v0.17.0, final transformation, audit
 *  F-01): a LOCKED promise whose promised date passed unpaid is
 *  expired — it counts as BROKEN for queue trust (owner decision
 *  2026-12-08, "whatever is realistic"). The transition is persisted
 *  (status BROKEN + expired_at set) so the expiry stays visible in
 *  the promise history even after the invoice later settles
 *  (settlement closes an expired promise as KEPT, paid late — the
 *  marker stays). Only OPEN invoices expire: a disputed invoice's
 *  promise is frozen by the dispute, not broken by it — resolving
 *  the dispute returns the invoice to OPEN and the next expiry run
 *  catches it if the date has still passed. The instalment plan row
 *  carrying the promise follows it to BROKEN. Runs on the caller's
 *  client inside the caller's transaction — no BEGIN/COMMIT of
 *  its own. */
async function expireOverduePromisesTx(client: pg.PoolClient, todayISO: string, invoiceId?: number): Promise<number> {
  const rows = await q<{ id: number }>(
    `SELECT p.id FROM promises p JOIN invoices i ON i.id = p.invoice_id
     WHERE p.status = 'LOCKED' AND p.promised_date < $1::date AND i.status = 'OPEN' AND ($2::int IS NULL OR i.id=$2) FOR UPDATE OF p`,
    [todayISO,invoiceId??null],
    client
  );
  for (const r of rows) {
    await client.query(
      "UPDATE promises SET status = 'BROKEN', expired_at = now() WHERE id = $1 AND status = 'LOCKED'",
      [r.id]
    );
    await client.query("UPDATE instalment_plans SET status = 'BROKEN' WHERE promise_id = $1 AND status = 'LOCKED'", [r.id]);
  }
  return rows.length;
}

/** Expire overdue promises in its own transaction (see above). Runs
 *  at server startup (instrumentation.ts) and on demand — the lock
 *  and settle paths expire inside their own transactions instead. */
export async function expireOverduePromises(todayISO?: string): Promise<number> {
  const today = todayISO ?? dhakaTodayISO();
  return await withTx(async (client) => expireOverduePromisesTx(client, today));
}

/** Atomic promise lock (v0.11.0, Phase 2 item 2a-iii). The cap check
 *  and the promise insert happen in ONE transaction, so separate
 *  processes/connections serialise — two concurrent locks for the
 *  same retailer cannot both see the same room and both get in. The
 *  check uses the ISO week of the new promise's promised_date (see
 *  lockedTotalForShop). The invoice must be OPEN and the amount must
 *  not exceed the OUTSTANDING balance (invoice amount minus matched
 *  payments — v0.11.16, review P1 item 4); anything else is refused
 *  with a reason and locks nothing. Returns the locked total BEFORE
 *  this lock, so the caller can still compute offers from it on
 *  either outcome.
 *
 *  Postgres note: SQLite's whole-database lock is replaced by two
 *  locks — an advisory lock keyed on the retailer's canonical phone
 *  (or the shop id when the shop has no phone), taken BEFORE the cap
 *  check, so two locks on DIFFERENT invoices of the SAME retailer
 *  serialise (the invoice row lock alone would not cover that), plus
 *  SELECT ... FOR UPDATE on the invoice row itself. Both are released
 *  at COMMIT/ROLLBACK.
 *
 *  v0.11.16, review P1 item 3: ONE active promise per invoice. The
 *  duplicate check runs inside the same transaction, so two concurrent
 *  locks for one invoice serialise and exactly one wins — the second
 *  gets a conflict (duplicate: true), never a second LOCKED row. A
 *  KEPT/BROKEN promise does not block: only LOCKED counts as active. */
export interface PromiseCommand {
  distributorId?: number; shopId?:number; source?: "staff" | "retailer-link" | "retailer-in-person" | "validation";
  key?:string; expectedVersion?:number;
}
export async function lockPromiseAtomic(invoiceId:number, amount:number, promisedDate:string, command:PromiseCommand = {}, tx?:DbClient) {
  const run = async (client:DbClient):Promise<
    {ok:true;promiseId:number;lockedBefore:number;reference:string} | {ok:false;error:string;lockedBefore:number;duplicate?:boolean}
  > => {
    const dateError = validatePromiseDate(promisedDate);
    if (dateError) return {ok:false,error:dateError,lockedBefore:0};
    const target = await qOne<{shop_id:number}>(`SELECT i.shop_id FROM invoices i JOIN shops s ON s.id=i.shop_id
      WHERE i.id=$1 AND ($2::integer IS NULL OR s.distributor_id=$2) AND ($3::integer IS NULL OR s.id=$3)`,
      [invoiceId,command.distributorId??null,command.shopId??null],client);
    if (!target) return {ok:false,error:"invoice not found",lockedBefore:0};
    const policy = await lockPolicy(client,target.shop_id);
    if (!policy) return {ok:false,error:"shop not found",lockedBefore:0};
    const shop = {id:target.shop_id,weekly_cap:policy.weekly_cap};
    const invoice = (await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1 FOR UPDATE",[invoiceId],client))!;
    if (command.key) {
      const prior = await qOne<{id:number;amount:number;effective_date:string;code:string}>(`SELECT p.id,e.amount,e.effective_date,e.code FROM promises p
        JOIN agreement_evidence e ON e.promise_id=p.id AND e.kind='commitment' WHERE p.invoice_id=$1 AND p.command_key=$2`,[invoiceId,command.key],client);
      if (prior) return prior.amount===amount && prior.effective_date===promisedDate
        ? {ok:true,promiseId:prior.id,reference:prior.code,lockedBefore:0} : {ok:false,error:"Command details changed",lockedBefore:0};
    }
    if((await client.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0]?.historical_hold)
      return {ok:false,error:"Historical payment under review. Collection is paused.",lockedBefore:0};
    if (command.expectedVersion !== undefined && command.expectedVersion!==invoice.balance_version)
      return {ok:false,error:"The balance changed. Review the current amount.",lockedBefore:0};
    // Promise expiry (v0.17.0, F-01): expire overdue promises first,
    // in this transaction — the cap total and the one-active-promise
    // check below must see the freed capacity, not a stale LOCKED row.
    await expireOverduePromisesTx(client, dhakaTodayISO(), invoiceId);
    const lockedBefore = await lockedTotalForShopTx(client, shop.id, promisedDate);
    // 90-day outer bound (Batch 2, v0.13.0, audit J-P0-07 E2): the
    // atomic lock enforces the API's own date rule too, so no caller
    // can lock a promise further out than 90 days. POST /api/promises
    // already validates this first — this is defence in depth, not a
    // behaviour change for that path. Past dates are NOT rejected
    // (open decision — the owner's word is needed).
    if (invoice.status !== "OPEN") {
      return {
        ok: false,
        error:
          invoice.status === "DISPUTED"
            ? "Dispute open on this invoice — no new payment promise while it is unresolved."
            : `invoice is ${invoice.status.toLowerCase()}`,
        lockedBefore,
      };
    }
    // Outstanding balance (v0.11.16, review P1 item 4): what is still
    // owed — the invoice amount minus matched payments, re-checked
    // inside the transaction, never trusted from an earlier read. A
    // promise can never exceed what is still owed.
    const paidRow = await qOne<{ total: number }>(
      "SELECT COALESCE(SUM(amount),0) AS total FROM allocated_payments WHERE invoice_id = $1",
      [invoiceId],
      client
    );
    const outstanding = netFace(invoice) - (paidRow?.total ?? 0);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > outstanding) {
      return {
        ok: false,
        error:
          amount > outstanding
            ? `promise of ${formatTaka(amount)} exceeds the outstanding balance of ${formatTaka(outstanding)}`
            : "amount must be a positive number",
        lockedBefore,
      };
    }
    // One active promise per invoice (v0.11.16, review P1 item 3):
    // a LOCKED promise already on this invoice is a conflict, checked
    // inside the transaction so a race cannot lock twice.
    const existing = await qOne<{ id: number }>(
      "SELECT id FROM promises WHERE invoice_id = $1 AND status = 'LOCKED' LIMIT 1",
      [invoiceId],
      client
    );
    if (existing) {
      return {
        ok: false,
        error: "A payment promise is already locked for this invoice — close it before locking a new one.",
        lockedBefore,
        duplicate: true,
      };
    }
    const check = checkPromiseLock(shop.weekly_cap, lockedBefore, amount);
    if (!check.allowed) {
      return { ok: false, error: check.reason, lockedBefore };
    }
    const res = await client.query(
      "INSERT INTO promises (invoice_id, amount, promised_date, status,confirmation_source,confirmed_business_id,command_key) VALUES ($1,$2,$3,'LOCKED',$4,$5,$6) RETURNING id",
      [invoiceId,amount,promisedDate,command.source??"staff",policy.id,command.key??null]
    );
    const promiseId = Number(res.rows[0].id);
    // Instalment plan (v0.14.0, Batch 3, audit J-P1-02) — in the
    // SAME transaction, so plan and promise commit or roll back
    // together. Two cases, in order:
    // (a) an open plan already exists and this lock IS one of its
    //     TO_ARRANGE rows (same amount + date): the row flips to
    //     LOCKED and carries this promise — locking a later
    //     instalment reuses this same Lock check, nothing else.
    // (b) no open plan exists and this lock is the first instalment
    //     of a computed option (same amount + date): the full plan
    //     is stored — row 1 LOCKED on this promise, the rest
    //     TO_ARRANGE with weekly dates. A plain lock (full or
    //     partial) matches no option and stores no plan.
    const openPlan = await q<InstalmentPlanRow>(
      "SELECT * FROM instalment_plans WHERE invoice_id = $1 AND status IN ('TO_ARRANGE', 'LOCKED') ORDER BY plan_index",
      [invoiceId],
      client
    );
    const matchingRow = openPlan.find(
      (r) => r.status === "TO_ARRANGE" && r.amount === amount && r.due_date === promisedDate
    );
    if (matchingRow) {
      await client.query("UPDATE instalment_plans SET status = 'LOCKED', promise_id = $1 WHERE id = $2", [
        promiseId,
        matchingRow.id,
      ]);
    } else if (openPlan.length === 0) {
      const { options } = promiseOptions(
        { amount: outstanding, dueDateISO: invoice.due_date },
        { weeklyCap: shop.weekly_cap },
        lockedBefore
      );
      const option = options.find(
        (o) => o.installments && o.amount === amount && o.date === promisedDate
      );
      if (option?.installments) {
        await createInstalmentPlanTx(
          client,
          invoiceId,
          option.installments.amounts,
          instalmentPlanDates(promisedDate, option.installments.count),
          promiseId
        );
      }
    }
    const reference=await issueEvidence(client,"commitment",invoiceId,promiseId,amount,promisedDate,command.source??"staff");
    return { ok: true, promiseId, lockedBefore, reference };
  };
  return tx ? run(tx) : withTx(run);
}

async function setPromiseDelayTx(client: Queryable, promiseId: number, days: number): Promise<void> {
  await client.query("UPDATE promises SET delivery_late_days = $1 WHERE id = $2", [days, promiseId]);
}

export async function setPromiseDelay(promiseId: number, days: number): Promise<void> {
  await setPromiseDelayTx(getPool(), promiseId, days);
}

export interface ReceiptRow {
  code: string;
  hash: string;
  // Which fingerprint the stored hash is: "hmac" for receipts issued
  // with RECEIPT_HMAC_SECRET (v0.11.0 Phase 3 item 3a), "legacy" for
  // the plain-SHA receipts issued before, null when it matches neither.
  hashKind: ReceiptHashKind | null;
  promise_id: number;
  shop_name: string;
  amount: number;
  promised_date: string;
  invoice_number: string;
}

export async function listReceipts(distributorId?: number): Promise<ReceiptRow[]> {
  const sql =
    distributorId === undefined
      ? `SELECT r.code, r.hash, r.promise_id, s.name AS shop_name, p.amount, p.promised_date, i.number AS invoice_number
         FROM receipts r
         JOIN promises p ON p.id = r.promise_id
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY r.id DESC`
      : `SELECT r.code, r.hash, r.promise_id, s.name AS shop_name, p.amount, p.promised_date, i.number AS invoice_number
         FROM receipts r
         JOIN promises p ON p.id = r.promise_id
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1
         ORDER BY r.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  const rows = await q<ReceiptRow>(sql, args);
  return rows.map((r) => ({
    ...r,
    hashKind: verifyReceiptHashKind(r.code, r.promise_id, r.amount, r.promised_date, r.hash),
  }));
}

/** Demo hero artefact (v0.12.1, post-§16 owner-approved batch, audit
 *  J-P2-01): the landing hero shows a REAL artefact — the latest
 *  receipt on the demo seed — never a made-up number. Only when the
 *  database is exactly the demo seed; on any other database (real
 *  shops) the landing shows no promise at all, so no real retailer's
 *  record ever appears on the public page. NOTE: the seed's LOCKED
 *  promise carries no receipt (receipts mint on KEPT), so the
 *  artefact is the kept promise + its receipt DM-1042 — a real
 *  promise with a real, verifiable receipt code. */
export async function getDemoHeroReceipt(): Promise<ReceiptRow | null> {
  if (!(await isDemoSeedData(1))) return null;
  return (await listReceipts(1))[0] ?? null;
}

/** Re-check a receipt: look it up, recompute the hash from the stored
 *  promise facts, and say whether it matches. Returns null when no receipt
 *  with that code exists. hashKind is "hmac" for receipts issued with
 *  RECEIPT_HMAC_SECRET, "legacy" for the plain-SHA receipts issued
 *  before v0.11.0 Phase 3, and null when the stored hash matches
 *  neither (valid is false then). */
async function issueEvidence(client:DbClient, kind:"commitment"|"payment", invoiceId:number, eventId:number, amount:number, date:string, provenance:string) {
  const dataset=(await client.query("SELECT disposable FROM dataset_settings")).rows[0];
  const environment=dataset.disposable?"demo":"operational";
  const code=generateReceiptCode();
  const hash=evidenceFingerprint([code,kind,invoiceId,eventId,amount,"BDT",date,provenance,environment]);
  await client.query(`INSERT INTO agreement_evidence(code,kind,invoice_id,promise_id,payment_id,amount,effective_date,provenance,environment,fingerprint)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[code,kind,invoiceId,kind==="commitment"?eventId:null,kind==="payment"?eventId:null,amount,date,provenance,environment,hash]);
  return code;
}

export async function verifyReceipt(code: string) {
  const event=await qOne<{kind:string;invoice_id:number;event_id:number;amount:number;effective_date:string;currency:string;provenance:string;environment:string;fingerprint:string;amended:boolean;issued_at:string;current_status:string|null;current_date:string|null}>(`
    SELECT e.*,coalesce(e.promise_id,e.payment_id) AS event_id,p.status AS current_status,p.promised_date::text AS current_date,
    (e.kind='commitment' AND (p.promised_date<>e.effective_date OR p.status IN ('REVIEW','SUPERSEDED'))) OR EXISTS(SELECT 1 FROM allocation_reversals r WHERE r.payment_id=e.payment_id) AS amended
    FROM agreement_evidence e LEFT JOIN promises p ON p.id=e.promise_id WHERE e.code=$1`,[code]);
  if (event) {
    const valid=evidenceMatches([code,event.kind,event.invoice_id,event.event_id,event.amount,event.currency,event.effective_date,event.provenance,event.environment],event.fingerprint);
    // v0.26.0: the original terms are what the receipt shows, always.
    // Anything that happened later (a dispute decision moving the
    // commitment to review, a delivery delay moving the date) is
    // reported beside them as a separate fact — never written over them.
    return {valid,code,kind:event.kind,amount:event.amount,promised_date:event.effective_date,provenance:event.provenance,
      environment:event.environment,amended:event.amended,hashKind:valid?"hmac":null,hashPrefix:event.fingerprint.slice(0,12),
      issuedAt:event.issued_at?new Date(event.issued_at).toISOString():null,
      currentStatus:event.kind==="commitment"?event.current_status:null,
      currentDate:event.kind==="commitment"&&event.current_date&&String(event.current_date).slice(0,10)!==String(event.effective_date).slice(0,10)?String(event.current_date).slice(0,10):null};
  }
  const row = await qOne<ReceiptRow & { issued_at: string; promise_status: string; invoice_id: number; paid_in_full: boolean; rekept_at: string | null }>(
    `SELECT r.code, r.hash, r.promise_id, r.issued_at, s.name AS shop_name, p.amount, p.promised_date,
            p.status AS promise_status, i.number AS invoice_number, p.invoice_id,
            CASE WHEN p.status='KEPT' AND EXISTS(SELECT FROM invoice_events e WHERE e.invoice_id=i.id
              AND e.kind='promise no longer covered' AND e.details->>'promiseId'=p.id::text) THEN p.kept_at END AS rekept_at,
            (i.status='SETTLED' AND (SELECT coalesce(sum(a.amount),0) FROM allocated_payments a WHERE a.invoice_id=i.id)>=i.amount) AS paid_in_full
     FROM receipts r
     JOIN promises p ON p.id = r.promise_id
     JOIN invoices i ON i.id = p.invoice_id
     JOIN shops s ON s.id = i.shop_id
     WHERE r.code = $1`,
    [code]
  );
  if (!row) return null;
  const hashKind = verifyReceiptHashKind(row.code, row.promise_id, row.amount, row.promised_date, row.hash);
  // v0.27.2 (P2): a kept-commitment receipt is minted when the
  // promise is kept — for a verified payment that is the day the
  // cash was verified, which can be BEFORE the promised date. The
  // old answer showed the (future) promised date as the "event
  // date" and called it "fulfillment reported — historical
  // evidence only". Show the kept/verified date (issued_at, Dhaka
  // calendar) as the event date, keep the promised date beside it,
  // and word the evidence for what it is. The fingerprint still
  // covers the original promised-date facts — unchanged.
  const issuedAt = row.issued_at ? new Date(row.issued_at).toISOString() : null;
  // v0.28.0 (RV2-4): kept again after a reversal — the day that counts is
  // the day the real money kept it, and the change is said out loud.
  const keptOn = row.rekept_at ? new Date(row.rekept_at).toISOString() : issuedAt;
  const keptDate = keptOn ? dhakaTodayISO(new Date(keptOn)) : row.promised_date;
  // v0.28.0 (FIN-9/FIN-12): the wording follows the money, not the bill's
  // status — a credit note settles a bill too, and a reversal can take the
  // money back after the receipt was issued. The receipt row never changes.
  // The receipt asks about the moment it was issued, so its promise is read
  // as kept then, whatever became of it since.
  const bill = await withTx((c) => billCoverageTx(c, row.invoice_id));
  bill.promises = bill.promises.map((p) => (p.id === row.promise_id ? { ...p, status: "KEPT" } : p));
  const standing = keptStanding(bill, bill.promises.find((p) => p.id === row.promise_id)!);
  const stillKept = row.promise_status === "KEPT";
  const lost = !stillKept || (standing.backed && !standing.covered);
  const amended = lost || Boolean(row.rekept_at);
  const provenance = !lost && row.rekept_at
    ? "commitment kept by a later payment — the first payment behind it was reversed"
    : !lost
    ? standing.backed
      ? row.paid_in_full ? "commitment kept — bill settled by verified payment" : "commitment kept"
      : "commitment marked kept by staff — no verified payment on record covers it"
    : stillKept && standing.coveredIfRestored
      ? "commitment was kept — the payment behind it is under review"
      : standing.backed
        ? "commitment was recorded as kept — the payment behind it was later reversed"
        : "commitment is no longer recorded as kept";
  const dataset = await qOne<{ disposable: boolean }>("SELECT disposable FROM dataset_settings");
  return {
    valid: hashKind !== null,
    hashKind,
    code: row.code,
    kind: "kept commitment",
    provenance,
    environment: dataset?.disposable ? "demo" : "operational",
    amended,
    promiseStatus: row.promise_status,
    amount: row.amount,
    promised_date: row.promised_date,
    eventDate: keptDate,
    issuedAt,
    hashPrefix: row.hash.slice(0, 12),
  };
}

// v0.24.0: the brief's dispute types are added; the first four stay
// valid for existing records and integrations.
export const DISPUTE_CATEGORIES = ["MISSING_PAYMENT", "RETURN", "WRONG_CHARGE", "OTHER",
  "WRONG_AMOUNT", "DAMAGED_OR_MISSING", "DELIVERY", "DUPLICATE_INVOICE", "PAYMENT_ALLOCATION"] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];
export const DISPUTE_CATEGORY_LABEL: Record<DisputeCategory, string> = {
  WRONG_AMOUNT: "Incorrect invoice amount", WRONG_CHARGE: "Wrong charge", DAMAGED_OR_MISSING: "Missing or damaged products",
  DELIVERY: "Delivery disagreement", DUPLICATE_INVOICE: "Duplicate invoice", PAYMENT_ALLOCATION: "Payment not credited correctly",
  MISSING_PAYMENT: "Payment already made", RETURN: "Return or adjustment disagreement", OTHER: "Other (explained)",
};

export interface DisputeOpenOptions {
  /** Who opened it: 'retailer', 'staff:<id>', 'integration'. */
  openedBy?: string;
  /** The part of the remaining balance under dispute; omitted = all of it. */
  disputedAmount?: number | null;
}

export async function openDispute(
  invoiceId: number,
  reason: string,
  category: DisputeCategory = "OTHER",
  client?: pg.PoolClient,
  opts: DisputeOpenOptions = {}
): Promise<number> {
  // v0.17.0, F-12: the dispute insert and the invoice status flip
  // are one financial transition — they commit or roll back
  // together. A crash between the two used to leave a dispute row
  // with no DISPUTED invoice (collection continued) or, worse, a
  // DISPUTED invoice with no dispute row to resolve. Callers that
  // already hold a transaction pass their client; otherwise this
  // opens its own.
  const run = async (c: pg.PoolClient): Promise<number> => {
    // Empty-dispute guard at the one choke point every caller shares
    // (staff route, retailer route, follow-up): no reason or an
    // unknown category never opens a dispute, whatever the route
    // already checked.
    reason = String(reason ?? "").trim();
    if (!reason) throw Error("a dispute needs a reason — say what is wrong with this bill");
    if (!(DISPUTE_CATEGORIES as readonly string[]).includes(category))
      throw Error(`category must be one of ${DISPUTE_CATEGORIES.join(", ")}`);
    const current=await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1 FOR UPDATE",[invoiceId],c);
    const prior=await qOne<{id:number}>("SELECT id FROM disputes WHERE invoice_id=$1 AND status='OPEN' LIMIT 1",[invoiceId],c);
    if(prior && current?.status==="DISPUTED") return prior.id;
    // v0.23.5: re-check OPEN under the row lock. A route pre-check races
    // with reversal/hold transitions; opening a dispute over an
    // ALLOCATION_REVIEW/held/settled invoice used to overwrite that hold
    // and strand the pending reversal review behind the dispute.
    if (!current || current.status!=="OPEN") throw Error(`invoice is ${(current?.status ?? "unavailable").toLowerCase()} — a dispute can only open on an open invoice`);
    // v0.24.0: a later dispute on the same invoice REOPENS the matter —
    // linked to the previous one, whose decision stays untouched.
    const previous=await qOne<{id:number}>("SELECT id FROM disputes WHERE invoice_id=$1 AND status='RESOLVED' ORDER BY id DESC LIMIT 1",[invoiceId],c);
    const remaining=netFace(current)-await paidTotalForInvoiceTx(c,invoiceId);
    // A paid bill can still be disputed (wrong goods); only an
    // amount above what could be at stake is refused.
    const ceiling=remaining>0?remaining:netFace(current);
    const amount=opts.disputedAmount ?? null;
    if(amount!==null && (!Number.isSafeInteger(amount) || amount<=0 || amount>ceiling))
      throw Error(`the disputed amount must be a whole taka amount up to ${formatTaka(ceiling)}`);
    // FROZEN disputed amount: the figure at opening is stored
    // explicitly, full disputes included. Storing NULL for "all of
    // it" made the disputed amount float with whatever the remaining
    // balance later became (payments/credits after opening silently
    // grew or shrank the dispute). Displays still cap the CURRENT
    // exposure at the remaining balance; the record itself never
    // moves. Legacy NULL rows keep the old whole-remainder reading.
    const frozen = amount ?? ceiling;
    const res = await c.query(
      "INSERT INTO disputes (invoice_id, reason, category, disputed_amount, opened_by, reopens_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, reference",
      [invoiceId, reason, category, frozen, opts.openedBy ?? "staff", previous?.id ?? null]
    );
    await c.query("UPDATE invoices SET status = 'DISPUTED' WHERE id = $1", [invoiceId]);
    await c.query("INSERT INTO dispute_events(dispute_id, actor, event, detail) VALUES ($1,$2,$3,$4)",
      [res.rows[0].id, opts.openedBy ?? "staff", previous ? "reopened" : "opened",
       `${category} · ${formatTaka(frozen)} of ${formatTaka(remaining)}${previous ? ` · reopens dispute #${previous.id}` : ""}: ${reason.slice(0,200)}`]);
    return Number(res.rows[0].id);
  };
  if (client) return run(client);
  return await withTx(run);
}

/** Retailer balance confirmation: the retailer agrees an amount for an
 *  invoice. This is an agreement, not a payment. */
export async function confirmBalance(invoiceId: number, amount: number, note: string): Promise<number> {
  const res = await exec(
    "INSERT INTO confirmations (invoice_id, amount, note) VALUES ($1, $2, $3) RETURNING id",
    [invoiceId, amount, note]
  );
  return Number(res.rows[0].id);
}

export async function listConfirmationsForInvoice(invoiceId: number): Promise<{ amount: number; note: string; created_at: string; balance_version:number|null }[]> {
  return q<{ amount: number; note: string; created_at: string; balance_version:number|null }>(
    "SELECT amount, note, created_at, balance_version FROM confirmations WHERE invoice_id = $1 ORDER BY id DESC",
    [invoiceId]
  );
}

export interface DeliveryRow {
  id: number;
  promise_id: number;
  delivery_date: string;
  // The date the delivery was AGREED for (v0.11.0, Phase 2 item 2e):
  // lateness is actual delivery_date minus this date, floored at 0.
  // Empty on deliveries recorded before this field existed.
  expected_delivery_date: string;
  products: string;
  price: number;
  evidence: string;
  // Evidence type + photo reference (v0.15.0, Batch 4, audit
  // J-P1-11): 'note' (structured note in `evidence`) or 'photo'
  // (structured note + a PNG under data/evidence/<id>.png, referenced
  // here). Pre-existing rows keep 'note' with an empty path.
  evidence_type: string;
  evidence_photo_path: string;
  created_at: string;
}

/** Record a delivery against a promise, with evidence (a note or a photo
 *  reference supplied by the distributor). `expectedDeliveryDate` is the
 *  date the delivery was agreed for — the delay endpoint derives
 *  lateness from it, never from a caller-supplied number of days.
 *  `evidenceType` is 'note' unless the caller says 'photo' (the photo
 *  itself is attached afterwards by attachDeliveryPhoto). */
export async function recordDelivery(
  promiseId: number,
  deliveryDate: string,
  products: string,
  price: number,
  evidence: string,
  expectedDeliveryDate?: string,
  evidenceType?: string
): Promise<number> {
  const type = evidenceType === "photo" ? "photo" : "note";
  const res = await exec(
    "INSERT INTO deliveries (promise_id, delivery_date, products, price, evidence, expected_delivery_date, evidence_type) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    [promiseId, deliveryDate, products, price, evidence, expectedDeliveryDate ?? null, type]
  );
  return Number(res.rows[0].id);
}

/** Attach a photo to a recorded delivery (v0.15.0, Batch 4, audit
 *  J-P1-11): marks the row as photo evidence and stores the reference
 *  to the PNG file. The file itself is written by the caller (see
 *  lib/delivery-evidence.ts saveEvidencePhoto) — this only records
 *  where it lives. */
export async function attachDeliveryPhoto(deliveryId: number, photoPath: string): Promise<void> {
  await exec("UPDATE deliveries SET evidence_type = 'photo', evidence_photo_path = $1 WHERE id = $2", [
    photoPath,
    deliveryId,
  ]);
}

export async function getDeliveryById(id: number): Promise<DeliveryRow | null> {
  const row = await qOne<DeliveryRow>("SELECT * FROM deliveries WHERE id = $1", [id]);
  return row ?? null;
}

export async function getDeliveryForPromise(promiseId: number): Promise<DeliveryRow | null> {
  const row = await qOne<DeliveryRow>(
    "SELECT * FROM deliveries WHERE promise_id = $1 ORDER BY id DESC LIMIT 1",
    [promiseId]
  );
  return row ?? null;
}

export interface DeliveryShiftResult {
  collectionHold?:boolean;
  daysLate: number;
  shiftDays: number;
  effectiveDate: string;
  originalDate: string;
  // v0.23.5: the invoice due date shifts by shiftDays from its OWN due
  // date (originalDueDate -> effectiveDueDate), separately from the
  // promise date above. Older stored decisions lack these fields.
  originalDueDate?: string;
  effectiveDueDate?: string;
  rule: DeliveryRule;
  // v0.28.0 (F9): where the promise stands after the shift.
  promiseStatus?: string;
}

/** v0.28.0 (F9): a promise that merely passed its date (the sweep) can
 *  still take a late delivery — the distributor's lateness must not
 *  depend on when the server last restarted. Broken by a person, or
 *  followed by a newer active promise, it cannot. */
async function deliveryRefusalTx(c: DbClient, promise: PromiseRow): Promise<string | null> {
  if (promise.status === "LOCKED") return null;
  const expired = promise.status === "BROKEN" && !!promise.expired_at;
  if (promise.status !== "REVIEW" && !expired) return "promise is already " + promise.status.toLowerCase();
  // Only one promise may be active. This also covers a promise in REVIEW:
  // after a dispute decision the bill is open and may carry a new one.
  const newer = await c.query("SELECT 1 FROM promises WHERE invoice_id=$1 AND id<>$2 AND (status='LOCKED' OR ($3 AND id>$2 AND status='REVIEW')) LIMIT 1", [promise.invoice_id, promise.id, expired]);
  return newer.rowCount ? "A newer promise is active on this bill. Record the delivery on the newer promise." : null;
}

/** Clearing the expiry marker keeps it on record as an event. */
async function reopenExpiredPromiseTx(c: DbClient, promise: PromiseRow, deliveryId: number, status: string): Promise<void> {
  const expired = await c.query("SELECT expired_at,promised_date::text AS date FROM promises WHERE id=$1", [promise.id]);
  await c.query("UPDATE promises SET expired_at=NULL WHERE id=$1", [promise.id]);
  await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,coalesce(nullif(current_setting('duemate.actor',true),''),'system'),'promise restored after late delivery',$2)",
    [promise.invoice_id, JSON.stringify({ promiseId: promise.id, deliveryId, expiredAt: expired.rows[0].expired_at, priorDate: expired.rows[0].date, status })]);
}

/** A delivery correction names its predecessor. Retried commands return their original decision. */
export async function confirmDeliveryCommand(tenant:number,actor:string,input:{
  promiseId:number; deliveryDate:string; expected:string; products:string; price:number; evidence:string; partial:boolean; prior?:number; key:string;
}) {
  return withTx(async client=>{
    const target=await qOne<{shop_id:number;invoice_id:number}>(`SELECT i.shop_id,i.id AS invoice_id FROM promises p JOIN invoices i ON i.id=p.invoice_id
      JOIN shops s ON s.id=i.shop_id WHERE p.id=$1 AND s.distributor_id=$2`,[input.promiseId,tenant],client);
    if(!target) return {status:404,error:"promise not found"};
    await lockPolicy(client,target.shop_id);
    const invoice=await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1 FOR UPDATE",[target.invoice_id],client);
    const promise=await qOne<PromiseRow>("SELECT * FROM promises WHERE id=$1 FOR UPDATE",[input.promiseId],client);
    const hash=createHash("sha256").update(JSON.stringify([input.deliveryDate,input.expected,input.products,input.price,input.evidence,input.partial,input.prior??null])).digest("hex");
    const previous=await qOne<{id:number;details_hash:string;decision:DeliveryShiftResult|null}>("SELECT * FROM deliveries WHERE promise_id=$1 AND command_key=$2",[input.promiseId,input.key],client);
    if(previous) return previous.details_hash===hash ? {status:200,id:previous.id,shift:previous.decision,promiseId:input.promiseId} : {status:409,error:"Command details changed"};
    if(!invoice || !promise || !["OPEN","DELIVERY_REVIEW"].includes(invoice.status)) return {status:409,error:"invoice is "+(invoice?.status.toLowerCase()??"unavailable")};
    const refusal=await deliveryRefusalTx(client,promise);
    if(refusal) return {status:409,error:refusal};
    await client.query("SELECT set_config('duemate.actor',$1,true)",["staff:"+actor]);
    const last=await qOne<{id:number}>("SELECT id FROM deliveries WHERE promise_id=$1 ORDER BY id DESC LIMIT 1",[input.promiseId],client);
    if(last && input.prior!==last.id) return {status:409,error:"Review the latest delivery before correcting it",previousDeliveryId:last.id};
    const id=Number((await client.query(`INSERT INTO deliveries(promise_id,delivery_date,expected_delivery_date,products,price,evidence,command_key,details_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[input.promiseId,input.deliveryDate,input.expected||null,input.products,input.price,input.evidence,input.key,hash])).rows[0].id);
    const shift=input.expected && !input.partial ? await applyDeliveryShift(input.promiseId,id,client) : null;
    if(input.partial) {
      await client.query("UPDATE invoices SET status='DELIVERY_REVIEW' WHERE id=$1",[invoice.id]);
      if(promise.status==="BROKEN") await reopenExpiredPromiseTx(client,promise,id,"REVIEW");
      await client.query("UPDATE promises SET status='REVIEW' WHERE id=$1",[promise.id]);
      await client.query("UPDATE instalment_plans SET status='REVIEW' WHERE promise_id=$1",[promise.id]);
    }
    await client.query("UPDATE deliveries SET decision=$2 WHERE id=$1",[id,JSON.stringify({...shift,actor,prior:input.prior??null,partial:input.partial,collectionHold:input.partial||shift?.collectionHold||false})]);
    return {status:201,id,promiseId:input.promiseId,...(shift?{shift}:{}),collectionHold:input.partial||shift?.collectionHold||false,message:"Delivery evidence recorded"};
  });
}

export async function applyDeliveryShift(promiseId:number,deliveryId:number,client?:DbClient):Promise<DeliveryShiftResult> {
  const apply=async(c:DbClient):Promise<DeliveryShiftResult>=>{
    const target=await qOne<{shop_id:number;invoice_id:number}>("SELECT i.shop_id,i.id AS invoice_id FROM invoices i JOIN promises p ON p.invoice_id=i.id WHERE p.id=$1",[promiseId],c);
    if(!target) throw Error("promise not found");
    const policy=await lockPolicy(c,target.shop_id);
    const invoice=await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1 FOR UPDATE",[target.invoice_id],c);
    const promise=await qOne<PromiseRow>("SELECT * FROM promises WHERE id=$1 FOR UPDATE",[promiseId],c);
    const delivery=await qOne<DeliveryRow & {decision:DeliveryShiftResult|null}>("SELECT * FROM deliveries WHERE id=$1 AND promise_id=$2",[deliveryId,promiseId],c);
    if(!delivery || !delivery.expected_delivery_date) throw Error("delivery has no agreed delivery date for this promise");
    if(delivery.decision) return delivery.decision;
    if(!policy||!promise||!invoice||!["OPEN","DELIVERY_REVIEW"].includes(invoice.status)) throw Error("Delivery requires an active agreement");
    const refusal=await deliveryRefusalTx(c,promise);
    if(refusal) throw Error(refusal);
    const daysLate=Math.max(0,(Date.parse(delivery.delivery_date)-Date.parse(delivery.expected_delivery_date))/86400000);
    const row=await qOne<{delivery_rule:string}>("SELECT delivery_rule FROM shops WHERE id=$1",[target.shop_id],c);
    const rule=parseDeliveryRule(row?.delivery_rule);
    const shiftDays=applyDeliveryRule(daysLate,rule);
    const originalDate=promise.original_promised_date||promise.promised_date;
    const effectiveDate=shiftDueDate(originalDate,shiftDays);
    // v0.23.5: due date moves by shiftDays from the invoice's own
    // original due date — never overwritten with the promised date.
    // A correction delivery recomputes from the first decision's
    // originalDueDate so shifts never compound.
    const priorDecision=await qOne<{decision:DeliveryShiftResult|null}>(
      "SELECT decision FROM deliveries WHERE promise_id=$1 AND decision IS NOT NULL ORDER BY id LIMIT 1",[promiseId],c);
    const originalDueDate=priorDecision?.decision?.originalDueDate
      || String(invoice.due_date).slice(0,10);
    const effectiveDueDate=shiftDueDate(originalDueDate,shiftDays);
    // v0.28.0 (F9): an expired promise comes back only when its shifted
    // date is still ahead and the bill still owes what it leaves unpaid.
    // Expiry released its capacity, so the weekly limit is always rechecked.
    const expired=promise.status==="BROKEN";
    if(expired) {
      const bill=await billCoverageTx(c,invoice.id);
      const paid=promiseCoverage(bill.promises.map((p)=>p.id===promiseId?{...p,status:"LOCKED"}:p),bill.payments.filter((p)=>p.live)).get(promiseId)!;
      if(effectiveDate<dhakaTodayISO() || promise.amount-paid>netFace(invoice)-await paidTotalForInvoiceTx(c,invoice.id)) {
        await c.query("UPDATE promises SET original_promised_date=$1,promised_date=$2,delivery_late_days=$3 WHERE id=$4",[originalDate,effectiveDate,daysLate,promiseId]);
        await c.query("UPDATE invoices SET due_date=$1 WHERE id=$2",[effectiveDueDate,invoice.id]);
        await c.query("UPDATE instalment_plans SET due_date=$1 WHERE promise_id=$2",[effectiveDate,promiseId]);
        const kept={daysLate,shiftDays,effectiveDate,originalDate,originalDueDate,effectiveDueDate,rule,collectionHold:false,promiseStatus:"BROKEN"};
        await c.query("UPDATE deliveries SET decision=$1 WHERE id=$2",[JSON.stringify(kept),deliveryId]);
        return kept;
      }
    }
    const mustRecheck=expired||isoWeekKey(promise.promised_date)!==isoWeekKey(effectiveDate)||promise.status==="REVIEW";
    const collectionHold=mustRecheck && (await lockedTotalForShopTx(c,target.shop_id,effectiveDate,undefined,promiseId))+promise.amount>policy.weekly_cap;
    const status=collectionHold?"REVIEW":"LOCKED";
    if(expired) await reopenExpiredPromiseTx(c,promise,deliveryId,status);
    await c.query("UPDATE promises SET original_promised_date=$1,promised_date=$2,delivery_late_days=$3,status=$4 WHERE id=$5",[originalDate,effectiveDate,daysLate,status,promiseId]);
    await c.query("UPDATE invoices SET due_date=$1,status=$2 WHERE id=$3",[effectiveDueDate,collectionHold?"DELIVERY_REVIEW":"OPEN",invoice.id]);
    await c.query("UPDATE instalment_plans SET due_date=$1,status=$2 WHERE promise_id=$3",[effectiveDate,status,promiseId]);
    const result={daysLate,shiftDays,effectiveDate,originalDate,originalDueDate,effectiveDueDate,rule,collectionHold,promiseStatus:status};
    await c.query("UPDATE deliveries SET decision=$1 WHERE id=$2",[JSON.stringify(result),deliveryId]);
    return result;
  };
  return client?apply(client):withTx(apply);
}

async function updateInvoiceDueDateTx(client: Queryable, invoiceId: number, dueDate: string): Promise<void> {
  await client.query("UPDATE invoices SET due_date = $1 WHERE id = $2", [dueDate, invoiceId]);
}

export async function updateInvoiceDueDate(invoiceId: number, dueDate: string): Promise<void> {
  await updateInvoiceDueDateTx(getPool(), invoiceId, dueDate);
}

/** Lock a bill in the shared order: shop, business, invoice. */
export async function lockBillTx(c: DbClient, invoiceId: number): Promise<{ invoice: InvoiceRow; weeklyCap: number } | null> {
  const target=await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1",[invoiceId],c);
  if(!target) return null;
  const policy=await lockPolicy(c,target.shop_id);
  const invoice=await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1 FOR UPDATE",[invoiceId],c);
  return policy && invoice ? {invoice,weeklyCap:policy.weekly_cap} : null;
}

/** v0.28.0: the one way a frozen bill (dispute, human help) goes back to
 *  work. The caller holds the locks from lockBillTx and has checked that
 *  nothing else holds the bill.
 *  - A locked promise that no longer fits (more than is owed, date passed
 *    while the bill was frozen, over the weekly limit) goes to REVIEW: the
 *    retailer could not act on it. The BILL does not wait for it (FIN-3) —
 *    a promise in review holds no capacity and blocks no new promise.
 *  - v0.23.5: an unreviewed allocation reversal outranks reopening, so the
 *    owner review stays reachable; a zero remainder settles the bill
 *    instead of reopening it at ৳0. */
export async function releaseHoldTx(c: DbClient, invoice: InvoiceRow, weeklyCap: number): Promise<{ status: string; remainder: number }> {
  const promises=await q<PromiseRow>("SELECT * FROM promises WHERE invoice_id=$1 AND status='LOCKED' FOR UPDATE",[invoice.id],c);
  const {covered}=coverageOf(await billCoverageTx(c,invoice.id));
  for(const p of promises) {
    // What is already paid towards the promise is not asked for again.
    if (p.amount-(covered.get(p.id)??0)>netFace(invoice)-await paidTotalForInvoiceTx(c,invoice.id) || p.promised_date<dhakaTodayISO() ||
      p.amount+await lockedTotalForShopTx(c,invoice.shop_id,p.promised_date,undefined,p.id)>weeklyCap) {
      await setPromiseAsideTx(c,invoice.id,p.id,"it no longer fitted when the bill went back to work");
      await c.query("UPDATE instalment_plans SET status='REVIEW' WHERE promise_id=$1",[p.id]);
    }
  }
  const unreviewed=await c.query(`SELECT 1 FROM allocation_reversals r JOIN payments p ON p.id=r.payment_id
    WHERE p.invoice_id=$1 AND p.source<>'HISTORICAL_ALLOCATION' AND p.matched_at IS NOT NULL
      AND NOT EXISTS(SELECT FROM allocation_reviews a WHERE a.original_payment=r.payment_id) LIMIT 1`,[invoice.id]);
  // Remaining from the same source every other surface reads
  // (invoice_financial_state.accounting_remainder = face − verified
  // − approved credits), clamped at 0 — never the original face.
  const remainder=Math.max(0, Number((await c.query(
    "SELECT accounting_remainder FROM invoice_financial_state WHERE id=$1",[invoice.id])).rows[0]?.accounting_remainder ?? 0));
  if(unreviewed.rowCount) await c.query("UPDATE invoices SET status='ALLOCATION_REVIEW' WHERE id=$1",[invoice.id]);
  else if(remainder<=0) await settleInvoiceTx(c,invoice.id);
  else await c.query("UPDATE invoices SET status='OPEN' WHERE id=$1",[invoice.id]);
  return {status:(await c.query("SELECT status FROM invoices WHERE id=$1",[invoice.id])).rows[0].status,remainder};
}

/** Resolve the open dispute on an invoice: the dispute row becomes
 *  RESOLVED and the invoice returns to OPEN. `note` is the optional
 *  "what we agreed" text, stored on the dispute row being resolved —
 *  trimmed, capped at 500 chars, "" when absent or empty. */
export async function resolveDispute(invoiceId: number, note?: string, client?: pg.PoolClient, reviewer?: {actor:number;tenant:number;outcome?:string;adjustmentId?:number|null}): Promise<string|null> {
  const clean = (note ?? "").trim().slice(0, 500);
  // v0.17.0, F-12: the dispute resolve and the invoice reopen are
  // one transition — a crash between them used to leave a RESOLVED
  // dispute on a still-DISPUTED invoice (collection stayed blocked
  // with nothing left to resolve) or an OPEN invoice with an OPEN
  // dispute row (collection resumed under an unresolved dispute).
  // Callers that already hold a transaction pass their client;
  // otherwise this opens its own.
  const run = async (c: pg.PoolClient): Promise<string|null> => {
    const bill=await lockBillTx(c,invoiceId);
    if(!bill) return null;
    const locked=bill.invoice as InvoiceRow & {distributor_id:number};
    if(reviewer && locked.distributor_id!==reviewer.tenant) return null;
    // v0.28.0 (FIN-3): before this release a decision could park the bill
    // in DELIVERY_REVIEW with no delivery in question, and cash was then
    // refused with no staff action to release it. Resolving again releases
    // it; a hold that a delivery record really put there stays. The
    // decision itself is already on record and is not written twice.
    if(locked.status==="DELIVERY_REVIEW") {
      const real=await c.query(`SELECT 1 FROM promises p JOIN LATERAL (SELECT decision FROM deliveries d WHERE d.promise_id=p.id ORDER BY d.id DESC LIMIT 1) d ON true
        WHERE p.invoice_id=$1 AND p.status='REVIEW' AND (d.decision->>'collectionHold')::boolean LIMIT 1`,[invoiceId]);
      const decided=await c.query("SELECT 1 FROM disputes WHERE invoice_id=$1 HAVING count(*)>0 AND count(*) FILTER (WHERE status='OPEN')=0",[invoiceId]);
      if(real.rowCount || !decided.rowCount) return null;
      const {status}=await releaseHoldTx(c,locked,bill.weeklyCap);
      await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'hold released',$3)",
        [invoiceId,reviewer?"staff:"+reviewer.actor:"system",JSON.stringify({from:"DELIVERY_REVIEW",status,reason:"dispute already decided; no delivery holds this bill"})]);
      return status;
    }
    if(locked.status!=="DISPUTED") return null;
    const resolved=await c.query(
      "UPDATE disputes SET status = 'RESOLVED', resolution_note = $1, resolved_at = now() WHERE invoice_id = $2 AND status = 'OPEN' RETURNING id",
      [clean, invoiceId]
    );
    const {status,remainder}=await releaseHoldTx(c,locked,bill.weeklyCap);
    // A decision ends the human-review hold on this bill: open
    // escalations close with it, so the invoice does not stay
    // "with a person" (and uncollectible) after being decided.
    await c.query("UPDATE escalations SET status='DONE' WHERE invoice_id=$1 AND status='OPEN'",[invoiceId]);
    // History must record the decision even when no OPEN dispute row
    // was flipped (already-resolved row): fall back to the latest
    // dispute on the invoice if it has no decision yet.
    let decidedRows = resolved.rows;
    if (reviewer && decidedRows.length === 0) {
      const latest = await c.query(
        `SELECT d.id FROM disputes d WHERE d.invoice_id=$1
          AND NOT EXISTS (SELECT 1 FROM dispute_decisions x WHERE x.dispute_id=d.id)
          ORDER BY d.id DESC LIMIT 1`,[invoiceId]);
      decidedRows = latest.rows;
    }
    if(reviewer) for(const row of decidedRows) {
      await c.query(`INSERT INTO dispute_decisions(dispute_id,actor_id,decision,resulting_status,remaining,outcome,adjustment_id)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[row.id,reviewer.actor,clean,status,remainder,reviewer.outcome??null,reviewer.adjustmentId??null]);
      await c.query("INSERT INTO dispute_events(dispute_id,actor,event,detail) VALUES($1,$2,'decided',$3)",
        [row.id,"staff:"+reviewer.actor,`${reviewer.outcome ?? "resolved"} → ${status.toLowerCase()} · remaining ${formatTaka(remainder)}${reviewer.adjustmentId ? ` · credit note #${reviewer.adjustmentId}` : ""}: ${clean.slice(0,200)}`]);
    }
    return status;
  };
  if (client) return run(client);
  return withTx(run);
}

/** The "what we agreed" note from the most recently RESOLVED dispute
 *  for an invoice, or null when there is none or the note is empty. */
/** v0.21.2 (final audit B14): the latest resolution note of every invoice in
 *  a workspace, in ONE query — the ledger used to run one query per shop. */
export async function resolutionNotesForDistributor(distributorId: number): Promise<Map<number, string>> {
  const rows = await q<{ invoice_id: number; resolution_note: string }>(
    `SELECT DISTINCT ON (d.invoice_id) d.invoice_id, d.resolution_note
     FROM disputes d JOIN invoices i ON i.id = d.invoice_id
     WHERE i.distributor_id = $1 AND d.status = 'RESOLVED' AND coalesce(d.resolution_note, '') <> ''
     ORDER BY d.invoice_id, d.id DESC`,
    [distributorId]
  );
  return new Map(rows.map((r) => [Number(r.invoice_id), r.resolution_note]));
}

export async function getResolutionNote(invoiceId: number): Promise<string | null> {
  const row = await qOne<{ resolution_note: string }>(
    "SELECT resolution_note FROM disputes WHERE invoice_id = $1 AND status = 'RESOLVED' ORDER BY id DESC LIMIT 1",
    [invoiceId]
  );
  const note = row?.resolution_note ?? "";
  return note === "" ? null : note;
}

export async function openDisputeReason(invoiceId: number): Promise<string | null> {
  const row = await qOne<{ reason: string }>(
    "SELECT reason FROM disputes WHERE invoice_id = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1",
    [invoiceId]
  );
  return row?.reason ?? null;
}

/** Close a locked promise. KEPT mints a PromiseProof receipt (positive
 *  only, no score) unless one already exists for this promise. The receipt
 *  carries an HMAC-SHA256 fingerprint of its own facts (keyed by
 *  RECEIPT_HMAC_SECRET — v0.11.0, Phase 3 item 3a), so it can be
 *  re-checked later with GET /api/receipts/verify — the code alone
 *  proves nothing. The code is random (DM- + 16 random characters),
 *  never derived from the receipt count, and the status update +
 *  receipt insert happen in ONE transaction, so a close either mints
 *  its receipt or mints nothing — never a KEPT promise with no receipt.
 *  A code collision against the UNIQUE constraint retries with a fresh
 *  random code (up to 10 tries).
 *
 *  CONCURRENT CLOSE (v0.11.2, review item 2a): the status update is
 *  CONDITIONAL — UPDATE ... WHERE status = 'LOCKED' — and the
 *  affected-row count is checked. Two closes racing each other
 *  serialise; exactly one changes the row, the other gets
 *  { ok: false, alreadyClosed: true } and mints nothing, so a second
 *  close can never overwrite the first close's outcome (a KEPT close
 *  followed by a BROKEN close used to leave a BROKEN promise holding
 *  a KEPT receipt). The receipt lookup on the already-closed path
 *  keeps the old db-level behaviour — closing twice returns the same
 *  receipt code, no duplicate row — while the route answers the second
 *  close with 409.
 *
 *  Postgres note: the collision retry uses INSERT ... ON CONFLICT
 *  (code) DO NOTHING (see mintReceiptForPromiseTx) — a unique
 *  violation raised inside a transaction would abort it. */
export type ClosePromiseResult =
  | { ok: true; receiptCode: string | null; receiptHash: string | null }
  // v0.28.0 (F8): KEPT refused — verified money does not cover it.
  // Also BROKEN refused before the promised date, while money is still owed.
  | { ok: false; alreadyClosed: false; status: string; error: string; promised: number; covered: number; missing: number; reported: number }
  | {
      ok: false;
      alreadyClosed: true;
      status: string;
      receiptCode: string | null;
      receiptHash: string | null;
    };

export async function closePromise(promiseId: number, outcome: "KEPT" | "BROKEN"): Promise<ClosePromiseResult> {
  return await withTx(async (client) => {
    // v0.28.0: invoice before promise, the order every settle path uses.
    const bill = await qOne<{ id: number }>("SELECT i.id FROM invoices i JOIN promises p ON p.invoice_id=i.id WHERE p.id=$1 FOR UPDATE OF i", [promiseId], client);
    // v0.28.0 (F8): a promise is not a payment. KEPT needs verified money
    // behind it, whoever asks — the same calculation that closes promises.
    if (bill) {
      const state = await billCoverageTx(client, bill.id, true);
      const promise = state.promises.find((p) => p.id === promiseId)!;
      const covered = coverageOf(state).covered.get(promiseId)!;
      const { reported, owed } = (await client.query(
        "SELECT pending_declarations::int AS reported, accounting_remainder::int AS owed FROM invoice_financial_state WHERE id=$1", [bill.id])).rows[0];
      const missing = promise.amount - covered;
      const refused = { ok: false as const, alreadyClosed: false as const, status: promise.status, promised: promise.amount, covered, missing, reported };
      // A close by a person is final, so a shop that still has time to pay
      // must not be recorded as having broken its word.
      if (promise.status === "LOCKED" && outcome === "BROKEN" && promise.promisedDate > dhakaTodayISO() && owed > 0)
        return { ...refused, error: `This promise is not due until ${promise.promisedDate}. It can be marked broken from that day.` };
      if (promise.status === "LOCKED" && outcome === "KEPT" && covered < promise.amount) {
        return { ...refused,
          error: `This promise cannot be marked kept yet. ${formatTaka(promise.amount)} was promised and ${formatTaka(covered)} is covered by verified payments received after the promise was made, so ${formatTaka(missing)} is missing.` +
            (reported > 0 ? ` ${formatTaka(reported)} of reported cash on this bill is waiting for the owner to verify.` : " Record the payment and have the owner verify it.") };
      }
    }
    // Conditional update: only a still-LOCKED promise moves. 0 rows
    // changed means a concurrent close already took it (or it was
    // never LOCKED) — report that instead of overwriting.
    const changed = await client.query(
      "UPDATE promises SET status = $1, kept_at = CASE WHEN $1 = 'KEPT' THEN clock_timestamp() END WHERE id = $2 AND status = 'LOCKED'",
      [outcome, promiseId]
    );
    if ((changed.rowCount ?? 0) !== 1) {
      const current = await qOne<{ status: string }>(
        "SELECT status FROM promises WHERE id = $1",
        [promiseId],
        client
      );
      if (!current) {
        throw new Error("promise not found");
      }
      const existing = await qOne<{ code: string; hash: string }>(
        "SELECT code, hash FROM receipts WHERE promise_id = $1",
        [promiseId],
        client
      );
      return {
        ok: false,
        alreadyClosed: true,
        status: current.status,
        receiptCode: existing?.code ?? null,
        receiptHash: existing?.hash ?? null,
      } as ClosePromiseResult;
    }
    // Instalment plan (v0.14.0, Batch 3, audit J-P1-02): the plan row
    // this promise belongs to follows the outcome — KEPT or BROKEN.
    // The remaining TO_ARRANGE rows stay open: staff can lock the
    // next instalment when ready.
    await client.query("UPDATE instalment_plans SET status = $1 WHERE promise_id = $2", [outcome, promiseId]);
    if (outcome !== "KEPT") {
      return { ok: true, receiptCode: null, receiptHash: null } as ClosePromiseResult;
    }
    const existing = await qOne<{ code: string; hash: string }>(
      "SELECT code, hash FROM receipts WHERE promise_id = $1",
      [promiseId],
      client
    );
    if (existing) {
      return { ok: true, receiptCode: existing.code, receiptHash: existing.hash } as ClosePromiseResult;
    }
    const promise = await qOne<{ amount: number; promised_date: string }>(
      "SELECT amount, promised_date FROM promises WHERE id = $1",
      [promiseId],
      client
    );
    if (!promise) {
      throw new Error("promise not found");
    }
    let code = "";
    let hash = "";
    let inserted = false;
    for (let attempt = 0; attempt < 10 && !inserted; attempt++) {
      code = generateReceiptCode();
      hash = receiptHash(code, promiseId, promise.amount, promise.promised_date);
      const res = await client.query(
        "INSERT INTO receipts (promise_id, code, hash) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING RETURNING id",
        [promiseId, code, hash]
      );
      inserted = (res.rowCount ?? 0) === 1;
    }
    if (!inserted) throw new Error("could not mint a receipt code after 10 tries");
    return { ok: true, receiptCode: code, receiptHash: hash } as ClosePromiseResult;
  });
}

export async function getPermissions(distributorId?: number): Promise<Map<number, boolean>> {
  const rows = distributorId === undefined
    ? await q<{ shop_id: number; calls_allowed: number }>("SELECT shop_id, calls_allowed FROM shop_permissions")
    : await q<{ shop_id: number; calls_allowed: number }>(
        "SELECT p.shop_id, p.calls_allowed FROM shop_permissions p JOIN shops s ON s.id=p.shop_id WHERE s.distributor_id=$1",
        [distributorId]
      );
  return new Map(rows.map((r) => [r.shop_id, r.calls_allowed === 1]));
}

export interface PermissionRow {
  shop_id: number;
  calls_allowed: number; // 1 = allowed, 0 = do not call
  // Who granted it and when (v0.11.0, Phase 2 item 2d): the signed-in
  // staff username for staff grants, "seed" for the demo seed,
  // "retailer" when the retailer themself asked to stop, "legacy" for
  // rows that predate provenance. NULL captured_at on legacy rows.
  captured_by: string;
  captured_at: string | null;
  scope: string; // e.g. "ai-calls" — the only scope today
  // Consent provenance (v0.11.16, review P1 item 5): HOW the permission
  // was captured, and WHEN a grant was withdrawn. channel is one of
  // 'staff-toggle' (staff set it from the dashboard — recorded as a
  // staff grant, NEVER as verified retailer consent), 'retailer-phone'
  // (the retailer said so on a call), 'retailer-in-person', or
  // 'seed-demo' (the demo seed — a fixture, not consent). withdrawn_at
  // is set when a grant is revoked and cleared when it is granted
  // again, so the history says when consent was withdrawn too.
  channel: string;
  withdrawn_at: string | null;
  // Strict consent (v0.19.0, item A1): the recorded grant itself.
  // consent_version is which consent wording the retailer agreed to
  // ('1' for a retailer-channel grant, 'demo-1' for the demo
  // exemption — see lib/consent.ts hasCallConsent), and
  // consent_granted_at is when. Both are NULL when no consent is
  // recorded — a staff toggle grants no consent — and a revoked grant
  // wipes them, so re-granting records a fresh version + timestamp.
  consent_version: string | null;
  consent_granted_at: string | null;
}

/** The consent wording version a retailer-channel grant records
 *  (v0.19.0, item A1). Bump it when the wording the retailer agrees
 *  to changes, so an old grant never silently stands for new words. */
export const CONSENT_VERSION = "1";
/** The recorded version of the demo exemption: the seeded demo shops
 *  carry this instead of retailer consent, so the demo/pitch flow
 *  works while the gate still requires a recorded grant. */
export const DEMO_CONSENT_VERSION = "demo-1";

/** Full permission records, with provenance. */
export async function getPermissionRecords(distributorId?:number): Promise<Map<number, PermissionRow>> {
  const rows = await q<PermissionRow>("SELECT p.* FROM shop_permissions p JOIN shops s ON s.id=p.shop_id WHERE ($1::int IS NULL OR s.distributor_id=$1)",[distributorId??null]);
  return new Map(rows.map((r) => [r.shop_id, r]));
}

/** True when a permission record is retailer consent — the retailer
 *  themself granted it through a retailer channel. A staff toggle
 *  ('staff-toggle') or a seed fixture ('seed-demo') is NOT retailer
 *  consent, however it is labelled in the UI: only the channel proves
 *  who granted it. 'retailer-link' (v0.19.0, item A1) is the retailer
 *  granting on their own link page (/retailer) — a retailer channel
 *  like the phone and in-person ones. */
export function isRetailerVerifiedConsent(record: PermissionRow | undefined): boolean {
  return consentKind(record)==="retailer";
}

/** Grant or revoke a shop's call permission, recording who did it, when,
 *  through what channel and for what scope. `capturedBy` defaults to
 *  "system" — the staff permissions route passes the signed-in
 *  username, the phone-call opt-out passes "retailer". `channel`
 *  defaults to "staff-toggle" unless the caller says otherwise (the
 *  phone-call opt-out passes "retailer-phone"). Revoking sets
 *  withdrawn_at; granting again clears it.
 *
 *  Strict consent (v0.19.0, item A1): a grant also records the
 *  consent version + timestamp — but ONLY for a retailer channel
 *  ('retailer-phone', 'retailer-in-person', 'retailer-link') or the
 *  demo seed ('seed-demo', version 'demo-1'). A staff-toggle grant
 *  records NO consent version: the toggle still flips the row, but
 *  the call gate (lib/call.ts canPhoneCall) does not authorise a call
 *  on it — the retailer themself must grant. Revoking wipes the
 *  recorded grant. */
export async function setPermission(
  shopId: number,
  allowed: boolean,
  opts?: { capturedBy?: string; scope?: string; channel?: string; evidence?: string },
  tx?: pg.PoolClient
): Promise<void> {
  const channel = opts?.channel ?? (opts?.capturedBy === "retailer" ? "retailer-phone" : "staff-toggle");
  const now = new Date().toISOString();
  const consentVersion =
    !allowed ? null
    : channel === "seed-demo" ? DEMO_CONSENT_VERSION
    : channel === "retailer-phone" || channel === "retailer-in-person" || channel === "retailer-link"
      ? CONSENT_VERSION
      : null;
  const run = async (client: pg.PoolClient) => {
    await client.query("SELECT id FROM shops WHERE id=$1 FOR NO KEY UPDATE",[shopId]);
    // v0.28.0 (AUTH-5): record_consent_event() (migration 0042) reads this,
    // so the evidence lands on the append-only event, not on the row that
    // the next change overwrites.
    if (opts?.evidence) await client.query("SELECT set_config('duemate.consent_evidence', $1, true)", [opts.evidence]);
  await client.query(
    `INSERT INTO shop_permissions (shop_id, calls_allowed, captured_by, captured_at, scope, channel, withdrawn_at, consent_version, consent_granted_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT(shop_id) DO UPDATE SET calls_allowed = excluded.calls_allowed, captured_by = excluded.captured_by, captured_at = excluded.captured_at, scope = excluded.scope, channel = excluded.channel, withdrawn_at = excluded.withdrawn_at, consent_version = excluded.consent_version, consent_granted_at = excluded.consent_granted_at`,
    [
      shopId,
      allowed,
      opts?.capturedBy ?? "system",
      now,
      opts?.scope ?? "ai-calls",
      channel,
      allowed ? null : now,
      consentVersion,
      allowed && consentVersion ? now : null,
    ]
  );
    if (opts?.evidence) await client.query("SELECT set_config('duemate.consent_evidence', '', true)");
    if(!allowed){
      await client.query("UPDATE browser_negotiations SET stopped=true,confirmed=false,proposal=NULL WHERE invoice_id IN(SELECT id FROM invoices WHERE shop_id=$1)",[shopId]);
      await client.query("UPDATE retailer_proposals SET expires_at=now() WHERE shop_id=$1 AND consumed_by IS NULL",[shopId]);
    }
  };
  if (tx) await run(tx); else await withTx(run);
}

/** v0.28.0 (AUTH-1/F1): a permission change made by STAFF. The retailer's
 *  own no-contact instruction outranks it: a plain switch never lifts it
 *  and never relabels it, in either direction. Only the owner may record
 *  that the retailer agreed again, with evidence of what was said; the
 *  retailer's own link (app/api/retailer/consent) always works. Read and
 *  write share the shop row lock setPermission takes, so an opt-out that
 *  arrives at the same moment is never overwritten. */
export async function setPermissionByStaff(input: {
  shopId: number; allowed: boolean; capturedBy: string; isOwner: boolean;
  attested?: { channel: "retailer-phone" | "retailer-in-person"; evidence: string };
}): Promise<{ ok: true; channel: string; unchanged: boolean } | { ok: false; status: 403 | 409; error: string }> {
  return withTx(async (client) => {
    await client.query("SELECT id FROM shops WHERE id=$1 FOR NO KEY UPDATE", [input.shopId]);
    const row = (await client.query(`SELECT p.channel, ${NO_CONTACT_SQL} AS no_contact FROM shop_permissions p WHERE p.shop_id=$1`, [input.shopId])).rows[0];
    if (row?.no_contact) {
      if (!input.allowed) return { ok: true, channel: String(row.channel), unchanged: true };
      if (!input.attested)
        return { ok: false, status: 409, error: "This retailer asked not to be contacted, so a staff switch cannot turn it back on. The retailer can allow it again on their own link, or the owner can record that they agreed and what they said." };
      if (!input.isOwner)
        return { ok: false, status: 403, error: "This retailer asked not to be contacted. Only the owner can record that they agreed again." };
    }
    const channel = input.attested?.channel ?? "staff-toggle";
    await setPermission(input.shopId, input.allowed, { capturedBy: input.capturedBy, channel, evidence: input.attested?.evidence }, client);
    return { ok: true, channel, unchanged: false };
  });
}

export interface EscalationRow {
  id: number;
  summary: string;
  assignee: string; // staff username the case is handed to; '' = unassigned
  status: string;
  created_at: string;
  invoice_number: string;
  shop_name: string;
}

export async function createEscalation(invoiceId: number, summary: string, assignee = ""): Promise<number> {
  const res = await exec(
    "INSERT INTO escalations (invoice_id, summary, assignee) VALUES ($1, $2, $3) RETURNING id",
    [invoiceId, summary, assignee]
  );
  return Number(res.rows[0].id);
}

export async function getEscalationById(id: number): Promise<EscalationRow | null> {
  const row = await qOne<EscalationRow>(
    `SELECT e.*, i.number AS invoice_number, s.name AS shop_name
     FROM escalations e
     JOIN invoices i ON i.id = e.invoice_id
     JOIN shops s ON s.id = i.shop_id
     WHERE e.id = $1`,
    [id]
  );
  return row ?? null;
}

/** Hand an escalation to a staff member (or clear it with ""). The
 *  caller validates the assignee names an active user first. */
export async function assignEscalation(id: number, assignee: string): Promise<void> {
  await exec("UPDATE escalations SET assignee = $1 WHERE id = $2", [assignee, id]);
}

export async function listEscalations(distributorId?: number): Promise<EscalationRow[]> {
  const sql =
    distributorId === undefined
      ? `SELECT e.*, i.number AS invoice_number, s.name AS shop_name
         FROM escalations e
         JOIN invoices i ON i.id = e.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY e.id DESC`
      : `SELECT e.*, i.number AS invoice_number, s.name AS shop_name
         FROM escalations e
         JOIN invoices i ON i.id = e.invoice_id
         JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1
         ORDER BY e.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  return q<EscalationRow>(sql, args);
}

/** Open escalations handed to one staff member (v0.14.0, Batch 3,
 *  audit J-P1-12): the "Assigned to you (N)" count in the TopBar.
 *  Scoped to the distributor, so staff see only their distributor's
 *  cases; DONE cases never count, and an unassigned case counts for
 *  nobody. */
export async function countAssignedOpenEscalations(distributorId: number, username: string): Promise<number> {
  return (await listEscalations(distributorId)).filter(
    (e) => e.assignee === username && e.status === "OPEN"
  ).length;
}

/** Everything assigned to one person (v0.25.6, D6): open escalations
 *  handed to their username PLUS open disputes where they are the
 *  assigned reviewer. The TopBar count used escalations only, so
 *  assigning a dispute to yourself never moved "Assigned to you". */
export async function countAssignedToYou(distributorId: number, username: string, userId: number): Promise<number> {
  const row = await qOne<{ n: number }>(
    `SELECT (
       (SELECT count(*) FROM escalations e JOIN invoices i ON i.id = e.invoice_id
         WHERE i.distributor_id = $1 AND e.status = 'OPEN' AND e.assignee = $2)
       +
       (SELECT count(*) FROM disputes d JOIN invoices i ON i.id = d.invoice_id
         WHERE i.distributor_id = $1 AND d.status = 'OPEN' AND d.assigned_to = $3)
     )::int AS n`,
    [distributorId, username, userId]
  );
  return Number(row?.n ?? 0);
}

export async function outstandingTotal(distributorId?: number): Promise<number> {
  // What is actually still owed (v0.11.1): matched payments already
  // made against an OPEN invoice reduce what is outstanding — a
  // partially-paid invoice counts only its remaining balance.
  const row=await qOne<{total:number}>(`SELECT coalesce(sum(greatest(f.accounting_remainder,0)),0) AS total
    FROM invoice_financial_state f JOIN shops s ON s.id=f.shop_id WHERE f.status<>'SETTLED' AND NOT f.historical_hold
    AND ($1::int IS NULL OR s.distributor_id=$1)`,[distributorId??null]);
  return Number(row?.total??0);
}

export interface CallRow {
  id: number;
  invoice_id: number;
  shop_id: number;
  twilio_sid: string;
  status: string;
  outcome: string;
  duration: number;
  history: string;
  no_input: number;
  stream_token: string;
  source: string; // 'manual' | 'auto' (v0.11.14)
  created_at: string;
}

/** Phone-call audit log. One row per outbound Twilio call; the status
 *  webhook only updates status/duration/outcome here — it never settles,
 *  promises, or changes an invoice. A fresh random stream token is
 *  minted per call (v0.10.1, security fix 5): the media-twiml route
 *  hands it to Twilio as a <Stream> custom parameter and the bridge
 *  verifies it before accepting the stream. `opts.source` marks who
 *  placed the call (v0.11.14: 'auto' for the calling server); `opts.outcome`
 *  records a failure the dial never reached (e.g. no provider) — a
 *  failed attempt is still a row, never a silent nothing. */
export async function recordCall(
  invoiceId: number,
  shopId: number,
  sid: string,
  status: string,
  opts?: { source?: string; outcome?: string }
): Promise<number> {
  const streamToken = randomBytes(32).toString("hex");
  const source = opts?.source === "auto" ? "auto" : "manual";
  const outcome = opts?.outcome ?? "";
  const res = await exec(
    "INSERT INTO calls (invoice_id, shop_id, twilio_sid, status, outcome, stream_token, source) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    [invoiceId, shopId, sid, status, outcome, streamToken, source]
  );
  return Number(res.rows[0].id);
}

export async function getCallBySid(sid: string): Promise<CallRow | null> {
  const row = await qOne<CallRow>("SELECT * FROM calls WHERE twilio_sid = $1 ORDER BY id DESC LIMIT 1", [sid]);
  return row ?? null;
}

export async function getCall(id: number): Promise<CallRow | null> {
  const row = await qOne<CallRow>("SELECT * FROM calls WHERE id = $1", [id]);
  return row ?? null;
}

export async function listCallsForInvoice(invoiceId: number): Promise<CallRow[]> {
  return q<CallRow>("SELECT * FROM calls WHERE invoice_id = $1 ORDER BY id DESC LIMIT 5", [invoiceId]);
}

/** The latest calls across all invoices, newest first — the live
 *  showcase view (v0.11.14). Shop and invoice are joined in so the
 *  view never needs a second query per row. */
export async function listRecentCalls(limit: number, distributorId?: number): Promise<(CallRow & { shop_name: string; invoice_number: string })[]> {
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 10));
  const sql =
    distributorId === undefined
      ? `SELECT c.*, s.name AS shop_name, i.number AS invoice_number
         FROM calls c
         JOIN shops s ON s.id = c.shop_id
         JOIN invoices i ON i.id = c.invoice_id
         ORDER BY c.id DESC LIMIT $1`
      : `SELECT c.*, s.name AS shop_name, i.number AS invoice_number
         FROM calls c
         JOIN shops s ON s.id = c.shop_id
         JOIN invoices i ON i.id = c.invoice_id
         WHERE s.distributor_id = $1
         ORDER BY c.id DESC LIMIT $2`;
  const args = distributorId === undefined ? [n] : [distributorId, n];
  return q<CallRow & { shop_name: string; invoice_number: string }>(sql, args);
}

// --- Auto-call settings (v0.11.14) ---

export interface AutoCallSettings {
  enabled: boolean;
  windowStart: string; // HH:MM, Asia/Dhaka
  windowEnd: string; // HH:MM, Asia/Dhaka
  daysOverdue: number;
  maxPerDay: number;
}

export const DEFAULT_AUTO_CALL_SETTINGS: AutoCallSettings = {
  // v0.11.16, review P1: auto-call is OFF by default. A seeded demo
  // with real Twilio credentials plus an external tick trigger must
  // never start phoning retailers on its own — the distributor's admin
  // turns it on explicitly from the dashboard.
  enabled: false,
  windowStart: "10:00",
  windowEnd: "18:00",
  daysOverdue: 1,
  maxPerDay: 1,
};

/** The calling settings for one distributor (one row per distributor). Missing or
 *  malformed values fall back to the defaults — a bad row never
 *  disables the worker silently or widens its window. */
export async function getAutoCallSettings(distributorId = 1): Promise<AutoCallSettings> {
  const row = await qOne<{
    enabled: number;
    window_start: string;
    window_end: string;
    days_overdue: number;
    max_per_day: number;
  }>("SELECT * FROM auto_call_settings WHERE distributor_id = $1", [distributorId]);
  if (!row) return { ...DEFAULT_AUTO_CALL_SETTINGS };
  const hhmm = (v: string, fallback: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fallback);
  const days = Number.isFinite(row.days_overdue) ? Math.max(0, Math.min(30, Math.floor(row.days_overdue))) : 1;
  const max = Number.isFinite(row.max_per_day) ? Math.max(1, Math.min(5, Math.floor(row.max_per_day))) : 1;
  return {
    enabled: row.enabled === 1,
    windowStart: hhmm(row.window_start, "10:00"),
    windowEnd: hhmm(row.window_end, "18:00"),
    daysOverdue: days,
    maxPerDay: max,
  };
}

/** Admin-only write (the route enforces the role), scoped to one
 * distributor. Values are clamped to the same ranges
 * getAutoCallSettings defends with, so a stored row is always in
 * range. Partial updates keep the other fields. */
export async function saveAutoCallSettings(patch: Partial<AutoCallSettings>, distributorId = 1): Promise<AutoCallSettings> {
  const cur = await getAutoCallSettings(distributorId);
  const next: AutoCallSettings = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : cur.enabled,
    windowStart:
      typeof patch.windowStart === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(patch.windowStart)
        ? patch.windowStart
        : cur.windowStart,
    windowEnd:
      typeof patch.windowEnd === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(patch.windowEnd)
        ? patch.windowEnd
        : cur.windowEnd,
    daysOverdue:
      typeof patch.daysOverdue === "number" && Number.isFinite(patch.daysOverdue)
        ? Math.max(0, Math.min(30, Math.floor(patch.daysOverdue)))
        : cur.daysOverdue,
    maxPerDay:
      typeof patch.maxPerDay === "number" && Number.isFinite(patch.maxPerDay)
        ? Math.max(1, Math.min(5, Math.floor(patch.maxPerDay)))
        : cur.maxPerDay,
  };
  await exec(
    "INSERT INTO auto_call_settings (distributor_id, enabled, window_start, window_end, days_overdue, max_per_day, updated_at) " +
      "VALUES ($1, $2, $3, $4, $5, $6, now()) " +
      "ON CONFLICT(distributor_id) DO UPDATE SET enabled = excluded.enabled, window_start = excluded.window_start, " +
      "window_end = excluded.window_end, days_overdue = excluded.days_overdue, max_per_day = excluded.max_per_day, " +
      "updated_at = excluded.updated_at",
    [
      distributorId,
      next.enabled,
      next.windowStart,
      next.windowEnd,
      next.daysOverdue,
      next.maxPerDay,
    ]
  );
  return next;
}

/** Reserve one auto-call slot for an invoice on a Dhaka date
 *  (v0.11.18, review P1 — concurrent ticks). The scheduler checks the
 *  daily limit but used to record the call only AFTER the outbound
 *  dial, so two overlapping ticks could both decide an invoice was
 *  eligible and both dial it. The reservation closes that race: it
 *  runs inside a single transaction that counts the slots already
 *  taken for the day and inserts the next one, so the count + insert
 *  cannot interleave — a second tick sees the taken slot and gets
 *  false. Returns true when this caller owns the slot (and must now
 *  dial and log the call); false when the day's slots (maxPerDay)
 *  are already taken — the caller must skip the invoice, not dial it.
 *  A failure inside the transaction (including a unique violation
 *  from a concurrent insert) also returns false: fail closed, never
 *  dial on an unknown reservation state. A reservation is never
 *  released: the once-per-day rule counts attempts, so a slot spent
 *  on a failed dial stays spent until tomorrow, exactly like the
 *  calls row the tick logs for it. */
export async function reserveAutoCallSlot(invoiceId: number, maxPerDay: number, dhakaDateISO: string): Promise<boolean> {
  const max = Math.max(1, Math.min(5, Math.floor(maxPerDay) || 1));
  try {
    return await withTx(async (client) => {
      const row = await qOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM auto_call_reservations WHERE invoice_id = $1 AND dhaka_date = $2",
        [invoiceId, dhakaDateISO],
        client
      );
      if ((row?.n ?? 0) >= max) {
        return false;
      }
      await client.query(
        "INSERT INTO auto_call_reservations (invoice_id, dhaka_date, slot) VALUES ($1, $2, $3)",
        [invoiceId, dhakaDateISO, (row?.n ?? 0) + 1]
      );
      return true;
    });
  } catch {
    return false;
  }
}

/** How many auto-call slots are reserved for an invoice on a Dhaka
 *  date — tests assert the reservation, not just the dial count. */
export async function countAutoCallReservations(invoiceId: number, dhakaDateISO: string): Promise<number> {
  const row = await qOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM auto_call_reservations WHERE invoice_id = $1 AND dhaka_date = $2",
    [invoiceId, dhakaDateISO]
  );
  return row?.n ?? 0;
}

/** Manual-call lease (v0.13.0, Batch 2, audit J-P1-03): atomically
 *  take the in-progress lease for an invoice. A lease older than
 *  `staleMinutes` is cleared first — a call whose status callback
 *  never arrived (provider outage, crashed bridge) must not block
 *  all later calls. Returns true when this caller owns the lease
 *  (and must now dial); false when another call is in progress.
 *  Same transactional pattern as reserveAutoCallSlot: the check +
 *  insert cannot interleave. A failure inside the transaction also
 *  returns false: fail closed, never dial on an unknown lease
 *  state. */
export async function reserveManualCallLease(invoiceId: number, staleMinutes = 15): Promise<boolean> {
  try {
    return await withTx(async (client) => {
      await client.query(
        "DELETE FROM manual_call_leases WHERE created_at < now() - ($1 * interval '1 minute')",
        [staleMinutes]
      );
      const row = await qOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM manual_call_leases WHERE invoice_id = $1",
        [invoiceId],
        client
      );
      if ((row?.n ?? 0) >= 1) {
        return false;
      }
      await client.query("INSERT INTO manual_call_leases (invoice_id) VALUES ($1)", [invoiceId]);
      return true;
    });
  } catch {
    return false;
  }
}

/** Release the in-progress lease for an invoice — called when the
 *  call ends (every terminal outcome), when the dial itself fails,
 *  and never otherwise. Deleting a row that is not there is a
 *  no-op. */
export async function releaseManualCallLease(invoiceId: number): Promise<void> {
  await exec("DELETE FROM manual_call_leases WHERE invoice_id = $1", [invoiceId]);
}

/** How many PLACED manual calls a shop has had on a Dhaka date
 *  (v0.13.0, Batch 2, audit J-P1-08): the manual per-shop/day cap.
 *  Only calls that reached the retailer count — a row whose
 *  telephony status is 'failed' or 'no-answer' never connected, so
 *  it does not consume the day and a retry stays possible. Every
 *  other status counts (queued / ringing / in-progress / completed /
 *  busy / canceled): a call that rang the shop, even a busy one,
 *  disturbed them once. */
export async function manualCallsToday(shopId: number, dhakaDateISO: string): Promise<number> {
  const row = await qOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM calls WHERE shop_id = $1 AND source = 'manual' AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = $2::date AND status NOT IN ('failed', 'no-answer')",
    [shopId, dhakaDateISO]
  );
  return row?.n ?? 0;
}

export async function updateCallStatus(sid: string, status: string, duration?: number): Promise<void> {
  if (duration !== undefined) {
    await exec("UPDATE calls SET status = $1, duration = $2 WHERE twilio_sid = $3", [status, duration, sid]);
  } else {
    await exec("UPDATE calls SET status = $1 WHERE twilio_sid = $2", [status, sid]);
  }
}

/** Set the conversation outcome (promise_locked, dispute, opted_out, …)
 *  without touching the telephony status. */
export async function setCallOutcome(id: number, outcome: string): Promise<void> {
  await exec("UPDATE calls SET outcome = $1 WHERE id = $2", [outcome, id]);
}

export async function appendCallTurn(id: number, role: string, content: string): Promise<void> {
  // Read-modify-write of the history JSON, with the row locked: the
  // bridge and the TwiML route can both append to one call, and
  // without the lock the second writer would overwrite the first's
  // turn (SQLite's writer lock used to hide this).
  await withTx(async (client) => {
    const call = await qOne<CallRow>("SELECT * FROM calls WHERE id = $1 FOR UPDATE", [id], client);
    if (!call) return;
    let history: { role: string; content: string }[] = [];
    try {
      history = JSON.parse(call.history);
      if (!Array.isArray(history)) history = [];
    } catch {
      history = [];
    }
    history.push({ role, content });
    await client.query("UPDATE calls SET history = $1 WHERE id = $2", [JSON.stringify(history), id]);
  });
}

export async function getCallHistory(id: number): Promise<{ role: string; content: string }[]> {
  const call = await getCall(id);
  if (!call) return [];
  try {
    const history = JSON.parse(call.history);
    return Array.isArray(history) ? history : [];
  } catch {
    return [];
  }
}

export async function bumpCallNoInput(id: number): Promise<number> {
  const res = await exec(
    "UPDATE calls SET no_input = no_input + 1 WHERE id = $1 RETURNING no_input",
    [id]
  );
  return res.rows[0] ? Number(res.rows[0].no_input) : 0;
}

// --- Staff accounts + sessions (v0.10.0, item C) ---

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: string; // admin | staff
  // v0.11.16, tenant isolation (review P0): the ONE distributor this
  // account belongs to. The admin is scoped like any staff account —
  // a distributor's owner sees only their own distributor's data, never
  // another distributor's. Rows written before the column existed read
  // as distributor 1 (the column default); see getSessionUser.
  distributor_id: number;
  password_changed_at: string | null;
  active: number; // 1 = enabled, 0 = disabled
  // v0.21.0, self-serve registration: platform-wide powers (workspace
  // list, approve, suspend) sit behind this flag — the 'admin' role
  // alone is scoped to the account's own distributor. Granted only
  // to pre-existing admins (migration 0011) and the bootstrap admin.
  is_platform_admin: number; // 1 = platform admin
  display_name: string | null;
  created_at: string;
}

/** The user as the API and UI may see them — never the password hash. */
export function toPublicUser(u: UserRow): {
  id: number;
  username: string;
  name: string;
  role: string;
  distributorId: number;
  active: boolean;
  isPlatformAdmin: boolean;
  passwordChanged: boolean;
  created_at: string;
} {
  return {
    id: u.id,
    username: u.username,
    name: u.display_name ?? "",
    role: u.role,
    distributorId: u.distributor_id ?? 1,
    active: u.active === 1,
    isPlatformAdmin: u.is_platform_admin === 1,
    passwordChanged: u.password_changed_at !== null,
    created_at: u.created_at,
  };
}

export async function createUser(username: string, passwordHash: string, role: string, distributorId = 1): Promise<number> {
  const res = await exec(
    "INSERT INTO users (username, password_hash, role, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [username, passwordHash, role, distributorId]
  );
  return Number(res.rows[0].id);
}

/** Move a staff account to another distributor (admin action). The
 *  account's sessions keep working, but from the next request the user
 *  sees only the new distributor's data. */
export async function setUserDistributor(id: number, distributorId: number): Promise<void> {
  await exec("UPDATE users SET distributor_id = $1 WHERE id = $2", [distributorId, id]);
}

export async function getUserByUsername(username: string): Promise<UserRow | null> {
  const row = await qOne<UserRow>("SELECT * FROM users WHERE username = $1", [username]);
  return row ?? null;
}

export async function getUserById(id: number): Promise<UserRow | null> {
  const row = await qOne<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
  return row ?? null;
}

export async function listUsers(distributorId?: number): Promise<UserRow[]> {
  // v0.11.16, tenant isolation (review P0): an admin sees only their
  // own distributor's accounts. No argument keeps the old global read
  // — used only by server internals (auth's usersExist check) and
  // tests; every staff-facing route/page must pass the session user's
  // distributor id.
  if (distributorId === undefined) {
    return q<UserRow>("SELECT * FROM users ORDER BY id");
  }
  return q<UserRow>("SELECT * FROM users WHERE distributor_id = $1 ORDER BY id", [distributorId]);
}

export async function setUserActive(id: number, active: boolean): Promise<void> {
  await exec("UPDATE users SET active = $1 WHERE id = $2", [active, id]);
}

/** Disable one account unless it is the workspace's only active
 *  admin. Atomic: the distributor row lock serialises concurrent
 *  disables, so two admins cannot disable each other at the same
 *  moment and leave nobody able to manage accounts. Returns false
 *  when the sole-admin guard refused (nothing changed). */
export async function disableUserIfNotSoleAdmin(id: number, distributorId: number): Promise<boolean> {
  return withTx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`users:${distributorId}`]);
    const target = (await client.query(
      "SELECT role, active FROM users WHERE id = $1 AND distributor_id = $2 FOR UPDATE",
      [id, distributorId])).rows[0];
    if (!target) return false;
    if (target.role === "admin" && target.active) {
      const admins = (await client.query(
        "SELECT count(*)::int AS n FROM users WHERE distributor_id = $1 AND role = 'admin' AND active",
        [distributorId])).rows[0];
      if (Number(admins?.n ?? 0) <= 1) return false;
    }
    await client.query("UPDATE users SET active = false WHERE id = $1", [id]);
    return true;
  });
}

export async function setUserPassword(id: number, hash: string, changedAt: string): Promise<void> {
  await exec("UPDATE users SET password_hash = $1, password_changed_at = $2 WHERE id = $3", [hash, changedAt, id]);
}

export interface SessionRow {
  id: number;
  user_id: number;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

export async function createSession(userId: number, tokenHash: string, expiresAt: string): Promise<number> {
  const res = await exec(
    "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3) RETURNING id",
    [userId, tokenHash, expiresAt]
  );
  return Number(res.rows[0].id);
}

export async function getSessionByTokenHash(tokenHash: string): Promise<SessionRow | null> {
  const row = await qOne<SessionRow>("SELECT * FROM sessions WHERE token_hash = $1", [tokenHash]);
  return row ?? null;
}

export async function deleteSession(tokenHash: string): Promise<void> {
  await exec("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
}

/** v0.21.2 (final audit B11): end every OTHER session of a user — used when
 *  the password changes, so a stolen session does not outlive it. */
export async function deleteOtherSessionsForUser(userId: number, keepTokenHash: string | null): Promise<void> {
  await exec("DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR token_hash <> $2)", [userId, keepTokenHash]);
}

export async function deleteSessionsForUser(userId: number): Promise<void> {
  await exec("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

// --- Login throttling (v0.10.1, security fix 3; per-IP in v0.21.3) -----
// 5 consecutive failed sign-ins lock the (username, client IP) pair for
// 15 minutes; a successful sign-in clears that pair's record. Failures
// for unknown or disabled usernames are counted too (v0.21.2, B9), so
// the lock cannot be used to probe which accounts exist. The failure
// count restarts from 1 after an expired lock. While locked, further failures do NOT
// extend the deadline, so an attacker cannot hold a pair locked
// forever by failing forever.
//
// v0.21.3 (R1): the counter used to be keyed by username alone, so
// anyone who knew a username could lock the real user out from
// anywhere. It is now keyed by (username, client IP) — the IP from the
// trusted proxy hop (lib/client-ip.ts) — so an attacker locks only
// their own address. When the address cannot be known ('' — no trusted
// proxy), all attempts share the '' bucket and behaviour matches the
// old per-username lock. An address that currently has
// MAX_LOCKED_USERNAMES_PER_IP different usernames locked is refused
// outright, so spraying many accounts from one address still stops
// even though each pair locks separately.
export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_LOCK_MINUTES = 15;
export const MAX_LOCKED_USERNAMES_PER_IP = 3;

export interface LoginAttemptRow {
  username: string;
  client_ip: string;
  failures: number;
  locked_until: string | null;
  updated_at: string;
}

export async function getLoginAttempt(username: string, clientIp = ""): Promise<LoginAttemptRow | null> {
  const row = await qOne<LoginAttemptRow>(
    "SELECT * FROM login_attempts WHERE username = $1 AND client_ip = $2",
    [username, clientIp]
  );
  return row ?? null;
}

export async function isLoginLocked(username: string, clientIp = ""): Promise<boolean> {
  const row = await getLoginAttempt(username, clientIp);
  // An expired lock is restarted inside reserveLoginAttempt's upsert; a
  // DELETE here could erase a reservation made a moment ago (v0.28.0).
  if (row?.locked_until && new Date(row.locked_until).getTime() > Date.now()) return true;
  if (!clientIp) return false;
  // Spray guard: one address with several usernames currently locked
  // is refused for every username until those locks expire.
  const spray = await qOne<{ locked_usernames: number }>(
    `SELECT COUNT(DISTINCT username)::int AS locked_usernames FROM login_attempts
     WHERE client_ip = $1 AND locked_until > now()`,
    [clientIp]
  );
  return (spray?.locked_usernames ?? 0) >= MAX_LOCKED_USERNAMES_PER_IP;
}

/** v0.28.0 (AUTH-2): count one attempt BEFORE its password is checked.
 *  One atomic upsert, so guesses sent in parallel each get their own
 *  number; the old read-then-write let a burst of 60 count as one. The
 *  caller deletes the row (resetLoginFailures) when the password is right.
 *  `refused` = over the limit, do not check the password at all;
 *  `last` = the 5th attempt: a wrong password now answers "locked". */
export async function reserveLoginAttempt(username: string, clientIp = ""): Promise<{ refused: boolean; last: boolean }> {
  const { rows } = await exec(
    `INSERT INTO login_attempts AS a (username, client_ip, failures, locked_until, updated_at)
     VALUES ($1, $2, 1, NULL, now())
     ON CONFLICT(username, client_ip) DO UPDATE SET
       failures = CASE WHEN a.locked_until <= now() THEN 1 ELSE a.failures + 1 END,
       locked_until = CASE WHEN a.locked_until <= now() THEN NULL
                           WHEN a.locked_until IS NOT NULL THEN a.locked_until
                           WHEN a.failures + 1 >= $3 THEN now() + make_interval(mins => $4)
                           ELSE NULL END,
       updated_at = now()
     RETURNING failures`,
    [username, clientIp, MAX_LOGIN_FAILURES, LOGIN_LOCK_MINUTES]
  );
  const failures = Number(rows[0].failures);
  // Opportunistic cleanup: counters untouched for a day (including rows
  // created for unknown usernames) carry no signal and must not
  // accumulate forever. Active locks are never touched.
  await exec(
    `DELETE FROM login_attempts
     WHERE updated_at < now() - interval '1 day'
       AND (locked_until IS NULL OR locked_until <= now())`
  );
  return { refused: failures > MAX_LOGIN_FAILURES, last: failures === MAX_LOGIN_FAILURES };
}

export async function resetLoginFailures(username: string, clientIp = ""): Promise<void> {
  await exec("DELETE FROM login_attempts WHERE username = $1 AND client_ip = $2", [username, clientIp]);
}

// --- Retailer one-time links + sessions (v0.11.0, Phase 1 item 1b) -----
// Only SHA-256 hashes of tokens are stored; the raw token is never in
// the database. A link row is consumed by a conditional UPDATE
// (used_at IS NULL and not expired) — the affected-row count is the
// single-use proof, so two simultaneous opens of one link consume it
// exactly once.

export interface RetailerLinkRow {
  id: number;
  shop_id: number;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export async function createRetailerLink(shopId: number, tokenHash: string, expiresAt: string): Promise<number> {
  const res = await exec(
    "INSERT INTO retailer_links (shop_id, token_hash, expires_at) VALUES ($1, $2, $3) RETURNING id",
    [shopId, tokenHash, expiresAt]
  );
  return Number(res.rows[0].id);
}

export async function getRetailerLinkByTokenHash(tokenHash: string): Promise<RetailerLinkRow | null> {
  const row = await qOne<RetailerLinkRow>("SELECT * FROM retailer_links WHERE token_hash = $1", [tokenHash]);
  return row ?? null;
}

/** Mark a link used, only if it is still unused and unexpired.
 *  Returns true exactly when this call consumed it. */
export async function consumeRetailerLink(id: number): Promise<boolean> {
  const res = await exec(
    "UPDATE retailer_links SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now()",
    [id]
  );
  return (res.rowCount ?? 0) === 1;
}

export interface RetailerSessionRow {
  id: number;
  shop_id: number;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

export async function createRetailerSession(shopId: number, tokenHash: string, expiresAt: string): Promise<number> {
  const res = await exec(
    "INSERT INTO retailer_sessions (shop_id, token_hash, expires_at) VALUES ($1, $2, $3) RETURNING id",
    [shopId, tokenHash, expiresAt]
  );
  return Number(res.rows[0].id);
}

export async function getRetailerSessionByTokenHash(tokenHash: string): Promise<RetailerSessionRow | null> {
  const row = await qOne<RetailerSessionRow>("SELECT * FROM retailer_sessions WHERE token_hash = $1", [tokenHash]);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await exec("DELETE FROM retailer_sessions WHERE token_hash = $1", [tokenHash]);
    return null;
  }
  return row;
}

export async function deleteRetailerSession(tokenHash: string): Promise<void> {
  await exec("DELETE FROM retailer_sessions WHERE token_hash = $1", [tokenHash]);
}

export async function previewSimulation(tenant:number,invoiceId:number,mode:string,key:string) {
  return withTx(async client=>{
    if (process.env.DUEMATE_DEMO_DATASET!=="true" || !(await client.query("SELECT disposable FROM dataset_settings")).rows[0].disposable)
      return {status:403,error:"Simulation requires a disposable sample dataset"};
    const invoice=await qOne<InvoiceRow>("SELECT i.* FROM invoices i JOIN shops s ON s.id=i.shop_id WHERE i.id=$1 AND s.distributor_id=$2 FOR UPDATE OF i",[invoiceId,tenant],client);
    if(!invoice) return {status:404,error:"Invoice not found"};
    const prior=await qOne<{id:number;mode:string;amount:number}>("SELECT * FROM simulation_previews WHERE invoice_id=$1 AND command_key=$2",[invoiceId,key],client);
    if(prior && prior.mode!==mode) return {status:409,error:"Request key already used"};
    if(!prior && invoice.status!=="OPEN") return {status:409,error:"Invoice is closed or under review"};
    const amount=prior?.amount??netFace(invoice)-await paidTotalForInvoiceTx(client,invoiceId);
    const id=prior?.id??(await client.query("INSERT INTO simulation_previews(invoice_id,command_key,mode,amount) VALUES($1,$2,$3,$4) RETURNING id",[invoiceId,key,mode,amount])).rows[0].id;
    return {status:200,id,amount,outcome:mode==="wrong"?"unmatched":"simulated_match",message:"Sample preview recorded. Your invoice balance is unchanged."};
  });
}
export async function confirmCurrentBalance(shopId:number,invoiceId:number,amount:number,version:number,note:string) {
  return withTx(async client=>{
    const invoice=await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id=$1 AND shop_id=$2 FOR UPDATE",[invoiceId,shopId],client);
    if(!invoice) return {status:404,error:"Invoice not found"};
    const remaining=netFace(invoice)-await paidTotalForInvoiceTx(client,invoiceId);
    if ((await client.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0]?.historical_hold)
      return {status:409,error:"Historical payment review is pending",nextAction:"review"};
    if(invoice.status==="SETTLED") return {status:409,error:"Invoice is settled",nextAction:"review"};
    if(invoice.status!=="OPEN" || version!==invoice.balance_version || amount!==remaining)
      return {status:409,remaining,error:"Review the current balance or open a dispute",nextAction:"review"};
    const row=await client.query(`INSERT INTO confirmations(invoice_id,amount,note,balance_version) VALUES($1,$2,$3,$4)
      ON CONFLICT(invoice_id,balance_version) WHERE balance_version IS NOT NULL DO UPDATE SET amount=confirmations.amount RETURNING id`,[invoiceId,amount,note,version]);
    return {status:201,id:row.rows[0].id,invoiceId,amount,message:"Outstanding balance confirmed"};
  });
}

export async function reverseAllocation(tenant:number,owner:number,paymentId:number,reason:string) {
  return withTx(async c=>{
    const payment=await qOne<PaymentRow>(`SELECT p.* FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id
      WHERE p.id=$1 AND s.distributor_id=$2 FOR UPDATE OF p`,[paymentId,tenant],c);
    if(!payment?.invoice_id) return {status:404,error:"Allocation not found"};
    if(payment.source==="HISTORICAL_ALLOCATION") return {status:409,error:"Reverse this allocation through its historical review case"};
    const prior=(await c.query("SELECT reason FROM allocation_reversals WHERE payment_id=$1",[paymentId])).rows[0];
    if(prior) return prior.reason===reason?{status:200,reversed:true}:{status:409,error:"Reversal already recorded"};
    if(!payment.matched || !(await c.query("SELECT id FROM allocated_payments WHERE id=$1",[paymentId])).rowCount) return {status:409,error:"No verified allocation to reverse"};
    await c.query("SELECT id FROM invoices WHERE id=$1 FOR UPDATE",[payment.invoice_id]);
    await c.query("INSERT INTO allocation_reversals(payment_id,actor,reason,original_amount,created_at) VALUES($1,$2,$3,$4,clock_timestamp())",[paymentId,owner,reason,payment.amount]);
    await c.query("UPDATE payments SET matched=false WHERE id=$1",[paymentId]);
    await c.query("UPDATE invoices SET status='ALLOCATION_REVIEW' WHERE id=$1 AND status IN ('OPEN','SETTLED')",[payment.invoice_id]);
    await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'allocation reversed',$3)",[payment.invoice_id,String(owner),JSON.stringify({paymentId,amount:payment.amount,reason})]);
    return {status:200,reversed:true};
  });
}
/** v0.28.0 (FIN-1): everything of one cash receipt that sits on bills now:
 *  its split lines, plus lines an owner review re-applied from them
 *  (before v0.28.0 those were not linked to the receipt). */
async function receiptAllocatedTx(c: DbClient, receiptId: number): Promise<number> {
  return Number((await c.query(`WITH RECURSIVE line(id) AS (
      SELECT allocation_payment_id FROM cash_assignments WHERE payment_id=$1 AND allocation_payment_id IS NOT NULL
      UNION SELECT a.new_payment FROM allocation_reviews a JOIN line l ON l.id=a.original_payment WHERE a.new_payment IS NOT NULL)
    SELECT coalesce(sum(p.amount),0)::bigint AS total FROM line l JOIN payments p ON p.id=l.id WHERE p.matched`,[receiptId])).rows[0].total);
}
/** The owner's word on reversed cash the review did not re-apply (FIN-8). */
export type RemainderChoice = "received" | "not_received";
export async function reviewReversal(tenant:number,owner:number,paymentId:number,amount:number,reason:string,remainder?:RemainderChoice) {
  if(!Number.isSafeInteger(amount)||amount<0||reason.trim().length<4||reason.length>500)return {status:400,error:"Enter a whole taka amount and a supporting reason"};
  if(remainder!==undefined&&remainder!=="received"&&remainder!=="not_received")return {status:400,error:"Say whether the unused amount was received or not received"};
  return withTx(async c=>{
    const row=(await c.query(`SELECT p.id,p.invoice_id,p.source,p.environment,p.matched_at,p.paid_at::text AS paid_at,i.shop_id,r.original_amount
      FROM allocation_reversals r JOIN payments p ON p.id=r.payment_id JOIN invoices i ON i.id=p.invoice_id
      JOIN shops s ON s.id=i.shop_id WHERE p.id=$1 AND s.distributor_id=$2 FOR UPDATE OF r`,[paymentId,tenant])).rows[0];
    if(!row)return {status:404,error:"Reversal unavailable"};
    if(row.source==="HISTORICAL_ALLOCATION")return {status:409,error:"Use the historical review case"};
    if(!row.matched_at)return {status:409,error:"This cash was rejected while pending — it was never allocated, so there is no allocation to review"};
    const prior=(await c.query("SELECT applied,reason,remainder_choice,remainder_payment FROM allocation_reviews WHERE original_payment=$1",[paymentId])).rows[0];
    if(prior)return prior.applied===amount && prior.reason===reason && (remainder===undefined || prior.remainder_choice===remainder)?{status:200,...(prior.remainder_payment?{unallocatedPaymentId:prior.remainder_payment}:{})}:{status:409,error:"This reversal already has a final owner decision"};
    // v0.28.0: where this money first came from — the receipt it was split
    // from, if any, and the source it was received by.
    const origin=(await c.query(`WITH RECURSIVE back(id,depth) AS (SELECT $1::int,0
        UNION ALL SELECT a.original_payment,b.depth+1 FROM back b JOIN allocation_reviews a ON a.new_payment=b.id)
      SELECT p.source,(SELECT ca.payment_id FROM back b2 JOIN cash_assignments ca ON ca.allocation_payment_id=b2.id ORDER BY b2.depth LIMIT 1) AS receipt
      FROM back b JOIN payments p ON p.id=b.id ORDER BY b.depth DESC LIMIT 1`,[paymentId])).rows[0];
    // FIN-1: the receipt is locked before the bill, as the split path does.
    const receipt=origin.receipt?(await c.query("SELECT id,amount FROM payments WHERE id=$1 FOR UPDATE",[origin.receipt])).rows[0]:null;
    await c.query("SELECT id FROM invoices WHERE id=$1 FOR UPDATE",[row.invoice_id]);
    const state=(await c.query("SELECT * FROM invoice_financial_state WHERE id=$1",[row.invoice_id])).rows[0];
    // v0.23.5: a pending reversal review is completable whatever hold
    // the invoice is under (DISPUTED / DELIVERY_REVIEW / RETAILER_HOLD /
    // historical). Requiring ALLOCATION_REVIEW stranded reviews forever
    // when the reversal landed on an already-held invoice. The review
    // only drives the status when the invoice is in ALLOCATION_REVIEW
    // (or OPEN); other holds keep their status.
    if(amount>row.original_amount||amount>Number(state.accounting_remainder))return {status:409,error:"Amount exceeds the reversed payment or remaining invoice balance"};
    const unused=Number(row.original_amount)-amount;
    if(receipt && amount){
      const free=Number(receipt.amount)-await receiptAllocatedTx(c,receipt.id);
      if(amount>free)return {status:409,error:`This line came from cash receipt #${receipt.id}, and only ${formatTaka(Math.max(0,free))} of that receipt is still unallocated. The rest is already on other bills.`};
    }
    if(receipt && unused && remainder==="not_received")
      return {status:409,error:`This line came from cash receipt #${receipt.id}. The unused amount goes back to that receipt as unallocated cash, so it cannot be marked not received here.`};
    if(!receipt && unused && remainder==="received" && origin.source!=="CASH")
      return {status:409,error:"Only cash can be kept as unallocated cash. Review this provider payment without that choice."};
    let posting=null;
    if(amount){
      // v0.28.0 (FIN-11): the money keeps the day it was received.
      posting=(await c.query("INSERT INTO payments(invoice_id,amount,matched,source,environment,reference,paid_at) VALUES($1,$2,true,'REVIEW_ALLOCATION',$3,$4,$5) RETURNING id",[row.invoice_id,amount,row.environment,"Owner review of allocation #"+paymentId,row.paid_at])).rows[0].id;
      if(receipt) await c.query(`INSERT INTO cash_assignments
        (payment_id,invoice_id,shop_id,actor_id,amount,prior_version,remaining,reason,allocation_payment_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[receipt.id,row.invoice_id,row.shop_id,owner,amount,state.balance_version,
          Number(state.accounting_remainder)-amount,("Owner review: "+reason).slice(0,300),posting]);
      await issueEvidence(c,"payment",row.invoice_id,posting,amount,dhakaTodayISO(),"owner-reviewed allocation");
    }
    // v0.28.0 (FIN-8): only an explicit 'received' creates the unallocated
    // receipt — a zero review is also how false cash is recorded. A split
    // line needs none: its unused part is already back on its receipt.
    let kept:number|null=null;
    if(unused && remainder==="received" && !receipt)
      kept=(await c.query("INSERT INTO payments(shop_id,amount,matched,source,environment,reference,paid_at,idempotency_key) VALUES($1,$2,true,'CASH',$3,$4,$5,$6) RETURNING id",
        [row.shop_id,unused,row.environment,"Kept unallocated after owner review of payment #"+paymentId,row.paid_at,"review-remainder:"+paymentId])).rows[0].id;
    await c.query("INSERT INTO allocation_reviews(original_payment,owner_id,reason,applied,new_payment,remainder_choice,remainder_payment) VALUES($1,$2,$3,$4,$5,$6,$7)",[paymentId,owner,reason,amount,posting,remainder??null,kept]);
    await recheckKeptPromisesTx(c,row.invoice_id,String(owner));
    const pending=await c.query(`SELECT 1 FROM allocation_reversals r JOIN payments p ON p.id=r.payment_id
      WHERE p.invoice_id=$1 AND p.source<>'HISTORICAL_ALLOCATION' AND p.matched_at IS NOT NULL
        AND NOT EXISTS(SELECT FROM allocation_reviews a WHERE a.original_payment=r.payment_id)`,[row.invoice_id]);
    if(!pending.rowCount && ["ALLOCATION_REVIEW","OPEN"].includes(state.status)){
      if(Number(state.accounting_remainder)===amount)await settleInvoiceTx(c,row.invoice_id);
      else { await c.query("UPDATE invoices SET status='OPEN',balance_version=balance_version+1 WHERE id=$1 AND status='ALLOCATION_REVIEW'",[row.invoice_id]); await closeFulfilledPromisesTx(c,row.invoice_id); }
    }
    await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'allocation reviewed',$3)",[row.invoice_id,String(owner),JSON.stringify({paymentId,amount,reason,...(remainder?{remainder,unused}:{}),...(kept?{unallocatedPaymentId:kept}:{})})]);
    return {status:200,...(kept?{unallocatedPaymentId:kept}:{})};
  });
}
/** Owner reject/void of PENDING (unconfirmed) cash (v0.23.5). A pending
 *  invoice-linked cash record larger than the balance — or on an invoice
 *  since settled/held — could never be confirmed and blocked every
 *  later allocation (pending_declarations gate) with no exit. Rejecting
 *  records an audited allocation_reversals row (actor + reason): the
 *  payment leaves every pending list/total, can never be confirmed,
 *  and the record itself is preserved. Idempotent for the same reason. */
export async function rejectPendingCash(tenant:number,owner:number,paymentId:number,reason:string) {
  if(reason.trim().length<4||reason.length>500)return {status:400,error:"Enter a reason (4–500 characters) for rejecting this cash"};
  return withTx(async c=>{
    const payment=await qOne<PaymentRow>(`SELECT p.* FROM payments p
      LEFT JOIN invoices i ON i.id=p.invoice_id LEFT JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
      WHERE p.id=$1 AND s.distributor_id=$2 FOR UPDATE OF p`,[paymentId,tenant],c);
    if(!payment) return {status:404,error:"Pending cash not found"};
    const prior=(await c.query("SELECT reason FROM allocation_reversals WHERE payment_id=$1",[paymentId])).rows[0];
    if(prior) return prior.reason===reason?{status:200,rejected:true,duplicate:true}:{status:409,error:"This cash was already rejected or reversed"};
    if(payment.source!=="CASH"||payment.matched) return {status:409,error:"Only pending (unconfirmed) cash can be rejected — confirmed money is reversed through allocation review"};
    await c.query("INSERT INTO allocation_reversals(payment_id,actor,reason,original_amount,created_at) VALUES($1,$2,$3,$4,clock_timestamp())",[paymentId,owner,reason,payment.amount]);
    if(payment.invoice_id) await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'pending cash rejected',$3)",
      [payment.invoice_id,String(owner),JSON.stringify({paymentId,amount:payment.amount,reason})]);
    return {status:200,rejected:true};
  });
}
export async function recentEvidence(distributorId:number,shopId?:number) {
  return q<{code:string;kind:string;amount:number;invoice_number:string;provenance:string;environment:string;reversed:boolean;effective_date:string;current_date:string|null;issued_at:string}>(`SELECT EXISTS(SELECT FROM allocation_reversals r WHERE r.payment_id=e.payment_id) AS reversed,e.code,e.kind,e.amount,e.effective_date::text AS effective_date,pr.promised_date::text AS current_date,e.issued_at,e.provenance,e.environment,i.number AS invoice_number
    FROM agreement_evidence e JOIN invoices i ON i.id=e.invoice_id JOIN shops s ON s.id=i.shop_id LEFT JOIN promises pr ON pr.id=e.promise_id
    WHERE s.distributor_id=$1 AND ($2::int IS NULL OR s.id=$2) ORDER BY e.issued_at DESC LIMIT 50`,[distributorId,shopId??null]);
}

export async function invoicePaidTotals(tenant:number) {
  const rows=await q<{id:number;paid:number}>(`SELECT i.id,coalesce(sum(a.amount),0) AS paid FROM shops s JOIN invoices i ON i.shop_id=s.id
    LEFT JOIN allocated_payments a ON a.invoice_id=i.id WHERE s.distributor_id=$1 GROUP BY i.id`,[tenant]);
  return new Map(rows.map(r=>[r.id,r.paid]));
}
export async function tenantPromise(id:number,tenant:number) {
  if (notAnId(id)) return undefined;
  return qOne<PromiseRow>(`SELECT p.*,i.number AS invoice_number,i.shop_id FROM promises p JOIN invoices i ON i.id=p.invoice_id
    JOIN shops s ON s.id=i.shop_id WHERE p.id=$1 AND s.distributor_id=$2`,[id,tenant]);
}

export async function permissionForShop(shopId:number) {return qOne<PermissionRow>("SELECT * FROM shop_permissions WHERE shop_id=$1",[shopId]);}

// --- Self-serve registration + workspaces (v0.21.0) ----------------------
// A distributor is a workspace. Self-registered workspaces start in
// 'trial' (30 days, trial limits, AI calling + bKash links locked
// until the platform admin approves); approval lifts the limits and
// unlocks the gated powers; suspension blocks sign-in. Every helper
// here is scoped by distributor id except the platform list, which
// only the platform-admin route may call.

/** One workspace row, or null. */
export async function getWorkspace(distributorId: number): Promise<DistributorRow | null> {
  const row = await qOne<DistributorRow>("SELECT * FROM distributors WHERE id = $1", [distributorId]);
  return row ?? null;
}

/** Workspace id + status for a shop (retailer-side gate checks). */
export async function shopWorkspace(shopId: number): Promise<{ distributor_id: number; status: string } | null> {
  return (await qOne<{ distributor_id: number; status: string }>(
    `SELECT s.distributor_id, coalesce(d.status,'approved') AS status
     FROM shops s LEFT JOIN distributors d ON d.id = s.distributor_id WHERE s.id = $1`,
    [shopId])) ?? null;
}

/** Create a trial workspace + its owner account + the recorded
 *  terms/privacy consent in ONE transaction — a failure anywhere
 *  leaves no half-registered workspace behind. The owner chose their
 *  password at signup, so password_changed_at is set (no forced
 *  change). The auto-call settings row starts at the table defaults
 *  (auto-call OFF) like every other distributor. Throws on a
 *  duplicate username (23505) — the route checks first for a clear
 *  message; this is the race backstop. */
export async function createWorkspaceWithOwner(input: {
  businessName: string;
  ownerName: string;
  mobile: string;
  passwordHash: string;
  consentVersion: string;
  trialEndsAt: string;
}): Promise<{ distributorId: number; userId: number }> {
  return withTx(async (client) => {
    const dist = await client.query(
      `INSERT INTO distributors (name, status, owner_name, owner_mobile, trial_ends_at)
       VALUES ($1, 'trial', $2, $3, $4) RETURNING id`,
      [input.businessName, input.ownerName, input.mobile, input.trialEndsAt]
    );
    const distributorId = Number(dist.rows[0].id);
    const user = await client.query(
      `INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at, display_name)
       VALUES ($1, $2, 'admin', $3, now(), $4) RETURNING id`,
      [input.mobile, input.passwordHash, distributorId, input.ownerName]
    );
    const userId = Number(user.rows[0].id);
    await client.query(
      `INSERT INTO workspace_consents (distributor_id, user_id, consent_version, channel)
       VALUES ($1, $2, $3, 'signup')`,
      [distributorId, userId, input.consentVersion]
    );
    await client.query(
      "INSERT INTO auto_call_settings (distributor_id) VALUES ($1) ON CONFLICT (distributor_id) DO NOTHING",
      [distributorId]
    );
    return { distributorId, userId };
  });
}

/** The recorded signup consent for a workspace, if any. */
export async function getWorkspaceConsent(
  distributorId: number
): Promise<{ consent_version: string; channel: string; granted_at: string } | null> {
  const row = await qOne<{ consent_version: string; channel: string; granted_at: string }>(
    "SELECT consent_version, channel, granted_at FROM workspace_consents WHERE distributor_id = $1 ORDER BY id LIMIT 1",
    [distributorId]
  );
  return row ?? null;
}

/** Signup attempts in the last hour, counted per IP and per mobile —
 *  the rate-limit check runs BEFORE recording the new attempt. */
export async function countRecentSignupAttempts(
  ip: string,
  mobile: string
): Promise<{ byIp: number; byMobile: number }> {
  const row = await qOne<{ by_ip: number; by_mobile: number }>(
    `SELECT
       COUNT(*) FILTER (WHERE ip = $1 AND ip <> '') AS by_ip,
       COUNT(*) FILTER (WHERE mobile = $2 AND mobile <> '') AS by_mobile
     FROM signup_attempts
     WHERE created_at > now() - interval '1 hour' AND (ip = $1 OR mobile = $2)`,
    [ip, mobile]
  );
  return { byIp: Number(row?.by_ip ?? 0), byMobile: Number(row?.by_mobile ?? 0) };
}

export async function recordSignupAttempt(ip: string, mobile: string): Promise<void> {
  await exec("INSERT INTO signup_attempts (ip, mobile) VALUES ($1, $2)", [ip, mobile]);
  await exec("DELETE FROM signup_attempts WHERE created_at < now() - interval '1 day'");
}

export interface SignupLimits {
  perIpHour: number;
  perMobileHour: number;
  globalHour: number;
}

/** v0.21.1 — admit a signup attempt ATOMICALLY. The v0.21.0 route counted
 *  attempts and then inserted the new one as two separate statements, so
 *  N simultaneous requests all saw the same count and all passed. Here the
 *  count and the insert run in one transaction under a transaction-scoped
 *  advisory lock, so concurrent attempts are serialised: exactly
 *  `perIpHour` attempts from one address can ever be admitted per hour.
 *  The global cap bounds abuse when the client address is unknown ('' —
 *  no trusted proxy) or rotates. Returns which cap refused, or null. */
export async function admitSignupAttempt(
  ip: string,
  mobile: string,
  limits: SignupLimits
): Promise<null | "ip" | "mobile" | "global"> {
  return withTx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('duemate:signup_attempts'))");
    const row = (
      await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE ip = $1 AND ip <> '') AS by_ip,
           COUNT(*) FILTER (WHERE mobile = $2 AND mobile <> '') AS by_mobile,
           COUNT(*) AS total
         FROM signup_attempts WHERE created_at > now() - interval '1 hour'`,
        [ip, mobile]
      )
    ).rows[0];
    if (Number(row.by_ip) >= limits.perIpHour) return "ip";
    if (Number(row.by_mobile) >= limits.perMobileHour) return "mobile";
    if (Number(row.total) >= limits.globalHour) return "global";
    await client.query("INSERT INTO signup_attempts (ip, mobile) VALUES ($1, $2)", [ip, mobile]);
    await client.query("DELETE FROM signup_attempts WHERE created_at < now() - interval '1 day'");
    return null;
  });
}

export async function countShopsForDistributor(distributorId: number): Promise<number> {
  const row = await qOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM shops WHERE distributor_id = $1",
    [distributorId]
  );
  return Number(row?.n ?? 0);
}

export async function countInvoicesForDistributor(distributorId: number): Promise<number> {
  const row = await qOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM invoices i JOIN shops s ON s.id = i.shop_id
     WHERE s.distributor_id = $1`,
    [distributorId]
  );
  return Number(row?.n ?? 0);
}

export async function countUsersForDistributor(distributorId: number): Promise<number> {
  const row = await qOne<{ n: number }>(
    "SELECT COUNT(*) AS n FROM users WHERE distributor_id = $1",
    [distributorId]
  );
  return Number(row?.n ?? 0);
}

/** AI calls recorded for a workspace in the current Dhaka calendar
 *  month — the trial call limit's counter. Counts recorded call
 *  attempts (manual + auto), the same rows the call log shows. */
export async function countCallsThisMonth(distributorId: number): Promise<number> {
  const row = await qOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM calls c JOIN shops s ON s.id = c.shop_id
     WHERE s.distributor_id = $1
       AND date_trunc('month', c.created_at AT TIME ZONE 'Asia/Dhaka')
         = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')`,
    [distributorId]
  );
  return Number(row?.n ?? 0);
}

export interface PlatformWorkspaceRow extends DistributorRow {
  shop_count: number;
  invoice_count: number;
  user_count: number;
}

/** Every workspace with its size — PLATFORM ADMIN ONLY. The route
 *  enforces the flag; nothing tenant-scoped may call this. */
export async function listWorkspacesForPlatform(): Promise<PlatformWorkspaceRow[]> {
  return q<PlatformWorkspaceRow>(
    `SELECT d.*,
       (SELECT COUNT(*) FROM shops s WHERE s.distributor_id = d.id) AS shop_count,
       (SELECT COUNT(*) FROM invoices i JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = d.id) AS invoice_count,
       (SELECT COUNT(*) FROM users u WHERE u.distributor_id = d.id) AS user_count
     FROM distributors d ORDER BY d.id`
  );
}

export type WorkspaceAction = "approve" | "suspend" | "unsuspend" | "release_mobile";
export type VerificationMethod = "phone_callback" | "in_person" | "trade_document";

export class WorkspaceDecisionError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** v0.23.5: suspension reaches the retailer side too — live retailer
 *  sessions end and unused one-time links are revoked, so a suspended
 *  workspace's bills cannot be opened or acted on. v0.28.0 (AUTH-9): one
 *  helper, because the platform console's own path (decideWorkspace) had
 *  missed it and old links came back to life after an unsuspend. Partner
 *  keys and webhook delivery pause via their own checks (lib/partner.ts,
 *  lib/webhook-sender.ts) and resume on restore. */
async function endRetailerAccessTx(client: pg.PoolClient, distributorId: number): Promise<void> {
  await client.query(
    "DELETE FROM retailer_sessions WHERE shop_id IN (SELECT id FROM shops WHERE distributor_id = $1)",
    [distributorId]
  );
  await client.query(
    "UPDATE retailer_links SET used_at = now() WHERE used_at IS NULL AND shop_id IN (SELECT id FROM shops WHERE distributor_id = $1)",
    [distributorId]
  );
}

/** v0.21.1 — one audited platform decision on a workspace, in ONE
 *  transaction with the workspace row locked:
 *    approve        trial|suspended → approved. Requires a verification
 *                   record (method + note); stamps approved_at and
 *                   owner_mobile_verified_at.
 *    suspend        → suspended; deletes every live session of the
 *                   workspace's users in the same transaction.
 *    unsuspend      suspended → approved if it was ever approved, else trial.
 *    release_mobile only for a workspace that was NEVER approved and whose
 *                   owner number was never verified: the owner's sign-in
 *                   name moves aside to `released-<userId>-<mobile>`, the
 *                   workspace is suspended and its sessions end, so the
 *                   genuine holder of the number can register. Nothing is
 *                   deleted; the event records who did it and why.
 *  Every decision appends a workspace_status_events row; an approval also
 *  appends a workspace_verifications row. */
export async function decideWorkspace(input: {
  distributorId: number;
  actorUserId: number;
  action: WorkspaceAction;
  reason: string;
  verification?: { method: VerificationMethod; note: string } | null;
}): Promise<{ from: string; to: string }> {
  return withTx(async (client) => {
    const ws = (
      await client.query("SELECT * FROM distributors WHERE id = $1 FOR UPDATE", [input.distributorId])
    ).rows[0] as DistributorRow | undefined;
    if (!ws) throw new WorkspaceDecisionError("workspace not found", 404);
    const from = ws.status === "trial" || ws.status === "suspended" ? ws.status : "approved";
    let to: string;
    if (input.action === "approve") {
      if (!input.verification) {
        throw new WorkspaceDecisionError(
          "approval needs a verification record: how you confirmed the owner controls this business and number",
          400
        );
      }
      if (from === "approved") throw new WorkspaceDecisionError("workspace is already approved", 409);
      to = "approved";
      await client.query(
        `INSERT INTO workspace_verifications (distributor_id, verified_by, method, note) VALUES ($1, $2, $3, $4)`,
        [input.distributorId, input.actorUserId, input.verification.method, input.verification.note]
      );
      await client.query(
        `UPDATE distributors SET status = 'approved', approved_at = now(), suspended_at = NULL,
           owner_mobile_verified_at = now() WHERE id = $1`,
        [input.distributorId]
      );
    } else if (input.action === "suspend") {
      if (from === "suspended") throw new WorkspaceDecisionError("workspace is already suspended", 409);
      to = "suspended";
      await client.query("UPDATE distributors SET status = 'suspended', suspended_at = now() WHERE id = $1", [
        input.distributorId,
      ]);
      await client.query(
        "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE distributor_id = $1)",
        [input.distributorId]
      );
      await endRetailerAccessTx(client, input.distributorId);
    } else if (input.action === "unsuspend") {
      if (from !== "suspended") throw new WorkspaceDecisionError("workspace is not suspended", 409);
      to = ws.approved_at ? "approved" : "trial";
      await client.query("UPDATE distributors SET status = $2 WHERE id = $1", [input.distributorId, to]);
    } else {
      if (ws.approved_at || ws.owner_mobile_verified_at) {
        throw new WorkspaceDecisionError(
          "only a never-approved, unverified workspace can have its number released",
          409
        );
      }
      const owner = (
        await client.query(
          "SELECT id, username FROM users WHERE distributor_id = $1 AND username = $2 FOR UPDATE",
          [input.distributorId, ws.owner_mobile ?? ""]
        )
      ).rows[0] as { id: number; username: string } | undefined;
      if (!owner) throw new WorkspaceDecisionError("this workspace's number is not in use as a sign-in name", 409);
      to = "suspended";
      await client.query("UPDATE users SET username = $2 WHERE id = $1", [
        owner.id,
        `released-${owner.id}-${owner.username}`,
      ]);
      await client.query("UPDATE distributors SET status = 'suspended', suspended_at = now() WHERE id = $1", [
        input.distributorId,
      ]);
      await client.query(
        "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE distributor_id = $1)",
        [input.distributorId]
      );
      await endRetailerAccessTx(client, input.distributorId);
    }
    await client.query(
      `INSERT INTO workspace_status_events (distributor_id, actor_user_id, action, from_status, to_status, reason)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [input.distributorId, input.actorUserId, input.action, from, to, input.reason]
    );
    return { from, to };
  });
}

export interface WorkspaceEventRow {
  id: number;
  action: string;
  from_status: string;
  to_status: string;
  reason: string;
  actor_username: string | null;
  created_at: string;
}

/** The decision history of one workspace (platform admin only). */
export async function listWorkspaceEvents(distributorId: number): Promise<WorkspaceEventRow[]> {
  return q<WorkspaceEventRow>(
    `SELECT e.id, e.action, e.from_status, e.to_status, e.reason, u.username AS actor_username, e.created_at
     FROM workspace_status_events e LEFT JOIN users u ON u.id = e.actor_user_id
     WHERE e.distributor_id = $1 ORDER BY e.id`,
    [distributorId]
  );
}

/** Move a workspace between trial / approved / suspended WITHOUT an audit
 *  record. Kept for fixtures and scripts that seed state directly; the
 *  platform route uses decideWorkspace. */
export async function setWorkspaceStatus(
  distributorId: number,
  status: "trial" | "approved" | "suspended"
): Promise<boolean> {
  return withTx(async (client) => {
    const res = await client.query(
      `UPDATE distributors SET
         status = $2,
         approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE approved_at END,
         suspended_at = CASE WHEN $2 = 'suspended' THEN now()
                             WHEN $2 = 'approved' THEN NULL
                             ELSE suspended_at END
       WHERE id = $1`,
      [distributorId, status]
    );
    if ((res.rowCount ?? 0) !== 1) return false;
    if (status === "suspended") {
      await client.query(
        "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE distributor_id = $1)",
        [distributorId]
      );
      await endRetailerAccessTx(client, distributorId);
    }
    return true;
  });
}

/** The owner dismissed the onboarding checklist — recorded on the
 *  workspace so it stays dismissed for everyone in it. */
export async function dismissOnboarding(distributorId: number): Promise<void> {
  await exec(
    "UPDATE distributors SET onboarding_dismissed_at = now() WHERE id = $1 AND onboarding_dismissed_at IS NULL",
    [distributorId]
  );
}

// --- Staff invites (v0.21.0) ---------------------------------------------
// Single-use expiring links, the retailer-link pattern: only the
// SHA-256 of the token is stored, GET peeks without consuming (link
// previews must not burn the invite), the accept POST consumes it
// with a conditional UPDATE — exactly once, even under a double tap.

export interface StaffInviteRow {
  id: number;
  distributor_id: number;
  mobile: string;
  role: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_by: number;
  created_at: string;
}

export async function createStaffInvite(input: {
  distributorId: number;
  mobile: string;
  role: string;
  tokenHash: string;
  expiresAt: string;
  createdBy: number;
}): Promise<number> {
  const res = await exec(
    `INSERT INTO staff_invites (distributor_id, mobile, role, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.distributorId, input.mobile, input.role, input.tokenHash, input.expiresAt, input.createdBy]
  );
  return Number(res.rows[0].id);
}

export async function getStaffInviteByTokenHash(tokenHash: string): Promise<StaffInviteRow | null> {
  const row = await qOne<StaffInviteRow>("SELECT * FROM staff_invites WHERE token_hash = $1", [tokenHash]);
  return row ?? null;
}

/** Invites for one workspace, newest first — the owner's list. The
 *  token hash never leaves this layer; callers map to a public shape. */
export async function listStaffInvites(distributorId: number): Promise<StaffInviteRow[]> {
  return q<StaffInviteRow>(
    "SELECT * FROM staff_invites WHERE distributor_id = $1 ORDER BY id DESC LIMIT 50",
    [distributorId]
  );
}

/** Revoke a pending invite in the owner's own workspace. Returns
 *  true only when a still-unused invite was actually revoked. */
export async function revokeStaffInvite(id: number, distributorId: number): Promise<boolean> {
  const res = await exec(
    "UPDATE staff_invites SET used_at = now() WHERE id = $1 AND distributor_id = $2 AND used_at IS NULL",
    [id, distributorId]
  );
  return (res.rowCount ?? 0) === 1;
}

/** Accept an invite: consume it and create the account in ONE
 *  transaction, so a failed account insert never burns the invite
 *  and a consumed invite never exists without its account. Returns
 *  the new user id, or null when the invite is no longer usable
 *  (used, revoked or expired). Throws on duplicate username (23505)
 *  — the route checks first for a clear message. The invitee chose
 *  their password, so password_changed_at is set. */
export async function acceptStaffInvite(input: {
  inviteId: number;
  username: string;
  passwordHash: string;
  displayName: string;
}): Promise<number | null> {
  return withTx(async (client) => {
    const invite = await client.query(
      `UPDATE staff_invites SET used_at = now()
       WHERE id = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING distributor_id, role`,
      [input.inviteId]
    );
    if (invite.rowCount !== 1) return null;
    const { distributor_id, role } = invite.rows[0] as { distributor_id: number; role: string };
    const user = await client.query(
      `INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at, display_name)
       VALUES ($1, $2, $3, $4, now(), $5) RETURNING id`,
      [input.username, input.passwordHash, role, distributor_id, input.displayName]
    );
    return Number(user.rows[0].id);
  });
}

// ---------------------------------------------------------------------
// v0.22.0 — Credit notes (returns, damage, expiry, schemes, discounts).
// See migrations/0015_invoice_adjustments.js for the model. A credit note
// is never a payment: it lowers what is owed (credited_total) only when
// approved, never touches face value, and every transition is an event.
// ---------------------------------------------------------------------
export type AdjustmentCategory = "return" | "damaged" | "expired" | "scheme" | "trade_discount" | "commercial" | "other";
export const ADJUSTMENT_CATEGORIES: AdjustmentCategory[] = ["return", "damaged", "expired", "scheme", "trade_discount", "commercial", "other"];

export interface AdjustmentRow {
  id: number;
  distributor_id: number;
  invoice_id: number;
  shop_id: number;
  reference: string;
  category: AdjustmentCategory;
  description: string;
  quantity: string | null;
  amount: number;
  reason: string;
  supporting_ref: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "withdrawn";
  created_by: number;
  created_at: string;
  submitted_at: string | null;
  submitted_balance_version: number | null;
  decided_by: number | null;
  decided_at: string | null;
  decision_note: string;
  invoice_number?: string;
  shop_name?: string;
  created_by_name?: string;
  decided_by_name?: string | null;
}

type AdjResult = { status: number; body: Record<string, unknown> };
interface Actor { id: number; role: string }

/** Credit-note cap vs accounting remainder (v0.23.5). A live bKash
 *  reservation caps how large a credit may be (the reserved money may
 *  still arrive), but a reservation is NOT paid money: settlement and
 *  the reported remainder use the accounting remainder
 *  (netFace - verified paid) only. Counting reserved-unpaid as paid
 *  settled invoices that still owed the reserved amount. */
async function outstandingForAdjustmentTx(client: pg.PoolClient, invoice: InvoiceRow): Promise<{ cap: number; accounting: number; reserved: number }> {
  const paid = await paidTotalForInvoiceTx(client, invoice.id);
  const reserved = await qOne<{ total: number }>(
    `SELECT COALESCE(SUM(amount),0) AS total FROM payment_attempts
     WHERE invoice_id = $1 AND status IN ('created', 'executed', 'pending_verification')
       AND reserved_until IS NOT NULL AND reserved_until > now()`,
    [invoice.id],
    client
  );
  const accounting = netFace(invoice) - paid;
  const reservedTotal = Number(reserved?.total ?? 0);
  return { cap: accounting - reservedTotal, accounting, reserved: reservedTotal };
}

async function adjustmentEventTx(client: pg.PoolClient, adjId: number, actor: number, action: string, from: string | null, to: string, note = "", selfApproved = false) {
  await client.query(
    `INSERT INTO adjustment_events (adjustment_id, actor_user_id, action, from_status, to_status, note, self_approved)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [adjId, actor, action, from, to, note, selfApproved]
  );
}

export async function createAdjustment(input: {
  distributorId: number;
  actor: Actor;
  invoiceId: number;
  category: AdjustmentCategory;
  description: string;
  quantity: number | null;
  amount: number;
  reason: string;
  supportingRef: string;
  idempotencyKey: string | null;
  submit: boolean;
}): Promise<AdjResult> {
  const alreadySaved = async (client: DbClient): Promise<AdjResult | null> => {
    if (!input.idempotencyKey) return null;
    const prior = await qOne<AdjustmentRow>(
      "SELECT * FROM invoice_adjustments WHERE distributor_id = $1 AND idempotency_key = $2",
      [input.distributorId, input.idempotencyKey],
      client
    );
    if (!prior) return null;
    if (prior.invoice_id !== input.invoiceId || prior.amount !== input.amount) {
      return { status: 409, body: { error: "this request key was already used for a different credit note" } };
    }
    return { status: 200, body: { adjustment: prior, duplicate: true } };
  };
  const attempt = () => withTx<AdjResult>(async (client) => {
    const before = await alreadySaved(client);
    if (before) return before;
    const invoice = await qOne<InvoiceRow>(
      "SELECT * FROM invoices WHERE id = $1 AND distributor_id = $2 FOR UPDATE",
      [input.invoiceId, input.distributorId],
      client
    );
    if (!invoice) return { status: 404, body: { error: "invoice not found" } };
    // v0.28.0 (FIN-14): look again under the bill lock. The other half of a
    // double click may have saved the note while this one waited; answering
    // before the settled/cap checks avoids a misleading 409.
    const meanwhile = await alreadySaved(client);
    if (meanwhile) return meanwhile;
    if (invoice.status === "SETTLED") return { status: 409, body: { error: "this invoice is already settled" } };
    const { cap, accounting, reserved } = await outstandingForAdjustmentTx(client, invoice);
    if (input.amount > cap) {
      // Outstanding is the accounting remainder (what is really owed);
      // a live bKash reservation only caps how much may be credited
      // right now — it must not make the message claim ৳0 is owed.
      const outstanding = Math.max(0, accounting);
      return { status: 409, body: {
        error: reserved > 0 && input.amount <= outstanding
          ? `the credit (৳${input.amount}) is more than can be credited right now (৳${Math.max(0, cap)}): ৳${outstanding} is outstanding, but ৳${reserved} is reserved by a bKash checkout that may still complete. Wait for it to finish or expire, then try again.`
          : `the credit (৳${input.amount}) is more than the outstanding balance (৳${outstanding})`,
        outstanding, creditCap: Math.max(0, cap) } };
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext('duemate:credit-note:' || $1::text))", [input.distributorId]);
    const seq = Number((await qOne<{ n: number }>(
      "SELECT COUNT(*)::int + 1 AS n FROM invoice_adjustments WHERE distributor_id = $1", [input.distributorId], client))?.n ?? 1);
    const reference = `CN-${String(seq).padStart(5, "0")}`;
    const status = input.submit ? "submitted" : "draft";
    const row = await qOne<AdjustmentRow>(
      `INSERT INTO invoice_adjustments (distributor_id, invoice_id, shop_id, reference, category, description, quantity,
         amount, reason, supporting_ref, status, created_by, submitted_at, submitted_balance_version, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [input.distributorId, invoice.id, invoice.shop_id, reference, input.category, input.description, input.quantity,
       input.amount, input.reason, input.supportingRef, status, input.actor.id,
       input.submit ? new Date().toISOString() : null, input.submit ? invoice.balance_version ?? null : null,
       input.idempotencyKey],
      client
    );
    await adjustmentEventTx(client, row!.id, input.actor.id, "created", null, "draft");
    if (input.submit) await adjustmentEventTx(client, row!.id, input.actor.id, "submitted", "draft", "submitted");
    return { status: 201, body: { adjustment: row } };
  });
  try {
    return await attempt();
  } catch (e) {
    // The same key on two different bills takes two different locks, so the
    // unique index decides. The retry then finds the saved note.
    const pg = e as { code?: string; constraint?: string };
    if (pg.code === "23505" && pg.constraint === "invoice_adjustments_distributor_id_idempotency_key_key") return await attempt();
    throw e;
  }
}

export async function submitAdjustment(distributorId: number, actor: Actor, id: number): Promise<AdjResult> {
  return withTx(async (client) => {
    const adj = await qOne<AdjustmentRow>(
      "SELECT * FROM invoice_adjustments WHERE id = $1 AND distributor_id = $2 FOR UPDATE", [id, distributorId], client);
    if (!adj) return { status: 404, body: { error: "credit note not found" } };
    if (adj.status !== "draft") return { status: 409, body: { error: `this credit note is already ${adj.status}` } };
    if (adj.created_by !== actor.id && actor.role !== "admin") {
      return { status: 403, body: { error: "only the person who drafted it, or the owner, can submit it" } };
    }
    const inv = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1", [adj.invoice_id], client);
    await client.query(
      "UPDATE invoice_adjustments SET status = 'submitted', submitted_at = now(), submitted_balance_version = $2 WHERE id = $1",
      [id, inv?.balance_version ?? null]
    );
    await adjustmentEventTx(client, id, actor.id, "submitted", "draft", "submitted");
    return { status: 200, body: { id, status: "submitted" } };
  });
}

export async function withdrawAdjustment(distributorId: number, actor: Actor, id: number, note: string): Promise<AdjResult> {
  return withTx(async (client) => {
    const adj = await qOne<AdjustmentRow>(
      "SELECT * FROM invoice_adjustments WHERE id = $1 AND distributor_id = $2 FOR UPDATE", [id, distributorId], client);
    if (!adj) return { status: 404, body: { error: "credit note not found" } };
    if (adj.status !== "draft" && adj.status !== "submitted") {
      return { status: 409, body: { error: `this credit note is already ${adj.status}` } };
    }
    if (adj.created_by !== actor.id && actor.role !== "admin") {
      return { status: 403, body: { error: "only the person who drafted it, or the owner, can withdraw it" } };
    }
    await client.query("UPDATE invoice_adjustments SET status = 'withdrawn' WHERE id = $1", [id]);
    await adjustmentEventTx(client, id, actor.id, "withdrawn", adj.status, "withdrawn", note);
    return { status: 200, body: { id, status: "withdrawn" } };
  });
}

/** Approve or reject a SUBMITTED credit note. Approval re-checks the
 *  invoice under its row lock: a credit larger than what is still owed now
 *  (because a payment or another credit arrived after submission) is
 *  refused, nothing changes. Concurrent approvals serialise on the
 *  credit-note row; the second sees it is no longer 'submitted'. */
export async function decideAdjustment(input: {
  distributorId: number;
  actor: Actor;
  id: number;
  decision: "approve" | "reject";
  note: string;
}): Promise<AdjResult> {
  return withTx(async (client) => {
    const ws = await qOne<{ adjustment_approval: "owner_only" | "owner_or_accountant"; owner_self_approval: boolean }>(
      "SELECT adjustment_approval, owner_self_approval FROM distributors WHERE id = $1", [input.distributorId], client);
    const policy = ws?.adjustment_approval ?? "owner_only";
    const mayApprove = input.actor.role === "admin" || (input.actor.role === "accountant" && policy === "owner_or_accountant");
    if (!mayApprove) {
      return { status: 403, body: { error: policy === "owner_only" ? "only the owner approves credit notes in this workspace" : "only the owner or an accountant approves credit notes" } };
    }
    const adj = await qOne<AdjustmentRow>(
      "SELECT * FROM invoice_adjustments WHERE id = $1 AND distributor_id = $2 FOR UPDATE", [input.id, input.distributorId], client);
    if (!adj) return { status: 404, body: { error: "credit note not found" } };
    if (adj.status !== "submitted") return { status: 409, body: { error: `this credit note is already ${adj.status}` } };
    const selfDecision = adj.created_by === input.actor.id;
    if (selfDecision && !(input.actor.role === "admin" && ws?.owner_self_approval)) {
      return { status: 403, body: { error: "you cannot decide a credit note you drafted — another approver must" } };
    }
    if (input.decision === "reject") {
      if (input.note.trim().length < 3) return { status: 400, body: { error: "say why it is rejected" } };
      await client.query(
        "UPDATE invoice_adjustments SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1",
        [adj.id, input.actor.id, input.note.trim()]
      );
      await adjustmentEventTx(client, adj.id, input.actor.id, "rejected", "submitted", "rejected", input.note.trim(), selfDecision);
      return { status: 200, body: { id: adj.id, status: "rejected" } };
    }
    const invoice = await qOne<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [adj.invoice_id], client);
    if (!invoice) return { status: 404, body: { error: "invoice not found" } };
    if (invoice.status === "SETTLED") return { status: 409, body: { error: "the invoice was settled after this note was submitted — nothing to credit" } };
    const state = await qOne<{ historical_hold: boolean }>(
      "SELECT historical_hold FROM invoice_financial_state WHERE id = $1", [invoice.id], client);
    if (state?.historical_hold) {
      return { status: 409, body: { error: "this invoice is in historical review — finish the review before crediting it" } };
    }
    const { cap: rawCap, accounting, reserved } = await outstandingForAdjustmentTx(client, invoice);
    // A credit approved while a dispute is open may only eat the
    // UNDISPUTED part (2026-12-21 E2E): eating the disputed part
    // shrank the retailer's correction cap. Dispute-correction notes
    // are approved after resolution (invoice no longer DISPUTED).
    let cap = rawCap;
    if (invoice.status === "DISPUTED") {
      const open = await qOne<{ disputed_amount: number | null }>(
        "SELECT disputed_amount FROM disputes WHERE invoice_id = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1", [invoice.id], client);
      const disputed = open?.disputed_amount === null || open?.disputed_amount === undefined
        ? Math.max(0, accounting) : Number(open.disputed_amount);
      cap = Math.min(cap, Math.max(0, accounting - disputed));
      // Full credit is allowed: it settles the bill economically and
      // resolution then closes it (whole-workflow 11).
      if (Number(adj.amount) >= accounting) cap = Math.max(cap, accounting);
      if (adj.amount > cap) return { status: 409, body: {
        error: `This bill is disputed. At most ৳${Math.max(0, cap)} (the undisputed part) can be credited before the dispute is decided — decide the dispute first, or credit up to that now.`,
        outstanding: Math.max(0, accounting), creditCap: Math.max(0, cap) } };
    }
    if (adj.amount > cap) {
      const outstanding = Math.max(0, accounting);
      return {
        status: 409,
        body: {
          error: reserved > 0 && adj.amount <= outstanding
            ? `৳${outstanding} is outstanding, but ৳${reserved} is reserved by a bKash checkout that may still complete, so at most ৳${Math.max(0, cap)} can be credited right now. Wait for the checkout to finish or expire, then approve.`
            : `the balance changed since this note was submitted: ৳${outstanding} is now outstanding, the note is ৳${adj.amount}. Reject it and submit a corrected note.`,
          outstanding, creditCap: Math.max(0, cap),
        },
      };
    }
    await client.query(
      "UPDATE invoice_adjustments SET status = 'approved', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1",
      [adj.id, input.actor.id, input.note.trim()]
    );
    await client.query("UPDATE invoices SET credited_total = credited_total + $2 WHERE id = $1", [invoice.id, adj.amount]);
    await adjustmentEventTx(client, adj.id, input.actor.id, "approved", "submitted", "approved", input.note.trim(), selfDecision);
    // Accounting remainder only: a reserved-but-unpaid bKash attempt
    // never settles the invoice (v0.23.5).
    const remaining = accounting - adj.amount;
    // Locked promises larger than what is now owed go to REVIEW —
    // approval must not leave a commitment standing over a balance
    // that no longer exists (v0.23.5). v0.28.0 (RV2-2): what is already
    // paid towards the promise is not asked for again.
    const bill = await billCoverageTx(client, invoice.id, true), { covered } = coverageOf(bill);
    for (const p of bill.promises) {
      if (p.status !== "LOCKED" || p.amount - (covered.get(p.id) ?? 0) <= Math.max(0, remaining)) continue;
      await setPromiseAsideTx(client, invoice.id, p.id, "a credit note left less owed than was promised");
      await client.query("UPDATE instalment_plans SET status='REVIEW' WHERE promise_id=$1", [p.id]);
    }
    let settled = false;
    if (remaining === 0 && invoice.status === "OPEN") {
      await settleInvoiceTx(client, invoice.id);
      settled = true;
    }
    return { status: 200, body: { id: adj.id, status: "approved", remaining, settled, selfApproved: selfDecision } };
  });
}

export async function listAdjustments(
  distributorId: number,
  filter: { status?: string; invoiceId?: number; limit?: number } = {}
): Promise<AdjustmentRow[]> {
  const params: unknown[] = [distributorId];
  let where = "a.distributor_id = $1";
  if (filter.status) { params.push(filter.status); where += ` AND a.status = $${params.length}`; }
  if (filter.invoiceId) { params.push(filter.invoiceId); where += ` AND a.invoice_id = $${params.length}`; }
  params.push(Math.min(500, Math.max(1, filter.limit ?? 200)));
  return q<AdjustmentRow>(
    `SELECT a.*, i.number AS invoice_number, s.name AS shop_name, cu.username AS created_by_name, du.username AS decided_by_name
     FROM invoice_adjustments a JOIN invoices i ON i.id = a.invoice_id JOIN shops s ON s.id = a.shop_id
     JOIN users cu ON cu.id = a.created_by LEFT JOIN users du ON du.id = a.decided_by
     WHERE ${where} ORDER BY a.id DESC LIMIT $${params.length}`,
    params
  );
}

export async function adjustmentHistory(distributorId: number, id: number) {
  return q<{ id: number; action: string; from_status: string | null; to_status: string; note: string; self_approved: boolean; created_at: string; actor: string }>(
    `SELECT e.id, e.action, e.from_status, e.to_status, e.note, e.self_approved, e.created_at, u.username AS actor
     FROM adjustment_events e JOIN invoice_adjustments a ON a.id = e.adjustment_id JOIN users u ON u.id = e.actor_user_id
     WHERE a.id = $1 AND a.distributor_id = $2 ORDER BY e.id`,
    [id, distributorId]
  );
}

export async function getAdjustmentPolicy(distributorId: number): Promise<{ adjustment_approval: "owner_only" | "owner_or_accountant"; owner_self_approval: boolean }> {
  return (await qOne<{ adjustment_approval: "owner_only" | "owner_or_accountant"; owner_self_approval: boolean }>(
    "SELECT adjustment_approval, owner_self_approval FROM distributors WHERE id = $1", [distributorId]))
    ?? { adjustment_approval: "owner_only", owner_self_approval: true };
}

export async function setAdjustmentPolicy(distributorId: number, policy: "owner_only" | "owner_or_accountant", ownerSelfApproval: boolean): Promise<void> {
  await exec("UPDATE distributors SET adjustment_approval = $2, owner_self_approval = $3 WHERE id = $1", [distributorId, policy, ownerSelfApproval]);
}

// v0.22.0 — import batch history.
export interface ImportBatchRow {
  id: number;
  created_at: string;
  created_by_name: string;
  source_kind: string;
  source_name: string;
  source_sha256: string;
  rows_in_file: number;
  rows_created: number;
  rows_skipped: number;
  amount_in_file: number;
  amount_created: number;
  outcomes: ImportRowOutcome[];
}

export async function listImportBatches(distributorId: number, limit = 50): Promise<Omit<ImportBatchRow, "outcomes">[]> {
  return q(
    `SELECT b.id, b.created_at, u.username AS created_by_name, b.source_kind, b.source_name, b.source_sha256,
            b.rows_in_file, b.rows_created, b.rows_skipped, b.amount_in_file::bigint AS amount_in_file, b.amount_created::bigint AS amount_created
     FROM import_batches b JOIN users u ON u.id = b.created_by
     WHERE b.distributor_id = $1 ORDER BY b.id DESC LIMIT $2`,
    [distributorId, limit]
  );
}

export async function getImportBatch(distributorId: number, id: number): Promise<ImportBatchRow | undefined> {
  return qOne<ImportBatchRow>(
    `SELECT b.*, u.username AS created_by_name FROM import_batches b JOIN users u ON u.id = b.created_by
     WHERE b.id = $1 AND b.distributor_id = $2`,
    [id, distributorId]
  );
}

// ---------------------------------------------------------------------
// v0.22.0 — routes, SR scope, field visits, ageing, export, credit limits.
// ---------------------------------------------------------------------
export interface RouteRow {
  id: number;
  name: string;
  sr_user_id: number | null;
  sr_username: string | null;
  shop_count: number;
}

export async function listRoutes(distributorId: number): Promise<RouteRow[]> {
  return q<RouteRow>(
    `SELECT r.id, r.name, r.sr_user_id, u.username AS sr_username,
            (SELECT count(*)::int FROM shops s WHERE s.route_id = r.id) AS shop_count
     FROM routes r LEFT JOIN users u ON u.id = r.sr_user_id
     WHERE r.distributor_id = $1 ORDER BY r.name`,
    [distributorId]
  );
}

export class RouteError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function srInWorkspace(client: Queryable, distributorId: number, userId: number | null): Promise<void> {
  if (userId === null) return;
  const u = await qOne<{ role: string; active: number }>(
    "SELECT role, active FROM users WHERE id = $1 AND distributor_id = $2", [userId, distributorId], client);
  if (!u) throw new RouteError("that SR is not in your workspace", 404);
  if (u.role !== "sr") throw new RouteError("a route can only be assigned to an SR account", 400);
  if (u.active !== 1) throw new RouteError("that SR account is disabled", 400);
}

export async function createRoute(distributorId: number, name: string, srUserId: number | null): Promise<number> {
  return withTx(async (client) => {
    await srInWorkspace(client, distributorId, srUserId);
    try {
      const r = await client.query(
        "INSERT INTO routes (distributor_id, name, sr_user_id) VALUES ($1,$2,$3) RETURNING id", [distributorId, name, srUserId]);
      return Number(r.rows[0].id);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new RouteError("you already have a route with that name", 409);
      throw e;
    }
  });
}

export async function updateRoute(distributorId: number, id: number, patch: { name?: string; srUserId?: number | null }): Promise<void> {
  await withTx(async (client) => {
    const r = await qOne<{ id: number }>("SELECT id FROM routes WHERE id = $1 AND distributor_id = $2 FOR UPDATE", [id, distributorId], client);
    if (!r) throw new RouteError("route not found", 404);
    if (patch.srUserId !== undefined) {
      await srInWorkspace(client, distributorId, patch.srUserId);
      await client.query("UPDATE routes SET sr_user_id = $2 WHERE id = $1", [id, patch.srUserId]);
    }
    if (patch.name !== undefined) {
      try {
        await client.query("UPDATE routes SET name = $2 WHERE id = $1", [id, patch.name]);
      } catch (e) {
        if ((e as { code?: string }).code === "23505") throw new RouteError("you already have a route with that name", 409);
        throw e;
      }
    }
  });
}

/** Put shops on a route (routeId null = take them off any route). Only this
 *  workspace's shops are touched; the count of shops actually moved is
 *  returned so the caller can report ids that were not found. */
export async function assignShopsToRoute(distributorId: number, routeId: number | null, shopIds: number[], actorId?: number): Promise<number> {
  return withTx(async (client) => {
    let routeName: string | null = null;
    if (routeId !== null) {
      const r = await qOne<{ id: number; name: string }>("SELECT id, name FROM routes WHERE id = $1 AND distributor_id = $2", [routeId, distributorId], client);
      if (!r) throw new RouteError("route not found", 404);
      routeName = r.name;
    }
    // Route history for the shop's full record: capture where each
    // shop was BEFORE the move, in the same transaction, and write a
    // shop_changes row per shop that actually changes route (a
    // re-assign to the same route is not an event). Only when the
    // actor is known — shop_changes.actor_id is a real user.
    const before = actorId
      ? (await client.query(
          `SELECT s.id, r.name AS route_name FROM shops s LEFT JOIN routes r ON r.id = s.route_id
            WHERE s.distributor_id = $1 AND s.id = ANY($2::int[]) AND s.route_id IS DISTINCT FROM $3`,
          [distributorId, shopIds, routeId])).rows as { id: number; route_name: string | null }[]
      : [];
    const res = await client.query(
      "UPDATE shops SET route_id = $2 WHERE distributor_id = $1 AND id = ANY($3::int[])", [distributorId, routeId, shopIds]);
    for (const b of before) {
      await client.query(
        "INSERT INTO shop_changes(shop_id, distributor_id, actor_id, field, old_value, new_value) VALUES($1,$2,$3,'route',$4,$5)",
        [b.id, distributorId, actorId, b.route_name, routeName]);
    }
    return res.rowCount ?? 0;
  });
}

/** The shops an SR may work on: shops on routes assigned to them. */
export async function srShopIds(distributorId: number, userId: number): Promise<number[]> {
  const rows = await q<{ id: number }>(
    `SELECT s.id FROM shops s JOIN routes r ON r.id = s.route_id
     WHERE s.distributor_id = $1 AND r.distributor_id = $1 AND r.sr_user_id = $2`,
    [distributorId, userId]
  );
  return rows.map((r) => Number(r.id));
}

export async function setShopCreditLimit(distributorId: number, shopId: number, limit: number | null): Promise<boolean> {
  const r = await getPool().query("UPDATE shops SET credit_limit = $3 WHERE id = $1 AND distributor_id = $2", [shopId, distributorId, limit]);
  return (r.rowCount ?? 0) === 1;
}

/** Outstanding (collectible + disputed remainder) and limit for one shop. */
export async function shopExposure(distributorId: number, shopId: number): Promise<{ outstanding: number; held: number; overdue30: number; creditLimit: number | null } | undefined> {
  return qOne(
    `SELECT s.credit_limit::bigint AS "creditLimit",
            coalesce(sum(greatest(f.amount - f.allocated_total - f.credited_total, 0)) FILTER (WHERE f.status IN ('OPEN','DISPUTED','HISTORICAL_REVIEW','ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD')), 0)::bigint AS outstanding,
            coalesce(sum(CASE WHEN f.status IN ('ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD')
                                   OR (f.status = 'OPEN' AND EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN'))
                              THEN greatest(f.amount - f.allocated_total - f.credited_total, 0)
                              WHEN f.status = 'DISPUTED' THEN greatest(f.amount - f.allocated_total - f.credited_total, 0) - least(coalesce((SELECT dd.disputed_amount FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN' ORDER BY dd.id DESC LIMIT 1), greatest(f.amount - f.allocated_total - f.credited_total, 0)), greatest(f.amount - f.allocated_total - f.credited_total, 0)) END), 0)::bigint AS held,
            coalesce(sum(f.collectible) FILTER (WHERE f.status = 'OPEN'
              AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
              AND f.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date - 30), 0)::bigint AS overdue30
     FROM shops s LEFT JOIN invoice_financial_state f ON f.shop_id = s.id
     WHERE s.id = $1 AND s.distributor_id = $2 GROUP BY s.id`,
    [shopId, distributorId]
  );
}

export type VisitOutcome = "proposed_date" | "payment_reported" | "refused" | "disputed" | "return_claimed" | "not_available" | "asked_for_owner" | "wrong_shop" | "discussed" | "other";
export const VISIT_OUTCOMES: VisitOutcome[] = ["proposed_date", "payment_reported", "refused", "disputed", "return_claimed", "not_available", "asked_for_owner", "wrong_shop", "discussed", "other"];

export interface FieldVisitRow {
  id: number;
  shop_id: number;
  shop_name: string;
  invoice_id: number | null;
  invoice_number: string | null;
  recorded_by: number;
  recorded_by_name: string;
  outcome: VisitOutcome;
  proposed_amount: number | null;
  proposed_date: string | null;
  note: string;
  created_at: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_note: string;
}

export interface FieldVisitInput {
  distributorId: number; userId: number; shopId: number; invoiceId: number | null;
  outcome: VisitOutcome; proposedAmount: number | null; proposedDate: string | null; note: string;
}

/** v0.28.0 (F18): the visit this person already saved under this request
 *  key, or null. A key reused for a different visit is refused. */
export async function fieldVisitForKey(input: FieldVisitInput, requestKey: string, client: Queryable = getPool()): Promise<number | null> {
  const v = (await client.query(
    `SELECT id, (shop_id = $4 AND invoice_id IS NOT DISTINCT FROM $5::int AND outcome = $6
        AND proposed_amount IS NOT DISTINCT FROM $7::int AND proposed_date IS NOT DISTINCT FROM $8::date AND note = $9) AS same
     FROM field_visits WHERE distributor_id = $1 AND recorded_by = $2 AND request_key = $3`,
    [input.distributorId, input.userId, requestKey, input.shopId, input.invoiceId, input.outcome, input.proposedAmount, input.proposedDate, input.note]
  )).rows[0];
  if (!v) return null;
  if (!v.same) throw new RouteError("this request already recorded a different visit — refresh and try again", 409);
  return Number(v.id);
}

export async function recordFieldVisit(input: FieldVisitInput): Promise<number> {
  return (await recordFieldVisitOnce(input)).id;
}

/** Save a visit; with a request key, a retry returns the first one. */
export async function recordFieldVisitOnce(input: FieldVisitInput, requestKey: string | null = null): Promise<{ id: number; duplicate: boolean }> {
  return withTx(async (client) => {
    const shop = await qOne<{ id: number }>("SELECT id FROM shops WHERE id = $1 AND distributor_id = $2", [input.shopId, input.distributorId], client);
    if (!shop) throw new RouteError("shop not found", 404);
    if (input.invoiceId !== null) {
      const inv = await qOne<{ id: number }>("SELECT id FROM invoices WHERE id = $1 AND shop_id = $2", [input.invoiceId, input.shopId], client);
      if (!inv) throw new RouteError("that invoice is not this shop's", 404);
    }
    const r = await client.query(
      `INSERT INTO field_visits (distributor_id, shop_id, invoice_id, recorded_by, outcome, proposed_amount, proposed_date, note, request_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (distributor_id, recorded_by, request_key) WHERE request_key IS NOT NULL DO NOTHING RETURNING id`,
      [input.distributorId, input.shopId, input.invoiceId, input.userId, input.outcome, input.proposedAmount, input.proposedDate, input.note, requestKey]
    );
    if (r.rows[0]) return { id: Number(r.rows[0].id), duplicate: false };
    return { id: (await fieldVisitForKey(input, requestKey!, client))!, duplicate: true };
  });
}

export async function listFieldVisits(
  distributorId: number,
  filter: { unreviewed?: boolean; shopIds?: number[]; recordedBy?: number; limit?: number } = {}
): Promise<FieldVisitRow[]> {
  const params: unknown[] = [distributorId];
  let where = "v.distributor_id = $1";
  if (filter.unreviewed) where += " AND v.reviewed_at IS NULL";
  if (filter.shopIds) { params.push(filter.shopIds); where += ` AND v.shop_id = ANY($${params.length}::int[])`; }
  if (filter.recordedBy) { params.push(filter.recordedBy); where += ` AND v.recorded_by = $${params.length}`; }
  params.push(Math.min(500, filter.limit ?? 100));
  return q<FieldVisitRow>(
    `SELECT v.*, s.name AS shop_name, i.number AS invoice_number, u.username AS recorded_by_name, ru.username AS reviewed_by_name
     FROM field_visits v JOIN shops s ON s.id = v.shop_id LEFT JOIN invoices i ON i.id = v.invoice_id
     JOIN users u ON u.id = v.recorded_by LEFT JOIN users ru ON ru.id = v.reviewed_by
     WHERE ${where} ORDER BY v.id DESC LIMIT $${params.length}`,
    params
  );
}

export async function reviewFieldVisit(distributorId: number, id: number, reviewerId: number, note: string): Promise<boolean> {
  const r = await getPool().query(
    `UPDATE field_visits SET reviewed_by = $3, reviewed_at = now(), review_note = $4
     WHERE id = $1 AND distributor_id = $2 AND reviewed_at IS NULL`,
    [id, distributorId, reviewerId, note]
  );
  return (r.rowCount ?? 0) === 1;
}

export type AgeingBucket = "not_due" | "d1_7" | "d8_15" | "d16_30" | "d30_plus";
export const AGEING_BUCKETS: { key: AgeingBucket; label: string }[] = [
  { key: "not_due", label: "Not yet due" },
  { key: "d1_7", label: "1–7 days overdue" },
  { key: "d8_15", label: "8–15 days overdue" },
  { key: "d16_30", label: "16–30 days overdue" },
  { key: "d30_plus", label: "More than 30 days overdue" },
];

export interface AgeingFilter { routeId?: number | "none"; srUserId?: number; shopQuery?: string; asOf: string; shopIds?: number[]; dueFrom?: string; dueTo?: string }

const AGEING_BASE = `
  FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id LEFT JOIN routes r ON r.id = s.route_id
  WHERE s.distributor_id = $1 AND $2::date IS NOT NULL AND f.status IN ('OPEN','DISPUTED','HISTORICAL_REVIEW','ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD')`;

// Ageing report base also reads SETTLED invoices, but only so their
// verified payments / approved credits stay in the verified totals —
// verified money must not vanish when a bill settles (the same total
// impact/plan/today/close-out report). Every unpaid figure below
// filters SETTLED back out.
const AGEING_REPORT_BASE = `
  FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id LEFT JOIN routes r ON r.id = s.route_id
  WHERE s.distributor_id = $1 AND $2::date IS NOT NULL AND f.status IN ('OPEN','DISPUTED','HISTORICAL_REVIEW','ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD','SETTLED')`;

const HUMAN_HELD_SQL = "EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')";

function ageingWhere(filter: AgeingFilter, params: unknown[]): string {
  let w = "";
  if (filter.routeId === "none") w += " AND s.route_id IS NULL";
  else if (filter.routeId) { params.push(filter.routeId); w += ` AND s.route_id = $${params.length}`; }
  if (filter.srUserId) { params.push(filter.srUserId); w += ` AND r.sr_user_id = $${params.length}`; }
  if (filter.shopQuery) { params.push(`%${filter.shopQuery.toLowerCase()}%`); w += ` AND (lower(s.name) LIKE $${params.length} OR s.phone LIKE $${params.length})`; }
  if (filter.shopIds) { params.push(filter.shopIds); w += ` AND s.id = ANY($${params.length}::int[])`; }
  if (filter.dueFrom) { params.push(filter.dueFrom); w += ` AND f.due_date >= $${params.length}::date`; }
  if (filter.dueTo) { params.push(filter.dueTo); w += ` AND f.due_date <= $${params.length}::date`; }
  return w;
}

const BUCKET_SQL = (asOfParam: string) => `CASE
  WHEN f.due_date >= ${asOfParam}::date THEN 'not_due'
  WHEN ${asOfParam}::date - f.due_date <= 7 THEN 'd1_7'
  WHEN ${asOfParam}::date - f.due_date <= 15 THEN 'd8_15'
  WHEN ${asOfParam}::date - f.due_date <= 30 THEN 'd16_30'
  ELSE 'd30_plus' END`;

export interface AgeingRow {
  bucket: AgeingBucket;
  shops: number;
  invoices: number;
  outstanding: number;       // collectible on OPEN invoices with no human-help hold (undisputed, askable)
  disputed: number;          // remainder on DISPUTED invoices — not in outstanding
  in_review: number;         // remainder on invoices in historical review
  held: number;              // remainder on held invoices (allocation/delivery review, retailer hold)
  total_remainder: number;   // every non-settled remainder in the bucket
  verified_paid: number;     // verified allocations received, settled invoices included
  approved_credits: number;  // approved credit notes on these invoices
  pending_cash: number;      // cash reported, not yet confirmed
  pending_credits: number;   // credit notes submitted, not yet approved
}

/** Ageing by INVOICE DUE DATE (never creation date). Disputed and
 *  in-review balances are reported in their own columns and are not part
 *  of the undisputed outstanding figure. */
export async function ageingReport(distributorId: number, filter: AgeingFilter, client?: DbClient): Promise<AgeingRow[]> {
  const params: unknown[] = [distributorId, filter.asOf];
  const where = ageingWhere(filter, params);
  const rows = await q<AgeingRow>(
    `SELECT ${BUCKET_SQL("$2")} AS bucket,
            count(DISTINCT f.shop_id) FILTER (WHERE f.status <> 'SETTLED')::int AS shops,
            count(*) FILTER (WHERE f.status <> 'SETTLED')::int AS invoices,
            coalesce(sum(f.collectible) FILTER (WHERE f.status = 'OPEN' AND NOT ${HUMAN_HELD_SQL}
              AND NOT EXISTS (SELECT 1 FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN')), 0)::bigint AS outstanding,
            -- v0.24.0: on a partly disputed bill only the disputed part is
            -- 'disputed'; the undisputed rest is 'held' (collection on the
            -- bill stays paused until a person decides).
            coalesce(sum(CASE WHEN f.status = 'DISPUTED' THEN least(coalesce((SELECT dd.disputed_amount FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN' ORDER BY dd.id DESC LIMIT 1), greatest(f.amount - f.allocated_total - f.credited_total, 0)), greatest(f.amount - f.allocated_total - f.credited_total, 0)) END), 0)::bigint AS disputed,
            coalesce(sum(greatest(f.amount - f.allocated_total - f.credited_total, 0)) FILTER (WHERE f.status = 'HISTORICAL_REVIEW'), 0)::bigint AS in_review,
            coalesce(sum(CASE WHEN f.status IN ('ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD')
                                   OR (f.status = 'OPEN' AND (${HUMAN_HELD_SQL}
                                       OR EXISTS (SELECT 1 FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN')))
                              THEN greatest(f.amount - f.allocated_total - f.credited_total, 0)
                              WHEN f.status = 'DISPUTED' THEN greatest(f.amount - f.allocated_total - f.credited_total, 0) - least(coalesce((SELECT dd.disputed_amount FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN' ORDER BY dd.id DESC LIMIT 1), greatest(f.amount - f.allocated_total - f.credited_total, 0)), greatest(f.amount - f.allocated_total - f.credited_total, 0)) END), 0)::bigint AS held,
            coalesce(sum(greatest(f.amount - f.allocated_total - f.credited_total, 0)) FILTER (WHERE f.status <> 'SETTLED'), 0)::bigint AS total_remainder,
            coalesce(sum(f.allocated_total), 0)::bigint AS verified_paid,
            coalesce(sum(f.credited_total), 0)::bigint AS approved_credits,
            coalesce(sum(f.pending_declarations) FILTER (WHERE f.status <> 'SETTLED'), 0)::bigint AS pending_cash,
            coalesce(sum(f.pending_adjustments) FILTER (WHERE f.status <> 'SETTLED'), 0)::bigint AS pending_credits
     ${AGEING_REPORT_BASE}${where} GROUP BY 1`,
    params,
    client ?? getPool()
  );
  const byKey = new Map(rows.map((r) => [r.bucket, r]));
  return AGEING_BUCKETS.map(({ key }) => {
    const r = byKey.get(key);
    const n = (v: unknown) => Number(v ?? 0);
    return {
      bucket: key, shops: n(r?.shops), invoices: n(r?.invoices), outstanding: n(r?.outstanding), disputed: n(r?.disputed),
      in_review: n(r?.in_review), held: n(r?.held), total_remainder: n(r?.total_remainder),
      verified_paid: n(r?.verified_paid), approved_credits: n(r?.approved_credits),
      pending_cash: n(r?.pending_cash), pending_credits: n(r?.pending_credits),
    };
  });
}

export interface AgeingInvoiceRow {
  id: number; number: string; shop_id: number; shop_name: string; route_name: string | null; sr_username: string | null;
  due_date: string; days_overdue: number; amount: number; allocated_total: number; credited_total: number;
  collectible: number; status: string; pending_declarations: number; pending_adjustments: number; credit_limit: number | null;
  human_help: boolean;
}

/** One bucket's invoices, sorted server-side across the whole set, paged. */
export async function ageingInvoices(distributorId: number, filter: AgeingFilter & { bucket?: AgeingBucket; status?: string },
  sort: "overdue" | "amount", limit: number, offset: number): Promise<{ rows: AgeingInvoiceRow[]; total: number }> {
  const params: unknown[] = [distributorId, filter.asOf];
  let where = ageingWhere(filter, params);
  if (filter.bucket) { params.push(filter.bucket); where += ` AND ${BUCKET_SQL("$2")} = $${params.length}`; }
  if (filter.status) { params.push(filter.status); where += ` AND f.status = $${params.length}`; }
  const order = sort === "amount" ? "greatest(f.amount - f.allocated_total - f.credited_total,0) DESC, f.due_date, f.id" : "f.due_date, f.id";
  const total = Number((await qOne<{ n: number }>(`SELECT count(*)::int AS n ${AGEING_BASE}${where}`, params))?.n ?? 0);
  params.push(limit, offset);
  const rows = await q<AgeingInvoiceRow>(
    `SELECT f.id, f.number, f.shop_id, s.name AS shop_name, r.name AS route_name, u.username AS sr_username,
            f.due_date, greatest($2::date - f.due_date, 0) AS days_overdue, f.amount, f.allocated_total, f.credited_total,
            CASE WHEN ${HUMAN_HELD_SQL} THEN 0 ELSE f.collectible END AS collectible,
            f.status, f.pending_declarations, f.pending_adjustments, s.credit_limit,
            ${HUMAN_HELD_SQL} AS human_help
     ${AGEING_BASE.replace("LEFT JOIN routes r ON r.id = s.route_id", "LEFT JOIN routes r ON r.id = s.route_id LEFT JOIN users u ON u.id = r.sr_user_id")}${where}
     ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { rows, total };
}

export interface RouteSummaryRow {
  route_id: number | null; route_name: string; sr_username: string | null; shops: number;
  overdue_invoices: number; overdue_amount: number; disputed_invoices: number; human_invoices: number;
  active_commitments: number; verified_last_30: number; visits_today: number; visits_unreviewed: number;
}

/** One line per route (and one for shops on no route). */
export async function routeSummaries(distributorId: number, asOf: string): Promise<RouteSummaryRow[]> {
  // One pass over the balance view grouped by route (v0.22.0 perf: the
  // per-route subqueries re-read the view once per route).
  return q<RouteSummaryRow>(
    `WITH sh AS (SELECT id, route_id FROM shops WHERE distributor_id = $1),
     inv AS (SELECT sh.route_id,
               count(*) FILTER (WHERE f.status = 'OPEN' AND f.collectible > 0 AND f.due_date < $2::date
                                  AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
                                  AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN'))::int AS overdue_invoices,
               coalesce(sum(f.collectible) FILTER (WHERE f.status = 'OPEN' AND f.collectible > 0 AND f.due_date < $2::date
                                  AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
                                  AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN')), 0)::bigint AS overdue_amount,
               -- Disputed/human-review cases: a bill with a person on it
               -- counts here even while its stored status is still OPEN.
               count(*) FILTER (WHERE greatest(f.accounting_remainder, 0) > 0
                                  AND (f.status = 'DISPUTED'
                                       OR EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
                                       OR EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN')))::int AS disputed_invoices,
               count(*) FILTER (WHERE greatest(f.accounting_remainder, 0) > 0
                                  AND EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN'))::int AS human_invoices
             FROM invoice_financial_state f JOIN sh ON sh.id = f.shop_id GROUP BY sh.route_id),
     pr AS (SELECT sh.route_id, count(*)::int AS n FROM promises p JOIN invoices i ON i.id = p.invoice_id JOIN sh ON sh.id = i.shop_id
             WHERE p.status = 'LOCKED' GROUP BY sh.route_id),
     pay AS (SELECT sh.route_id, coalesce(sum(a.amount),0)::bigint AS total FROM allocated_payments a JOIN invoices i ON i.id = a.invoice_id
             JOIN sh ON sh.id = i.shop_id WHERE a.paid_at > $2::date - 30 AND a.paid_at <= $2::date GROUP BY sh.route_id),
     vis AS (SELECT sh.route_id,
               count(*) FILTER (WHERE (v.created_at AT TIME ZONE 'Asia/Dhaka')::date = $2::date)::int AS today,
               count(*) FILTER (WHERE v.reviewed_at IS NULL)::int AS unreviewed
             FROM field_visits v JOIN sh ON sh.id = v.shop_id GROUP BY sh.route_id),
     cnt AS (SELECT route_id, count(*)::int AS n FROM sh GROUP BY route_id),
     r AS (SELECT id, name, sr_user_id FROM routes WHERE distributor_id = $1 UNION ALL SELECT NULL, NULL, NULL)
     SELECT r.id AS route_id, coalesce(r.name, 'No route') AS route_name, u.username AS sr_username,
            coalesce(cnt.n, 0) AS shops, coalesce(inv.overdue_invoices, 0) AS overdue_invoices,
            coalesce(inv.overdue_amount, 0) AS overdue_amount, coalesce(inv.disputed_invoices, 0) AS disputed_invoices,
            coalesce(inv.human_invoices, 0) AS human_invoices,
            coalesce(pr.n, 0) AS active_commitments, coalesce(pay.total, 0) AS verified_last_30,
            coalesce(vis.today, 0) AS visits_today, coalesce(vis.unreviewed, 0) AS visits_unreviewed
     FROM r LEFT JOIN users u ON u.id = r.sr_user_id
     LEFT JOIN cnt ON cnt.route_id IS NOT DISTINCT FROM r.id
     LEFT JOIN inv ON inv.route_id IS NOT DISTINCT FROM r.id
     LEFT JOIN pr ON pr.route_id IS NOT DISTINCT FROM r.id
     LEFT JOIN pay ON pay.route_id IS NOT DISTINCT FROM r.id
     LEFT JOIN vis ON vis.route_id IS NOT DISTINCT FROM r.id
     ORDER BY r.name NULLS LAST`,
    [distributorId, asOf]
  );
}

/** Every invoice of the workspace for export (face value and each
 *  component separately — nothing netted silently). */
export async function exportLedgerRows(distributorId: number, asOf: string) {
  return q<{
    shop: string; route: string | null; invoice: string; due_date: string; days_overdue: number; status: string;
    face_value: number; verified_paid: number; approved_credits: number; outstanding: number; disputed_remainder: number; held_remainder: number; remainder: number;
    pending_cash: number; pending_credits: number; written_off: number; credit_limit: number | null; import_batch_id: number | null;
  }>(
    `SELECT s.name AS shop, r.name AS route, f.number AS invoice, f.due_date,
            greatest($2::date - f.due_date, 0) AS days_overdue, f.status, f.amount AS face_value,
            f.allocated_total AS verified_paid, f.credited_total AS approved_credits,
            CASE WHEN EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN') THEN 0 ELSE f.collectible END AS outstanding,
            CASE WHEN f.status = 'DISPUTED' THEN least(coalesce((SELECT dd.disputed_amount FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN' ORDER BY dd.id DESC LIMIT 1), greatest(f.amount - f.allocated_total - f.credited_total, 0)), greatest(f.amount - f.allocated_total - f.credited_total, 0)) ELSE 0 END AS disputed_remainder,
            CASE WHEN f.status IN ('ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD','HISTORICAL_REVIEW')
                      OR (f.status = 'OPEN' AND EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN'))
                 THEN greatest(f.amount - f.allocated_total - f.credited_total, 0)
                 WHEN f.status = 'DISPUTED' THEN greatest(f.amount - f.allocated_total - f.credited_total, 0) - least(coalesce((SELECT dd.disputed_amount FROM disputes dd WHERE dd.invoice_id = f.id AND dd.status = 'OPEN' ORDER BY dd.id DESC LIMIT 1), greatest(f.amount - f.allocated_total - f.credited_total, 0)), greatest(f.amount - f.allocated_total - f.credited_total, 0)) ELSE 0 END AS held_remainder,
            CASE WHEN f.status = 'SETTLED' THEN 0 ELSE greatest(f.amount - f.allocated_total - f.credited_total, 0) END AS remainder,
            f.pending_declarations AS pending_cash, f.pending_adjustments AS pending_credits, f.written_off,
            s.credit_limit, i.import_batch_id
     FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id JOIN invoices i ON i.id = f.id
     LEFT JOIN routes r ON r.id = s.route_id
     WHERE s.distributor_id = $1 ORDER BY s.name, f.due_date, f.id`,
    [distributorId, asOf]
  );
}

/** Up to 20 collectible invoices matching an invoice number or shop name
 *  (for cash/credit pickers that must work at tens of thousands of
 *  invoices). Held, disputed and human-review bills are excluded —
 *  nobody may allocate cash or credit against a paused bill — and
 *  `collectible` is the outstanding remainder, not the face value. */
export async function lookupInvoices(distributorId: number, query: string) {
  const like = `%${query.toLowerCase()}%`;
  return q<{ id: number; number: string; shop_name: string; amount: number; credited_total: number; allocated_total: number;
    collectible: number; pending_adjustments: number; status: string; due_date: string }>(
    `SELECT f.id, f.number, s.name AS shop_name, f.amount, f.credited_total, f.allocated_total,
            greatest(f.accounting_remainder, 0) AS collectible,
            f.pending_adjustments, f.status, f.due_date
     FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
     WHERE s.distributor_id = $1 AND f.status = 'OPEN' AND greatest(f.accounting_remainder, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
       AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN')
       AND (lower(f.number) LIKE $2 OR lower(s.name) LIKE $2)
     ORDER BY (lower(f.number) = lower($3)) DESC, f.due_date LIMIT 20`,
    [distributorId, like, query]
  );
}

/** v0.22.0 — what is waiting for a person to check (not collected yet). */
export async function pendingChecks(distributorId: number) {
  await expireStaleBkashAttempts(distributorId);
  const r = await qOne<{ cash_n: number; cash_sum: number; notes_n: number; notes_sum: number; visits_n: number; bkash_n: number; bkash_sum: number }>(
    // v0.28.0 (FIN-10): cash entries, the rows Settlement lists under "Cash
    // to verify" (listPendingCashPayments) — including cash reported
    // without a bill, which the invoice view cannot see. cashN counts
    // entries, not bills.
    `SELECT
       (SELECT count(*)::int FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id JOIN shops s ON s.id = coalesce(i.shop_id, p.shop_id)
          WHERE s.distributor_id = $1 AND p.source = 'CASH' AND NOT p.matched
            AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id = p.id)) AS cash_n,
       (SELECT coalesce(sum(p.amount),0)::bigint FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id JOIN shops s ON s.id = coalesce(i.shop_id, p.shop_id)
          WHERE s.distributor_id = $1 AND p.source = 'CASH' AND NOT p.matched
            AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id = p.id)) AS cash_sum,
       (SELECT count(*)::int FROM invoice_adjustments WHERE distributor_id = $1 AND status = 'submitted') AS notes_n,
       (SELECT coalesce(sum(amount),0)::bigint FROM invoice_adjustments WHERE distributor_id = $1 AND status = 'submitted') AS notes_sum,
       (SELECT count(*)::int FROM field_visits WHERE distributor_id = $1 AND reviewed_at IS NULL) AS visits_n,
       (SELECT count(*)::int FROM payment_attempts pa JOIN invoices i ON i.id = pa.invoice_id JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1 AND pa.status = 'pending_verification') AS bkash_n,
       (SELECT coalesce(sum(pa.amount),0)::bigint FROM payment_attempts pa JOIN invoices i ON i.id = pa.invoice_id JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = $1 AND pa.status = 'pending_verification') AS bkash_sum`,
    [distributorId]
  );
  return { cashN: Number(r?.cash_n ?? 0), cashSum: Number(r?.cash_sum ?? 0), notesN: Number(r?.notes_n ?? 0), notesSum: Number(r?.notes_sum ?? 0), visitsN: Number(r?.visits_n ?? 0),
    bkashPendingN: Number(r?.bkash_n ?? 0), bkashPendingSum: Number(r?.bkash_sum ?? 0) };
}

/** v0.22.0 — sidebar counts without loading every row. `shops` is
 *  retailers with money still owed (the Retailers page's "Owing
 *  money" definition, owed > 0), not every shop on file; `disputes`
 *  is invoices needing a person (open dispute or human-review
 *  escalation, once per invoice) for the Agreements badge.
 *  `due` is the Follow-up list itself (app/dashboard/queue): every
 *  non-settled bill with money still owed — including bills not due
 *  yet and held bills (disputed / on hold / with a person, listed
 *  last there). It used to count status='OPEN' only, so opening a
 *  dispute dropped the badge (11 → 10) while its description said
 *  held bills are included; count and description now agree, and a
 *  bill leaves the count only when it settles or nothing is owed. */
export async function sidebarCounts(distributorId: number): Promise<{ shops: number; due: number; disputes: number }> {
  const r = await qOne<{ shops: number; due: number; disputes: number }>(
    `WITH owing AS (
       -- One pass over this workspace's bills. The remainder is the ledger
       -- view's own formula (bill - verified money - credits); the view is
       -- asked only about a settled bill that still shows money owed, which
       -- may be held for historical review.
       SELECT i.shop_id FROM invoices i LEFT JOIN (
           SELECT a.invoice_id, sum(a.amount) AS total FROM allocated_payments a
             JOIN invoices mine ON mine.id = a.invoice_id WHERE mine.distributor_id = $1 GROUP BY a.invoice_id) paid ON paid.invoice_id = i.id
        WHERE i.distributor_id = $1 AND i.amount - coalesce(paid.total, 0) - i.credited_total > 0
          AND (i.status <> 'SETTLED' OR (SELECT f.status FROM invoice_financial_state f WHERE f.id = i.id) <> 'SETTLED'))
     SELECT (SELECT count(DISTINCT shop_id)::int FROM owing) AS shops,
            (SELECT count(*)::int FROM owing) AS due,
            (SELECT count(DISTINCT i.id)::int FROM invoices i
              WHERE i.distributor_id = $1
                AND (i.status = 'DISPUTED'
                     OR EXISTS (SELECT FROM escalations e
                                 WHERE e.invoice_id = i.id AND e.status = 'OPEN'))) AS disputes`,
    [distributorId]
  );
  return { shops: Number(r?.shops ?? 0), due: Number(r?.due ?? 0), disputes: Number(r?.disputes ?? 0) };
}

/** Original invoice due dates before a late-delivery shift (v0.23.9
 *  retest): applyDeliveryShift moves invoices.due_date itself, so the
 *  ledger and evidence showed only the shifted date with no trace of
 *  the entered one (entered 5 Dec, evidence read 9 Dec). The first
 *  delivery decision per invoice records originalDueDate; surfaces
 *  label "due <shifted> (moved from <original>)". Invoices never
 *  shifted are absent from the map. */
export async function originalDueDates(distributorId: number): Promise<Map<number, string>> {
  const rows = await q<{ invoice_id: number; original_due_date: string }>(
    `SELECT DISTINCT ON (i.id) i.id AS invoice_id,
            d.decision->>'originalDueDate' AS original_due_date
       FROM deliveries d
       JOIN promises p ON p.id = d.promise_id
       JOIN invoices i ON i.id = p.invoice_id
      WHERE i.distributor_id = $1
        AND d.decision->>'originalDueDate' IS NOT NULL
      ORDER BY i.id, d.id`,
    [distributorId]
  );
  return new Map(rows.map((r) => [Number(r.invoice_id), String(r.original_due_date).slice(0, 10)]));
}

// Original cash declaration is the idempotency boundary. Lock payment first,
// then invoice, as in confirmCashPaymentAtomic. Read totals AFTER waiting.
export async function assignConfirmedCash(tenant: number, actor: number, input: {
  paymentId: number; invoiceId: number; version: number; amount: number; reason: string;
}) {
  const {paymentId, invoiceId, version, amount, reason} = input;
  return withTx(async client => {
    const payment = await qOne<PaymentRow>(`
      SELECT p.* FROM payments p JOIN shops s ON s.id=p.shop_id
      JOIN users u ON u.distributor_id=s.distributor_id CROSS JOIN dataset_settings d
      WHERE p.id=$1 AND s.distributor_id=$2 AND u.id=$3 AND u.active AND u.role='admin'
        AND p.source='CASH' AND p.matched AND p.amount=$4 AND p.amount>0
        AND (p.environment='operational' OR (p.environment='demo' AND d.disposable))
        AND NOT EXISTS (SELECT FROM allocation_reversals WHERE payment_id=p.id)
      FOR UPDATE OF p`, [paymentId, tenant, actor, amount], client);
    if (!payment) return {error:"Confirmed cash unavailable. Refresh Settlement."};
    // P1 (v0.22.4): a receipt with split-allocation records must never
    // be linked whole to an invoice through this legacy path — the
    // child payments already represent that money, so linking the
    // parent would count it twice. Reject unconditionally (even if
    // every split line was later reversed): the split path remains
    // available for the remainder, so no legitimate action is lost.
    const split = await qOne<{n:number}>(`
      SELECT count(*)::int AS n FROM cash_assignments
      WHERE payment_id=$1 AND allocation_payment_id IS NOT NULL`, [paymentId], client);
    if (Number(split?.n ?? 0) > 0)
      return {error:"Cash already allocated. Review the payment history."};
    if (payment.invoice_id !== null) {
      const prior = await qOne<{code:string}>(`
        SELECT e.code FROM cash_assignments a JOIN agreement_evidence e USING(payment_id,invoice_id)
        WHERE a.payment_id=$1 AND a.invoice_id=$2 AND a.actor_id=$3 AND a.prior_version=$4
          AND a.reason=$5 AND e.kind='payment'`, [paymentId,invoiceId,actor,version,reason], client);
      return prior && payment.invoice_id === invoiceId ? {code:prior.code, duplicate:true}
        : {error:"Cash already allocated. Review the payment history."};
    }
    const locked = await client.query("SELECT id FROM invoices WHERE id=$1 AND shop_id=$2 FOR UPDATE",
      [invoiceId,payment.shop_id]);
    if (!locked.rowCount) return {error:"Invoice unavailable for this shop."};
    const state = await qOne<InvoiceRow>("SELECT * FROM invoice_financial_state WHERE id=$1",[invoiceId],client);
    if (!state || state.status !== "OPEN" || state.balance_version !== version)
      return {error:"Invoice changed or on hold. Refresh and review the balance."};
    if (Number(state.pending_declarations) || Number(state.pending_adjustments) ||
        (await client.query(`SELECT FROM payment_attempts WHERE invoice_id=$1
          AND (status IN ('executed','pending_verification') OR (status='created' AND reserved_until>now()))
          UNION ALL SELECT FROM payment_reconciliations WHERE invoice_id=$1 AND status='OPEN' LIMIT 1`,[invoiceId])).rowCount)
      return {error:"Resolve pending cash, credit or provider activity first."};
    const remaining = Number(state.collectible) - amount;
    if (!Number.isSafeInteger(remaining) || remaining < 0)
      return {error:"The whole payment must fit the collectible balance."};

    // Naming matched fires payment_balance_version for the newly linked invoice.
    await client.query("UPDATE payments SET invoice_id=$1, matched=true WHERE id=$2",[invoiceId,paymentId]);
    await client.query(`INSERT INTO cash_assignments
      (payment_id,invoice_id,shop_id,actor_id,amount,prior_version,remaining,reason)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,[paymentId,invoiceId,payment.shop_id,actor,amount,version,remaining,reason]);
    const code = await issueEvidence(client,"payment",invoiceId,paymentId,amount,dhakaTodayISO(),"owner-confirmed cash allocation");
    if (!remaining) await settleInvoiceTx(client,invoiceId); else await closeFulfilledPromisesTx(client,invoiceId);
    return {code,duplicate:false};
  });
}

// Split allocation (v0.22.3): one confirmed cash receipt distributed
// across several same-shop invoices, or partially allocated leaving
// a remainder unallocated. The owner enters every line amount —
// nothing is ever allocated automatically or guessed. Each line
// becomes a child payment row (matched, linked to its invoice) so
// allocated_payments, balances, receipts and the existing reversal
// flow work unchanged; cash_assignments keeps one append-only audit
// row per line. The whole request is one transaction: any rejected
// line rolls back every line. requestKey makes retries idempotent:
// the same key with the same lines returns the original receipts,
// the same key with different lines is a conflict. Reversing a line
// through reverseAllocation un-matches its child payment, which
// restores both the invoice balance and the receipt remainder.
export async function assignConfirmedCashSplit(tenant: number, actor: number, input: {
  paymentId: number; amount: number; reason: string; requestKey: string;
  lines: { invoiceId: number; version: number; amount: number }[];
}) {
  const {paymentId, amount, reason, requestKey} = input;
  const lines = [...input.lines].sort((a, b) => a.invoiceId - b.invoiceId);
  return withTx(async client => {
    const payment = await qOne<PaymentRow>(`
      SELECT p.* FROM payments p JOIN shops s ON s.id=p.shop_id
      JOIN users u ON u.distributor_id=s.distributor_id CROSS JOIN dataset_settings d
      WHERE p.id=$1 AND s.distributor_id=$2 AND u.id=$3 AND u.active AND u.role='admin'
        AND p.source='CASH' AND p.matched AND p.amount=$4 AND p.amount>0
        AND (p.environment='operational' OR (p.environment='demo' AND d.disposable))
        AND NOT EXISTS (SELECT FROM allocation_reversals WHERE payment_id=p.id)
      FOR UPDATE OF p`, [paymentId, tenant, actor, amount], client);
    if (!payment) return {error:"Confirmed cash unavailable. Refresh Settlement."};
    if (payment.invoice_id !== null)
      return {error:"Cash already allocated. Review the payment history."};

    const alreadyAllocated = await receiptAllocatedTx(client, paymentId);
    const remainderBefore = payment.amount - alreadyAllocated;

    // Idempotent retry: this request key already landed.
    const prior = (await client.query(`
      SELECT ca.invoice_id, ca.amount, ca.prior_version, ca.actor_id, ca.reason, e.code
      FROM cash_assignments ca
      LEFT JOIN agreement_evidence e ON e.payment_id=ca.allocation_payment_id AND e.kind='payment'
      WHERE ca.payment_id=$1 AND ca.request_key=$2 ORDER BY ca.invoice_id`,
      [paymentId, requestKey])).rows;
    if (prior.length) {
      const same = prior.length === lines.length && prior.every((row, i) =>
        row.invoice_id === lines[i].invoiceId && row.amount === lines[i].amount &&
        row.prior_version === lines[i].version && row.actor_id === actor && row.reason === reason);
      if (!same) return {error:"This allocation request was already used with different amounts. Refresh Settlement."};
      const allocated = lines.reduce((sum, l) => sum + l.amount, 0);
      return {codes: prior.map(r => r.code as string), duplicate:true, allocated, remainder: remainderBefore};
    }

    const total = lines.reduce((sum, l) => sum + l.amount, 0);
    if (!lines.length || total <= 0 || total > remainderBefore)
      return {error:"Allocation amounts exceed the unallocated remainder. Refresh Settlement."};

    // Lock every invoice in id order (deadlock-safe), then validate
    // every line before writing anything.
    const states = new Map<number, InvoiceRow>();
    for (const line of lines) {
      const locked = await client.query("SELECT id FROM invoices WHERE id=$1 AND shop_id=$2 FOR UPDATE",
        [line.invoiceId, payment.shop_id]);
      if (!locked.rowCount) return {error:"Invoice unavailable for this shop."};
      const state = await qOne<InvoiceRow>("SELECT * FROM invoice_financial_state WHERE id=$1",[line.invoiceId],client);
      if (!state || state.status !== "OPEN" || state.balance_version !== line.version)
        return {error:"Invoice changed or on hold. Refresh and review the balance."};
      if (Number(state.pending_declarations) || Number(state.pending_adjustments) ||
          (await client.query(`SELECT FROM payment_attempts WHERE invoice_id=$1
            AND (status IN ('executed','pending_verification') OR (status='created' AND reserved_until>now()))
            UNION ALL SELECT FROM payment_reconciliations WHERE invoice_id=$1 AND status='OPEN' LIMIT 1`,[line.invoiceId])).rowCount)
        return {error:"Resolve pending cash, credit or provider activity first."};
      if (line.amount > Number(state.collectible))
        return {error:"An allocation amount exceeds its invoice balance. Refresh and review."};
      states.set(line.invoiceId, state);
    }

    const codes: string[] = [];
    for (const line of lines) {
      const child = await client.query(`
        INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched,paid_at,idempotency_key,environment)
        VALUES($1,$2,$3,'CASH',$4,true,$5,$6,$7) RETURNING id`,
        [line.invoiceId, payment.shop_id, line.amount,
         `Split allocation from cash #${paymentId} · ${payment.reference}`,
         payment.paid_at, `cash-split:${paymentId}:${requestKey}:${line.invoiceId}`,
         payment.environment ?? "operational"]);
      const childId = child.rows[0].id as number;
      const remaining = Number(states.get(line.invoiceId)!.collectible) - line.amount;
      await client.query(`INSERT INTO cash_assignments
        (payment_id,invoice_id,shop_id,actor_id,amount,prior_version,remaining,reason,allocation_payment_id,request_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [paymentId,line.invoiceId,payment.shop_id,actor,line.amount,line.version,remaining,reason,childId,requestKey]);
      codes.push(await issueEvidence(client,"payment",line.invoiceId,childId,line.amount,dhakaTodayISO(),"owner-confirmed split cash allocation"));
      if (!remaining) await settleInvoiceTx(client,line.invoiceId); else await closeFulfilledPromisesTx(client,line.invoiceId);
    }
    return {codes, duplicate:false, allocated:total, remainder:remainderBefore-total};
  });
}

/** Existence check without loading every user row (auth hot path). */
export async function anyUsersExist(): Promise<boolean> {
  const row = await qOne<{ exists: boolean }>("SELECT EXISTS(SELECT 1 FROM users) AS exists");
  return row?.exists === true;
}
