import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDeliveryRule, cashOutcome, isoWeekKey, checkPromiseLock, shiftDueDate, applyDeliveryRule, validatePromiseDate, promiseOptions, instalmentPlanDates, type DeliveryRule } from "./rules.ts";
import { canonicaliseBDPhone } from "./phones.ts";
import { dhakaTodayISO, isPromiseExpired } from "./dates.ts";
import { isRealCalendarDate } from "./importRows.ts";
import { receiptHash, verifyReceiptHashKind, generateReceiptCode, type ReceiptHashKind } from "./receipts.ts";
import { formatTaka } from "./format.ts";

// SQLite for local/dev (zero-config). The schema in lib/schema.sql is plain
// SQL and the repository functions below are the only data access points, so
// moving to hosted Postgres (Supabase) later is a db.ts rewrite, not an app rewrite.

const DB_PATH =
  process.env.DATABASE_FILE ??
  path.join(process.cwd(), "data", "duemate.db");

let db: DatabaseSync | null = null;

// The schema file sits next to this module. Resolve it relative to the
// module file first (works no matter which directory the server starts
// from); fall back to the working-directory path for older runtimes.
function schemaPath(): string {
  try {
    return path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql");
  } catch {
    return path.join(process.cwd(), "lib", "schema.sql");
  }
}

function ensureColumn(table: string, column: string, ddl: string): void {
  const cols = db!
    .prepare(`PRAGMA table_info(${table})`)
    .all() as unknown as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db!.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

// v0.11.18, review P1: old databases were seeded BEFORE the demo-staff
// gate (v0.11.17) and still hold demo-staff-d1 / demo-staff-d2 with
// published passwords. The gate only protects fresh seeds — re-running
// the seed on an old database exits at once ("Already seeded"), so
// nothing ever removed them. On every startup, disable those two
// known accounts and delete their sessions — UNLESS demo accounts are
// explicitly enabled for a disposable demo environment
// (DUEMATE_SEED_DEMO_STAFF=true). Idempotent: an account that is
// already disabled is left alone, and the console warns only when
// something actually changed. resolveSession (lib/auth.ts) already
// rejects sessions for inactive users, so active=0 alone locks the
// account out; deleting the session rows means no stale session can
// linger either.
export function disableStaleDemoAccounts(): { disabled: number } {
  if (String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() === "true") {
    return { disabled: 0 };
  }
  const ids = db!
    .prepare("SELECT id FROM users WHERE username IN ('demo-staff-d1', 'demo-staff-d2')")
    .all() as unknown as { id: number }[];
  if (ids.length === 0) return { disabled: 0 };
  db!.exec("BEGIN IMMEDIATE");
  try {
    const changed = db!
      .prepare("UPDATE users SET active = 0 WHERE username IN ('demo-staff-d1', 'demo-staff-d2') AND active = 1")
      .run().changes as number;
    for (const { id } of ids) {
      db!.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    }
    db!.exec("COMMIT");
    if (changed > 0) {
      console.warn(
        `[DueMate] Disabled ${changed} published-password demo account(s) (demo-staff-d1/demo-staff-d2) on upgrade — ` +
          "set DUEMATE_SEED_DEMO_STAFF=true only on a disposable demo database to keep them."
      );
    }
    return { disabled: changed };
  } catch (err) {
    db!.exec("ROLLBACK");
    throw err;
  }
}

// v0.11.17, per-distributor auto-call settings: one row per distributor,
// not one global row (id = 1). The old table enforced a single row with
// CHECK (id = 1), which forbids a second row, so SQLite cannot just add
// the column: the table is rebuilt (same columns plus distributor_id,
// UNIQUE on it) inside a transaction; a failure rolls the table back
// untouched. The old global row becomes the distributor 1 row, and every
// other distributor gets a copy of its values (below), so an existing
// database keeps the calling hours it had.
function ensurePerDistributorAutoCallSettings(): void {
  const cols = db!
    .prepare("PRAGMA table_info(auto_call_settings)")
    .all() as unknown as { name: string }[];
  if (!cols.some((c) => c.name === "distributor_id")) {
    db!.exec("BEGIN IMMEDIATE");
    try {
      db!.exec(
        "CREATE TABLE auto_call_settings_new (" +
          "id INTEGER PRIMARY KEY, " +
          "distributor_id INTEGER NOT NULL DEFAULT 1, " +
          "enabled INTEGER NOT NULL DEFAULT 0, " +
          "window_start TEXT NOT NULL DEFAULT '10:00', " +
          "window_end TEXT NOT NULL DEFAULT '18:00', " +
          "days_overdue INTEGER NOT NULL DEFAULT 1, " +
          "max_per_day INTEGER NOT NULL DEFAULT 1, " +
          "updated_at TEXT NOT NULL DEFAULT (datetime('now')), " +
          "UNIQUE (distributor_id))"
      );
      db!.exec(
        "INSERT INTO auto_call_settings_new (id, distributor_id, enabled, window_start, window_end, days_overdue, max_per_day, updated_at) " +
          "SELECT id, 1, enabled, window_start, window_end, days_overdue, max_per_day, updated_at FROM auto_call_settings"
      );
      db!.exec("DROP TABLE auto_call_settings");
      db!.exec("ALTER TABLE auto_call_settings_new RENAME TO auto_call_settings");
      db!.exec("COMMIT");
    } catch (err) {
      db!.exec("ROLLBACK");
      throw err;
    }
  }
  // One row per distributor (idempotent): a distributor with no row yet
  // gets the distributor 1 values as its starting point: the old global
  // values on an upgraded database, the defaults on a fresh one.
  db!.exec(
    "INSERT INTO auto_call_settings (distributor_id, enabled, window_start, window_end, days_overdue, max_per_day) " +
      "SELECT d.id, s.enabled, s.window_start, s.window_end, s.days_overdue, s.max_per_day " +
      "FROM distributors d JOIN auto_call_settings s ON s.distributor_id = 1 " +
      "WHERE d.id <> 1 AND NOT EXISTS (SELECT 1 FROM auto_call_settings x WHERE x.distributor_id = d.id)"
  );
}

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  const schema = readFileSync(schemaPath(), "utf8");
  db.exec(schema);
  // v0.11.0, Phase 3 item 3e: the distributors the seed ships must
  // exist BEFORE any shop insert, or the shops.distributor_id foreign
  // key fails. INSERT OR IGNORE (same ids and names the seed writes)
  // makes this safe to run on every open: a database the seed already
  // filled is untouched, and a fresh database always has distributor
  // 1 — the default every createShop relies on.
  db.exec(
    "INSERT OR IGNORE INTO distributors (id, name) VALUES " +
      "(1, 'DueMate demo distributor'), (2, 'Demo Distributor 2')"
  );
  // Databases created before the FK existed keep working, but say so
  // loudly once: their shops table cannot enforce distributor_id.
  const shopFk = db.prepare("PRAGMA foreign_key_list(shops)").all() as unknown as {
    from: string;
  }[];
  if (!shopFk.some((f) => f.from === "distributor_id")) {
    console.warn(
      "[DueMate] WARNING: this database predates the shops.distributor_id foreign key " +
        "(v0.11.0 Phase 3 item 3e) — delete data/duemate.db and re-seed to get it."
    );
  }
  // Migrations for DBs created before these columns existed (SQLite has no
  // ADD COLUMN IF NOT EXISTS, so check pragma table_info first).
  ensureColumn("calls", "stream_token", "TEXT NOT NULL DEFAULT ''");
  // v0.11.14, auto-call: who placed the call (manual tap vs calling
  // server). Pre-existing rows keep 'manual' from the column default.
  ensureColumn("calls", "source", "TEXT NOT NULL DEFAULT 'manual'");
  ensureColumn("promises", "delivery_late_days", "INTEGER NOT NULL DEFAULT 0");
  // v0.12.0, §16 item 4: the promised_date BEFORE the first delivery
  // shift, so a re-applied shift always recomputes from the original
  // date and never shifts twice.
  ensureColumn("promises", "original_promised_date", "TEXT NOT NULL DEFAULT ''");
  // v0.17.0, F-01: when a LOCKED promise expired ('' = never expired).
  ensureColumn("promises", "expired_at", "TEXT NOT NULL DEFAULT ''");
  ensureColumn("shops", "delivery_rule", `TEXT NOT NULL DEFAULT '{"shiftPerLateDay":1,"maxShiftDays":7}'`);
  ensureColumn("shops", "distributor_id", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn("disputes", "category", "TEXT NOT NULL DEFAULT 'OTHER'");
  ensureColumn("disputes", "resolution_note", "TEXT NOT NULL DEFAULT ''");
  ensureColumn("receipts", "hash", "TEXT NOT NULL DEFAULT ''");
  ensureColumn("payments", "paid_at", "TEXT NOT NULL DEFAULT (datetime('now'))");
  // v0.11.0, Phase 1 item 1d: the bKash attempt a payment settled.
  ensureColumn("payments", "attempt_id", "INTEGER REFERENCES payment_attempts(id)");
  // v0.11.13, offline cash: the shop for invoice-less payments.
  // Added to old DBs the same way; invoice-attached rows keep NULL.
  ensureColumn("payments", "shop_id", "INTEGER REFERENCES shops(id)");
  // v0.11.0, Phase 1 item 1d: one bKash paymentID per attempt, enforced
  // at the database level on DBs created before schema.sql declared it
  // UNIQUE. Partial index (NULL paymentIDs — attempts not yet created
  // at bKash — are exempt). If an old DB somehow held a duplicate
  // paymentID this throws at startup, loudly, instead of silently
  // allowing two attempts to claim one checkout.
  db!.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_attempts_bkash_payment_id " +
      "ON payment_attempts(bkash_payment_id) WHERE bkash_payment_id IS NOT NULL"
  );
  // v0.11.2, bKash reservations (review P1 1a): a checkout attempt
  // reserves its amount against the invoice balance for 30 minutes.
  // Rows created before this column existed have NULL reserved_until
  // and reserve nothing — no phantom reservations on old databases.
  ensureColumn("payment_attempts", "reserved_until", "TEXT");
  // v0.11.0, Phase 2 item 2f: cash idempotency key (client-supplied,
  // stored UNIQUE so a retried submission can never record twice).
  ensureColumn("payments", "idempotency_key", "TEXT");
  db!.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency_key " +
      "ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL"
  );
  // v0.11.0, Phase 2 item 2d: permission provenance — who granted the
  // call permission, when, and for what scope. Pre-existing rows get
  // captured_by 'legacy' from the column default (their grant predates
  // provenance); new grants record the signed-in staff username.
  ensureColumn("shop_permissions", "captured_by", "TEXT NOT NULL DEFAULT 'legacy'");
  ensureColumn("shop_permissions", "captured_at", "TEXT");
  ensureColumn("shop_permissions", "scope", "TEXT NOT NULL DEFAULT 'ai-calls'");
  // v0.11.16, tenant isolation (review P0): every staff account
  // belongs to exactly one distributor; the column defaults to 1 so
  // accounts created before it existed keep working as distributor 1.
  ensureColumn("users", "distributor_id", "INTEGER NOT NULL DEFAULT 1");
// v0.11.17, per-distributor auto-call settings: one row per distributor
// (see ensurePerDistributorAutoCallSettings above - it rebuilds the old
// single-row table and copies the old global row values per distributor).
ensurePerDistributorAutoCallSettings();
  // v0.11.18, review P1: disable published-password demo accounts
  // left behind by pre-gate seeds (see disableStaleDemoAccounts).
  disableStaleDemoAccounts();
  // v0.11.16, consent provenance (review P1 item 5): how the calling
  // permission was captured, and when a grant was withdrawn. Pre-existing
  // rows keep 'staff-toggle' (the only channel that existed) and NULL
  // withdrawn_at (a grant that was never revoked).
  ensureColumn("shop_permissions", "channel", "TEXT NOT NULL DEFAULT 'staff-toggle'");
  ensureColumn("shop_permissions", "withdrawn_at", "TEXT");
  // v0.11.8, gap 3: escalations get an assignee (a staff username).
  ensureColumn("escalations", "assignee", "TEXT NOT NULL DEFAULT ''");
  // v0.11.0, Phase 2 item 2e: the agreed delivery date a delay is
  // measured against (actual delivery_date minus this date, floor 0).
  ensureColumn("deliveries", "expected_delivery_date", "TEXT NOT NULL DEFAULT ''");
  // v0.15.0, Batch 4, audit J-P1-11: delivery evidence has a type
  // (note | photo) and a photo reference. Pre-existing rows keep
  // 'note' with an empty path — their free-text evidence still shows
  // as a legacy note, and a row with neither is flagged as having no
  // evidence wherever deliveries render.
  ensureColumn("deliveries", "evidence_type", "TEXT NOT NULL DEFAULT 'note'");
  ensureColumn("deliveries", "evidence_photo_path", "TEXT NOT NULL DEFAULT ''");
  // v0.11.0, Phase 2 item 2a(i): canonicalise phones already stored.
  // Shops written before canonicalisation may hold +88017… or 88017…;
  // folding them to the 01… form here makes the cross-distributor sum
  // (which matches on phone) see one retailer, not three spellings.
  // No UNIQUE constraint on phones, so two spellings of one retailer
  // folding together is safe — that IS the shared-cap identity.
  for (const s of db!
    .prepare("SELECT id, phone FROM shops")
    .all() as unknown as { id: number; phone: string }[]) {
    const canonical = canonicaliseBDPhone(s.phone);
    if (canonical !== s.phone) {
      db!.prepare("UPDATE shops SET phone = ? WHERE id = ?").run(canonical, s.id);
    }
  }
  return db;
}

// Close the singleton connection (v0.11.9). Tests call this in their
// `after` hooks before deleting their throwaway temp dir: on Windows an
// open SQLite file cannot be deleted (Linux happily unlinks open
// files), so the connection must be closed first. Safe to call when no
// connection was opened, and safe to call twice — getDb() simply
// reopens on next use.
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export interface ShopRow {
  id: number;
  name: string;
  phone: string;
  weekly_cap: number;
  delivery_rule: string;
  distributor_id: number;
}

export interface DistributorRow {
  id: number;
  name: string;
}

export function listDistributors(): DistributorRow[] {
  return plain<DistributorRow>(
    getDb().prepare("SELECT * FROM distributors ORDER BY id").all()
  );
}

/** The distributor a shop belongs to, by name — null when unknown. */
export function getDistributorNameForShop(shopId: number): string | null {
  const row = getDb()
    .prepare(
      `SELECT d.name AS name FROM shops s
       LEFT JOIN distributors d ON d.id = s.distributor_id
       WHERE s.id = ?`
    )
    .get(shopId) as unknown as { name: string | null } | undefined;
  return row?.name ?? null;
}

/** A shop's Two-Way Promise delivery rule, parsed with a safe fallback. */
export function getShopRule(shopId: number): DeliveryRule {
  const row = getDb()
    .prepare("SELECT delivery_rule FROM shops WHERE id = ?")
    .get(shopId) as unknown as { delivery_rule: string } | undefined;
  return parseDeliveryRule(row?.delivery_rule);
}

/** The retailer's own weekly Promise Lock cap (v0.11.8, gap 2): the
 *  retailer sets it for their own shop — staff only set the starting
 *  value when the shop is created. The lock in /api/promises reads
 *  shops.weekly_cap live, so a new cap applies to the very next
 *  promise. Whole taka only; callers validate non-negative first.
 *
 *  v0.12.0, §16 item 3 — SYNC ACROSS DISTRIBUTORS: retailer identity
 *  is the shop phone number, so one retailer can hold shops under
 *  several distributors. Updating the cap on one shop updates EVERY
 *  shop sharing that phone, or the cross-distributor Lock is
 *  meaningless — each distributor would enforce a different cap for
 *  the same shop. A shop with no phone updates only itself. */
export function setShopWeeklyCap(shopId: number, weeklyCap: number): void {
  const shop = getDb()
    .prepare("SELECT phone FROM shops WHERE id = ?")
    .get(shopId) as unknown as { phone: string } | undefined;
  const cap = Math.floor(weeklyCap);
  if (shop?.phone) {
    getDb().prepare("UPDATE shops SET weekly_cap = ? WHERE phone = ?").run(cap, shop.phone);
  } else {
    getDb().prepare("UPDATE shops SET weekly_cap = ? WHERE id = ?").run(cap, shopId);
  }
}

export function setShopRule(shopId: number, rule: DeliveryRule): void {
  getDb()
    .prepare("UPDATE shops SET delivery_rule = ? WHERE id = ?")
    .run(JSON.stringify(rule), shopId);
}

export interface InvoiceRow {
  id: number;
  shop_id: number;
  number: string;
  amount: number;
  due_date: string;
  status: string;
}

// node:sqlite returns null-prototype row objects, which React Server
// Components cannot serialize into client-component props. Normalise every
// row into a plain object before it leaves this module.
function plain<T>(rows: unknown[]): T[] {
  return (rows as Record<string, unknown>[]).map((r) => ({ ...r }) as T);
}

export function listShops(distributorId?: number): ShopRow[] {
  // v0.11.16, tenant isolation (review P0): a distributor's staff see
  // only their own distributor's shops. No argument keeps the old
  // global read — used only by server internals that are not
  // tenant-scoped (the retailer page, the cross-tenant Lock sum) and
  // by tests; every staff-facing route/page must pass the session
  // user's distributor id.
  if (distributorId === undefined) {
    return plain<ShopRow>(getDb().prepare("SELECT * FROM shops ORDER BY id").all());
  }
  return plain<ShopRow>(
    getDb().prepare("SELECT * FROM shops WHERE distributor_id = ? ORDER BY id").all(distributorId)
  );
}

export function listInvoices(distributorId?: number): InvoiceRow[] {
  if (distributorId === undefined) {
    return plain<InvoiceRow>(
      getDb().prepare("SELECT * FROM invoices ORDER BY due_date").all()
    );
  }
  return plain<InvoiceRow>(
    getDb()
      .prepare(
        `SELECT i.* FROM invoices i JOIN shops s ON s.id = i.shop_id
         WHERE s.distributor_id = ? ORDER BY i.due_date`
      )
      .all(distributorId)
  );
}

export function createShop(name: string, phone: string, weeklyCap: number, distributorId = 1): number {
  // Phones are stored canonical (01XXXXXXXXX) at write time — see
  // lib/phones.ts. An empty phone stays empty: a shop imported with no
  // phone is unlinked to any retailer (it can never share a cap with
  // another shop, and the import confirm gate already flags it
  // uncertain for a human to fix).
  const info = getDb()
    .prepare("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)")
    .run(name, canonicaliseBDPhone(phone), weeklyCap, distributorId);
  return Number(info.lastInsertRowid);
}

/** v0.17.0, F-08: true when another shop already uses this phone.
 *  The check is deliberately cross-distributor and runs on the
 *  canonical form — the Lock sums by phone across distributors (see
 *  lockedTotalForShop), so +880/880/01 spellings of one number are
 *  the same retailer and a duplicate in ANY distributor shares the
 *  cap. An empty phone never matches: shops with no phone are
 *  unlinked to any retailer. The caller only learns that a duplicate
 *  exists — never the other shop's name, distributor, or locks. */
export function hasShopWithPhone(phone: string, excludeShopId?: number): boolean {
  const canonical = canonicaliseBDPhone(phone);
  if (!canonical) return false;
  const row = getDb()
    .prepare("SELECT id FROM shops WHERE phone = ? AND id <> ? LIMIT 1")
    .get(canonical, excludeShopId ?? -1) as unknown as { id: number } | undefined;
  return !!row;
}

export function createInvoice(
  shopId: number,
  number: string,
  amount: number,
  dueDate: string
): number {
  const info = getDb()
    .prepare(
      "INSERT INTO invoices (shop_id, number, amount, due_date) VALUES (?, ?, ?, ?)"
    )
    .run(shopId, number, amount, dueDate);
  return Number(info.lastInsertRowid);
}

export interface ImportConfirmInput {
  shopName: string;
  number: string;
  amount: number;
  dueDate: string;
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
export function confirmImportAtomic(
  rows: ImportConfirmInput[],
  distributorId: number
): ImportConfirmResult {
  const shops = listShops(distributorId);
  const shopByName = new Map(shops.map((s) => [s.name.toLowerCase(), s.id]));
  const existingNumbers = new Set(listInvoices().map((i) => i.number.toUpperCase()));
  const seenInBatch = new Set<string>();
  const valid: ImportConfirmInput[] = [];
  const skipped: string[] = [];
  const errors: { row: string; error: string }[] = [];
  for (const r of rows) {
    const shopName = String(r.shopName ?? "").trim();
    const number = String(r.number ?? "").trim().toUpperCase();
    const amount = Number(r.amount);
    const dueDate = String(r.dueDate ?? "");
    const label = number || shopName || "row";
    let error: string | null = null;
    if (!shopName) error = "shop name is required";
    else if (!number) error = "invoice number is required";
    else if (!Number.isFinite(amount) || amount <= 0) error = "amount must be a positive number";
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) error = "dueDate must be a real date in yyyy-mm-dd form";
    else if (!isRealCalendarDate(dueDate)) error = `dueDate "${dueDate}" is not a real calendar date`;
    else if (existingNumbers.has(number) || seenInBatch.has(number)) {
      error = `invoice ${number} already exists — skipped, never overwritten`;
    }
    if (error) {
      skipped.push(label);
      errors.push({ row: label, error });
      continue;
    }
    seenInBatch.add(number);
    valid.push({ shopName, number, amount, dueDate });
  }
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    let created = 0;
    const warnings: string[] = [];
    for (const r of valid) {
      let shopId = shopByName.get(r.shopName.toLowerCase());
      if (!shopId) {
        shopId = createShop(r.shopName, "", 50000, distributorId);
        shopByName.set(r.shopName.toLowerCase(), shopId);
        // v0.14.0, Batch 3, audit J-P1-14: an import-created shop has
        // no phone at all — say so now, not at call time mid-queue.
        warnings.push(`Shop “${r.shopName}” was created with no phone — calls + WhatsApp off.`);
      }
      createInvoice(shopId, r.number, r.amount, r.dueDate);
      created++;
    }
    conn.exec("COMMIT");
    return { created, skipped, errors, warnings };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back — nothing to do.
    }
    throw e;
  }
}

/** True when a distributor's data is exactly the demo seed (v0.12.0,
 *  §16 item 11): every shop and invoice is one of the seeded names /
 *  numbers. The "Demo data" badge is shown only then — once a real
 *  shop or invoice exists, the data is no longer (only) demo data and
 *  the badge goes away. A heuristic by necessity: the seed writes no
 *  marker column, so the seeded names/numbers ARE the marker. */
export function isDemoSeedData(distributorId: number): boolean {
  const seedShops = new Set(["Rahela Store", "Karim Traders", "Alam Store", "New Market Store"]);
  const seedInvoices = new Set(["INV-218", "INV-219", "INV-221", "INV-223", "INV-225"]);
  const shops = listShops(distributorId);
  const invoices = listInvoices(distributorId);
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
export function demoEntryAvailable(): { available: boolean; username?: string } {
  if (String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() !== "true") {
    return { available: false };
  }
  const user = getUserByUsername("demo-staff-d1");
  if (!user || user.active !== 1) return { available: false };
  if (!isDemoSeedData(1)) return { available: false };
  return { available: true, username: "demo-staff-d1" };
}

export interface PaymentRow {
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
  // schema.sql and listPayments selects *, so it is present at runtime.
  paid_at: string;
  created_at: string;
}

export function recordPayment(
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
): number {
  const info = getDb()
    .prepare(
      "INSERT INTO payments (invoice_id, shop_id, amount, source, reference, matched, paid_at, attempt_id, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run(
      invoiceId,
      shopId ?? null,
      amount,
      source,
      reference,
      matched ? 1 : 0,
      paidAt ?? dhakaTodayISO(),
      attemptId ?? null,
      idempotencyKey ?? null
    );
  return Number(info.lastInsertRowid);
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
 *  UNMATCHED (matched = 0) — it does NOT settle the invoice and does
 *  NOT count in paidTotalForInvoice until the owner confirms it via
 *  confirmCashPaymentAtomic. Insert + invoice check happen in ONE
 *  transaction (BEGIN IMMEDIATE), so a concurrent submission cannot
 *  record on a stale balance, and a retried submission with the same
 *  idempotency key returns the original result instead of a second
 *  row: the same paymentId — a key reused for a DIFFERENT
 *  invoice/amount is a conflict (ok: false), never a silent match.
 *  A duplicate of a payment the owner has since confirmed reports
 *  the confirmed outcome (installment/settled/overpaid) instead of
 *  "pending"; a duplicate of a still-pending payment reports
 *  "pending". */
export function recordCashPaymentAtomic(
  invoiceId: number,
  amount: number,
  source: string,
  reference: string,
  idempotencyKey: string,
  paidAt?: string
): CashAtomicResult {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const existing = conn
      .prepare("SELECT * FROM payments WHERE idempotency_key = ?")
      .get(idempotencyKey) as unknown as PaymentRow | undefined;
    if (existing) {
      if (existing.invoice_id !== invoiceId || existing.amount !== amount) {
        conn.exec("ROLLBACK");
        return { ok: false, reason: "idempotency key already used for a different payment" };
      }
      const paidRow = conn
        .prepare(
          "SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ? AND matched = 1 AND id <= ?"
        )
        .get(invoiceId, existing.id) as unknown as { total: number };
      const invoice = conn
        .prepare("SELECT * FROM invoices WHERE id = ?")
        .get(invoiceId) as unknown as InvoiceRow | undefined;
      const invoiceAmount = invoice?.amount ?? paidRow.total;
      // A still-pending record is "pending"; one the owner has since
      // confirmed reports its confirmed outcome.
      const { outcome, excess } =
        existing.matched === 1
          ? cashOutcome(paidRow.total, invoiceAmount)
          : { outcome: "pending" as const, excess: 0 };
      conn.exec("COMMIT");
      return {
        ok: true,
        duplicate: true,
        paymentId: existing.id,
        outcome,
        paidTotal: paidRow.total,
        excess,
        remaining: Math.max(0, invoiceAmount - paidRow.total),
      };
    }
    const invoice = conn
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(invoiceId) as unknown as InvoiceRow | undefined;
    if (!invoice) {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "invoice not found" };
    }
    if (invoice.status !== "OPEN") {
      conn.exec("ROLLBACK");
      return { ok: false, reason: `invoice is ${invoice.status.toLowerCase()}` };
    }
    // Pending by design (v0.11.7): matched = 0, no settle — the
    // owner confirms it separately (confirmCashPaymentAtomic).
    const paymentId = recordPayment(invoiceId, amount, source, reference, false, paidAt, null, idempotencyKey);
    const paidTotal = paidTotalForInvoice(invoiceId);
    conn.exec("COMMIT");
    return {
      ok: true,
      duplicate: false,
      paymentId,
      outcome: "pending",
      paidTotal,
      excess: 0,
      remaining: Math.max(0, invoice.amount - paidTotal),
    };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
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
 *  payment is inserted UNMATCHED (matched = 0) — it counts for
 *  nothing until the owner confirms it via confirmCashPaymentAtomic,
 *  which flips it to matched so it counts in the collected totals.
 *  The shop is stored on the payment row (shop_id) since there is no
 *  invoice to reach it through. Same idempotency contract as
 *  recordCashPaymentAtomic: a retried submission with the same key
 *  returns the original payment instead of a second row; a key reused
 *  for a different shop or amount is a conflict. */
export function recordUnreferencedCashAtomic(
  shopId: number,
  amount: number,
  reference: string,
  idempotencyKey: string
): UnreferencedCashResult {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const existing = conn
      .prepare("SELECT * FROM payments WHERE idempotency_key = ?")
      .get(idempotencyKey) as unknown as PaymentRow | undefined;
    if (existing) {
      if (existing.shop_id !== shopId || existing.amount !== amount || existing.invoice_id !== null) {
        conn.exec("ROLLBACK");
        return { ok: false, reason: "idempotency key already used for a different payment" };
      }
      conn.exec("COMMIT");
      return { ok: true, duplicate: true, paymentId: existing.id, amount: existing.amount };
    }
    const shop = conn
      .prepare("SELECT * FROM shops WHERE id = ?")
      .get(shopId) as unknown as ShopRow | undefined;
    if (!shop) {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "shop not found" };
    }
    const paymentId = recordPayment(null, amount, "CASH", reference, false, undefined, null, idempotencyKey, shopId);
    conn.exec("COMMIT");
    return { ok: true, duplicate: false, paymentId, amount };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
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
    }
  | { ok: false; reason: string };

/** Owner confirmation of a staff-recorded cash payment (v0.11.7).
 *  Atomically flips ONE unmatched CASH payment to matched = 1, with
 *  the invoice balance re-checked inside the transaction: the payment
 *  must exist, be a cash payment, and still be unconfirmed, and the
 *  invoice must still be OPEN — anything else is a 409 reason, never
 *  a silent apply. The invoice settles only when matched payments
 *  now cover it in full (same cashOutcome rule as the bKash path);
 *  paying more than the balance still settles it and reports the
 *  excess, never silently swallowed. Conditional on matched = 0, so
 *  two concurrent confirms give one success and one 409. An
 *  unreferenced cash payment (v0.11.13, no invoice) confirms the
 *  same way but settles nothing — it just counts in the collected
 *  totals. */
export function confirmCashPaymentAtomic(paymentId: number): ConfirmCashResult {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const payment = conn
      .prepare("SELECT * FROM payments WHERE id = ?")
      .get(paymentId) as unknown as PaymentRow | undefined;
    if (!payment) {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "payment not found" };
    }
    if (payment.source !== "CASH") {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "payment is not a cash payment" };
    }
    if (payment.matched !== 0) {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "payment is already confirmed" };
    }
    // Unreferenced cash (v0.11.13): no invoice to settle against —
    // confirming it just counts it in the collected totals. The flip
    // is still conditional on matched = 0, so two concurrent confirms
    // give one success and one 409.
    if (payment.invoice_id === null) {
      const flipped = conn
        .prepare("UPDATE payments SET matched = 1 WHERE id = ? AND matched = 0")
        .run(paymentId);
      if (flipped.changes !== 1) {
        conn.exec("ROLLBACK");
        return { ok: false, reason: "payment is already confirmed" };
      }
      conn.exec("COMMIT");
      return {
        ok: true,
        paymentId,
        outcome: "confirmed",
        paidTotal: payment.amount,
        excess: 0,
        remaining: 0,
        settled: false,
      };
    }
    const invoice = conn
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(payment.invoice_id) as unknown as InvoiceRow | undefined;
    if (!invoice) {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "invoice not found" };
    }
    if (invoice.status !== "OPEN") {
      conn.exec("ROLLBACK");
      return { ok: false, reason: `invoice is ${invoice.status.toLowerCase()} — a confirmed payment cannot be applied to it` };
    }
    const flipped = conn
      .prepare("UPDATE payments SET matched = 1 WHERE id = ? AND matched = 0")
      .run(paymentId);
    if (flipped.changes !== 1) {
      conn.exec("ROLLBACK");
      return { ok: false, reason: "payment is already confirmed" };
    }
    const paidTotal = paidTotalForInvoice(payment.invoice_id!);
    const { outcome, excess } = cashOutcome(paidTotal, invoice.amount);
    const settled = outcome !== "installment";
    if (settled) settleInvoice(payment.invoice_id!);
    conn.exec("COMMIT");
    return {
      ok: true,
      paymentId,
      outcome,
      paidTotal,
      excess,
      remaining: Math.max(0, invoice.amount - paidTotal),
      settled,
    };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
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
}

/** Cash the staff recorded but the owner has not confirmed yet
 *  (v0.11.7): unmatched CASH payments, newest first. `recorded_by`
 *  is parsed from the payment reference ("CASH · recorded by
 *  <username>") — the recorder is the authenticated session user,
 *  never a free-text name from the client. Unreferenced cash
 *  (v0.11.13) has no invoice, so the joins are LEFT joins and the
 *  shop comes from the payment row itself. */
export function listPendingCashPayments(distributorId?: number): PendingCashRow[] {
  // v0.11.16, tenant isolation (review P0): scoped to one
  // distributor's shops when an id is given; the unscoped read stays
  // for server internals only. The shop join is COALESCE(invoice's
  // shop, payment's own shop) so unreferenced cash (no invoice) still
  // resolves to its shop.
  const sql =
    distributorId === undefined
      ? `SELECT p.id, p.invoice_id, i.number AS invoice_number, s.name AS shop_name,
                p.amount, p.reference, p.created_at
         FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN shops s ON s.id = COALESCE(i.shop_id, p.shop_id)
         WHERE p.source = 'CASH' AND p.matched = 0
         ORDER BY p.id DESC`
      : `SELECT p.id, p.invoice_id, i.number AS invoice_number, s.name AS shop_name,
                p.amount, p.reference, p.created_at
         FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN shops s ON s.id = COALESCE(i.shop_id, p.shop_id)
         WHERE p.source = 'CASH' AND p.matched = 0 AND s.distributor_id = ?
         ORDER BY p.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  const rows = plain<{
    id: number;
    invoice_id: number | null;
    invoice_number: string | null;
    shop_name: string;
    amount: number;
    reference: string;
    created_at: string;
  }>(
    getDb()
      .prepare(sql)
      .all(...args)
  );
  return rows.map((r) => ({
    id: r.id,
    invoiceId: r.invoice_id ?? null,
    invoiceNumber: r.invoice_number ?? null,
    shopName: r.shop_name,
    amount: r.amount,
    recordedBy: r.reference
      .replace(/^CASH · recorded by /, "")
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
export function recordBkashTrxNote(
  invoiceId: number,
  trxNumber: string,
  recordedBy: string
): number {
  const info = getDb()
    .prepare(
      "INSERT INTO bkash_trx_notes (invoice_id, trx_number, recorded_by) VALUES (?, ?, ?)"
    )
    .run(invoiceId, trxNumber, recordedBy);
  return Number(info.lastInsertRowid);
}

export function listBkashTrxNotes(distributorId?: number): BkashTrxNoteRow[] {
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
         WHERE s.distributor_id = ?
         ORDER BY n.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  const rows = plain<{
    id: number;
    invoice_id: number;
    invoice_number: string;
    shop_name: string;
    trx_number: string;
    recorded_by: string;
    created_at: string;
  }>(
    getDb()
      .prepare(sql)
      .all(...args)
  );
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
export function paymentHistoryForShop(shopId: number): { paidOnTime: number; totalPaid: number } {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN date(p.paid_at) <= i.due_date THEN 1 ELSE 0 END), 0) AS on_time
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
       WHERE i.shop_id = ? AND p.matched = 1`
    )
    .get(shopId) as unknown as { total: number; on_time: number };
  return { paidOnTime: row.on_time, totalPaid: row.total };
}

/** Mint a PromiseProof receipt for a promise on this connection
 *  (v0.12.0, §16 item 1): the same code/hash loop closePromise uses —
 *  random DM- code, HMAC-SHA256 of the promise's own facts, retry on
 *  a UNIQUE collision — but on a caller-supplied connection inside
 *  the caller's transaction, so settling and receipting commit or
 *  roll back together. Returns the existing receipt when one is
 *  already there (a promise is receipted once, never twice). */
function mintReceiptForPromiseOnConn(
  conn: DatabaseSync,
  promiseId: number
): { code: string; hash: string } | null {
  const existing = conn
    .prepare("SELECT code, hash FROM receipts WHERE promise_id = ?")
    .get(promiseId) as unknown as { code: string; hash: string } | undefined;
  if (existing) return { code: existing.code, hash: existing.hash };
  const promise = conn
    .prepare("SELECT amount, promised_date FROM promises WHERE id = ?")
    .get(promiseId) as unknown as { amount: number; promised_date: string } | undefined;
  if (!promise) return null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateReceiptCode();
    const hash = receiptHash(code, promiseId, promise.amount, promise.promised_date);
    try {
      conn
        .prepare("INSERT INTO receipts (promise_id, code, hash) VALUES (?, ?, ?)")
        .run(promiseId, code, hash);
      return { code, hash };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (attempt === 9 || !/UNIQUE constraint failed: receipts\.code/.test(msg)) throw e;
    }
  }
  return null;
}

/** Close every still-LOCKED promise on an invoice as KEPT, receipting
 *  each (v0.12.0, §16 item 1) — and, v0.17.0 F-01, every EXPIRED
 *  promise too (BROKEN with expired_at set): a promise paid after its
 *  date is kept, even if late — the expired_at marker stays, so the
 *  history still shows it expired. A manually BROKEN promise (no
 *  expired_at) never becomes KEPT here. Runs on the caller's
 *  connection inside the caller's transaction — no BEGIN/COMMIT of
 *  its own. */
function closeLockedPromisesForInvoiceOnConn(conn: DatabaseSync, invoiceId: number): void {
  const closable = conn
    .prepare(
      `SELECT id FROM promises WHERE invoice_id = ?
       AND (status = 'LOCKED' OR (status = 'BROKEN' AND expired_at <> ''))`
    )
    .all(invoiceId) as unknown as { id: number }[];
  for (const p of closable) {
    conn.prepare(
      `UPDATE promises SET status = 'KEPT' WHERE id = ?
       AND (status = 'LOCKED' OR (status = 'BROKEN' AND expired_at <> ''))`
    ).run(p.id);
    mintReceiptForPromiseOnConn(conn, p.id);
  }
}

/** Settle an invoice — and, v0.12.0 §16 item 1, release its promise.
 *  Settling used to leave the invoice's LOCKED promise ACTIVE, still
 *  consuming the retailer's weekly capacity after the money was in.
 *  Now the invoice status flip and the promise close (KEPT, with its
 *  PromiseProof receipt) happen together: the paid promise stops
 *  counting against the cap the moment the invoice settles, on every
 *  rail — cash confirm, bKash verify, reconciliation apply, and the
 *  simulated checkout all settle through here.
 *
 *  Transaction-aware: three of those callers already hold a BEGIN
 *  IMMEDIATE transaction, and SQLite cannot nest one — so this opens
 *  its own transaction ONLY when none is already open
 *  (DatabaseSync.isTransaction), and otherwise does its work inside
 *  the caller's. Either way the status flip and the promise close
 *  commit or roll back together. */
export function settleInvoice(invoiceId: number): void {
  const conn = getDb();
  const inTxn = conn.isTransaction;
  if (!inTxn) conn.exec("BEGIN IMMEDIATE");
  try {
    // Promise expiry (v0.17.0, F-01): expire overdue promises
    // first, in this transaction — a promise paid after its date
    // must close as KEPT with the expiry still recorded (paid late),
    // not as a plain LOCKED promise that never expired.
    expireOverduePromisesOnConn(conn, dhakaTodayISO());
    conn.prepare("UPDATE invoices SET status = 'SETTLED' WHERE id = ?").run(invoiceId);
    closeLockedPromisesForInvoiceOnConn(conn, invoiceId);
    closeInstalmentPlanForInvoiceOnConn(conn, invoiceId);
    if (!inTxn) conn.exec("COMMIT");
  } catch (e) {
    if (!inTxn) {
      try {
        conn.exec("ROLLBACK");
      } catch {
        // Already rolled back — nothing to do.
      }
    }
    throw e;
  }
}

export interface PaymentAttemptRow {
  id: number;
  invoice_id: number;
  amount: number;
  bkash_payment_id: string | null;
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
  // UTC 'YYYY-MM-DD HH:MM:SS' — the moment this attempt's reservation
  // of its amount against the invoice balance expires (30 minutes
  // after creation). NULL on rows predating the column: no reservation.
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
export function createPaymentAttempt(invoiceId: number, amount: number): PaymentAttemptRow {
  const key = randomUUID();
  const info = getDb()
    .prepare(
      "INSERT INTO payment_attempts (invoice_id, amount, idempotency_key, reserved_until) VALUES (?, ?, ?, datetime('now', '+30 minutes'))"
    )
    .run(invoiceId, amount, key);
  return getPaymentAttempt(Number(info.lastInsertRowid))!;
}

/** Amount currently RESERVED against one invoice by open bKash
 *  checkouts (v0.11.2, review P1 1a): the sum of attempt amounts in
 *  status created/executed/pending_verification whose reserved_until
 *  is still in the future. Expired reservations no longer count — the
 *  time comparison alone frees the balance, no cleanup job needed.
 *  Verified/failed attempts hold no reservation (their status change
 *  ends it). Available balance = invoice.amount − paidTotal − this. */
export function reservedTotalForInvoice(invoiceId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(amount),0) AS total FROM payment_attempts
       WHERE invoice_id = ? AND status IN ('created', 'executed', 'pending_verification')
         AND reserved_until IS NOT NULL AND reserved_until > datetime('now')`
    )
    .get(invoiceId) as unknown as { total: number };
  return row.total;
}

/** Atomically reserve + mint a bKash checkout attempt (v0.11.2, review
 *  P1 1a). The available-balance check and the INSERT run in ONE
 *  BEGIN IMMEDIATE transaction, so two concurrent creates cannot both
 *  pass on a stale balance: the second sees the first's reservation.
 *  Returns { attempt } on success, or { available } when the amount
 *  exceeds invoice.amount − paidTotal − active reservations — the
 *  caller surfaces `available` in its error (no other internal
 *  numbers). The invoice must exist and be OPEN; anything else is a
 *  caller error, not a reservation failure. */
export function createReservedPaymentAttempt(
  invoiceId: number,
  amount: number
): { attempt: PaymentAttemptRow } | { available: number } {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const invoice = conn
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(invoiceId) as unknown as InvoiceRow | undefined;
    if (!invoice || invoice.status !== "OPEN") {
      conn.exec("ROLLBACK");
      throw new Error(invoice ? `invoice is ${invoice.status.toLowerCase()}` : "invoice not found");
    }
    const paidRow = conn
      .prepare(
        "SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ? AND matched = 1"
      )
      .get(invoiceId) as unknown as { total: number };
    const reservedRow = conn
      .prepare(
        `SELECT COALESCE(SUM(amount),0) AS total FROM payment_attempts
         WHERE invoice_id = ? AND status IN ('created', 'executed', 'pending_verification')
           AND reserved_until IS NOT NULL AND reserved_until > datetime('now')`
      )
      .get(invoiceId) as unknown as { total: number };
    const available = invoice.amount - paidRow.total - reservedRow.total;
    if (amount > available) {
      conn.exec("ROLLBACK");
      return { available };
    }
    const key = randomUUID();
    const info = conn
      .prepare(
        "INSERT INTO payment_attempts (invoice_id, amount, idempotency_key, reserved_until) VALUES (?, ?, ?, datetime('now', '+30 minutes'))"
      )
      .run(invoiceId, amount, key);
    const attempt = conn
      .prepare("SELECT * FROM payment_attempts WHERE id = ?")
      .get(Number(info.lastInsertRowid)) as unknown as PaymentAttemptRow;
    conn.exec("COMMIT");
    return { attempt: { ...attempt } };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
}

export function getPaymentAttempt(id: number): PaymentAttemptRow | null {
  const row = getDb()
    .prepare("SELECT * FROM payment_attempts WHERE id = ?")
    .get(id) as unknown as PaymentAttemptRow | undefined;
  return row ? { ...row } : null;
}

export function getPaymentAttemptByBkashId(paymentID: string): PaymentAttemptRow | null {
  const row = getDb()
    .prepare("SELECT * FROM payment_attempts WHERE bkash_payment_id = ? ORDER BY id DESC LIMIT 1")
    .get(paymentID) as unknown as PaymentAttemptRow | undefined;
  return row ? { ...row } : null;
}

export function updatePaymentAttempt(
  id: number,
  fields: Partial<Pick<PaymentAttemptRow, "bkash_payment_id" | "bkash_trx_id" | "status">>
): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (fields.bkash_payment_id !== undefined) {
    sets.push("bkash_payment_id = ?");
    values.push(fields.bkash_payment_id);
  }
  if (fields.bkash_trx_id !== undefined) {
    sets.push("bkash_trx_id = ?");
    values.push(fields.bkash_trx_id);
  }
  if (fields.status !== undefined) {
    sets.push("status = ?");
    values.push(fields.status);
  }
  if (sets.length === 0) return;
  values.push(id);
  getDb().prepare(`UPDATE payment_attempts SET ${sets.join(", ")} WHERE id = ?`).run(...values);
}

export function listPayments(distributorId?: number): PaymentRow[] {
  if (distributorId === undefined) {
    return plain<PaymentRow>(
      getDb().prepare("SELECT * FROM payments ORDER BY id DESC").all()
    );
  }
  return plain<PaymentRow>(
    getDb()
      .prepare(
        `SELECT p.* FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN shops s ON s.id = COALESCE(i.shop_id, p.shop_id)
         WHERE s.distributor_id = ? ORDER BY p.id DESC`
      )
      .all(distributorId)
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
 *  it again. Verified/failed stay terminal: nothing moves out of
 *  them. */
export function markPaymentAttemptExecuted(id: number): boolean {
  const info = getDb()
    .prepare("UPDATE payment_attempts SET status = 'executed' WHERE id = ? AND status IN ('created', 'executed', 'pending_verification')")
    .run(id);
  return info.changes === 1;
}

export function markPaymentAttemptFailed(id: number, trxID?: string): boolean {
  const info =
    trxID !== undefined
      ? getDb()
          .prepare("UPDATE payment_attempts SET status = 'failed', bkash_trx_id = ? WHERE id = ? AND status IN ('created', 'executed', 'pending_verification')")
          .run(trxID, id)
      : getDb()
          .prepare("UPDATE payment_attempts SET status = 'failed' WHERE id = ? AND status IN ('created', 'executed', 'pending_verification')")
          .run(id);
  return info.changes === 1;
}

/** Park an attempt as retryable (v0.11.2, review P1 1b): a transient
 *  verification failure (network/timeout/5xx from bKash, or a query
 *  saying the transaction is still pending/processing) leaves the
 *  attempt in 'pending_verification' instead of failing it. Moves
 *  only from created/executed/pending_verification — a verified or
 *  failed attempt is never parked. Returns whether it moved. */
export function markPaymentAttemptPendingVerification(id: number): boolean {
  const info = getDb()
    .prepare("UPDATE payment_attempts SET status = 'pending_verification' WHERE id = ? AND status IN ('created', 'executed', 'pending_verification')")
    .run(id);
  return info.changes === 1;
}

/** Atomic bKash settlement (v0.11.0, Phase 1 item 1d). Records the
 *  payment AND settles the invoice AND marks the attempt verified
 *  inside ONE transaction, with a conditional transition: the attempt
 *  moves to 'verified' only from 'created'/'executed' (the UPDATE's
 *  affected-row count is checked — 0 rows means another callback
 *  already verified it, or it failed, and nothing is recorded). The
 *  invoice's status and remaining balance are re-checked inside the
 *  transaction: a non-OPEN invoice records nothing, and an amount above
 *  the remaining balance records nothing. A verified payment settles
 *  its invoice, as before — a partial bKash payment settling the whole
 *  invoice is the pre-existing v0.10.0 behaviour (the route test
 *  asserts it) and is preserved deliberately here, not changed. Two
 *  concurrent callbacks for the same attempt serialise on
 *  BEGIN IMMEDIATE, so exactly one payment row is ever produced.
 *  Returns { settled: true } only when this call recorded the payment.
 *  { alreadyVerified: true } when the attempt was verified already. */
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
 *  the balance — the payment IS recorded with matched = 0 (so it
 *  never counts toward the balance) and a payment_reconciliations row
 *  is opened for staff to resolve (apply when room opens, or resolve
 *  with a note). The attempt is still marked verified — bKash did
 *  confirm the money — and the result carries unmatched: true plus
 *  the reconciliation id, so the caller can say so instead of
 *  dropping collected money silently. */
export function settleBkashPaymentAtomic(
  attemptId: number,
  invoiceId: number,
  amount: number,
  trxID: string
): {
  settled: boolean;
  alreadyVerified?: boolean;
  paymentId?: number;
  unmatched?: boolean;
  reconciliationId?: number;
  remaining: number;
  invoiceStatus: string;
  reason?: string;
} {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const attempt = conn
      .prepare("SELECT * FROM payment_attempts WHERE id = ?")
      .get(attemptId) as unknown as PaymentAttemptRow | undefined;
    if (!attempt) {
      conn.exec("ROLLBACK");
      return { settled: false, remaining: 0, invoiceStatus: "UNKNOWN", reason: "unknown payment attempt" };
    }
    if (attempt.status === "verified") {
      conn.exec("ROLLBACK");
      return { settled: false, alreadyVerified: true, remaining: 0, invoiceStatus: "UNKNOWN" };
    }
    if (attempt.status !== "created" && attempt.status !== "executed" && attempt.status !== "pending_verification") {
      conn.exec("ROLLBACK");
      return { settled: false, remaining: 0, invoiceStatus: "UNKNOWN", reason: `payment attempt is ${attempt.status}` };
    }
    const invoice = conn
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(invoiceId) as unknown as InvoiceRow | undefined;
    if (!invoice) {
      conn.exec("ROLLBACK");
      return { settled: false, remaining: 0, invoiceStatus: "UNKNOWN", reason: "invoice not found" };
    }
    const paidRow = conn
      .prepare(
        "SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ? AND matched = 1"
      )
      .get(invoiceId) as unknown as { total: number };
    const remaining = invoice.amount - paidRow.total;
    if (invoice.status !== "OPEN" || amount > remaining) {
      // Verified money that cannot be applied — record it unmatched
      // and open a reconciliation item instead of dropping it. The
      // attempt is verified (bKash confirmed the money); the payment
      // row is matched = 0, so paid totals and the invoice balance
      // are untouched. Staff close the item via the reconcile route.
      const reason =
        invoice.status !== "OPEN"
          ? `invoice is ${invoice.status.toLowerCase()} — payment recorded for reconciliation`
          : "amount exceeds the invoice balance — recorded for reconciliation";
      const changed = conn
        .prepare(
          "UPDATE payment_attempts SET status = 'verified', bkash_trx_id = ? WHERE id = ? AND status IN ('created', 'executed', 'pending_verification')"
        )
        .run(trxID, attemptId);
      if (changed.changes !== 1) {
        conn.exec("ROLLBACK");
        return { settled: false, alreadyVerified: true, remaining, invoiceStatus: invoice.status };
      }
      const paymentId = recordPayment(invoiceId, amount, "BKASH", trxID, false, undefined, attemptId);
      const rec = createPaymentReconciliation(attemptId, invoiceId, paymentId, amount, trxID, reason);
      conn.exec("COMMIT");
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
    const changed = conn
      .prepare(
        "UPDATE payment_attempts SET status = 'verified', bkash_trx_id = ? WHERE id = ? AND status IN ('created', 'executed', 'pending_verification')"
      )
      .run(trxID, attemptId);
    if (changed.changes !== 1) {
      conn.exec("ROLLBACK");
      return { settled: false, alreadyVerified: true, remaining, invoiceStatus: invoice.status };
    }
    const paymentId = recordPayment(invoiceId, amount, "BKASH", trxID, true, undefined, attemptId);
    // Installment-aware (v0.11.1): settle only when matched payments
    // now cover the invoice in full — the same cashOutcome rule the
    // cash path uses. A partial payment leaves the invoice OPEN.
    const paidTotal = paidTotalForInvoice(invoiceId);
    const { outcome } = cashOutcome(paidTotal, invoice.amount);
    const settled = outcome !== "installment";
    if (settled) settleInvoice(invoiceId);
    conn.exec("COMMIT");
    return {
      settled,
      paymentId,
      remaining: Math.max(0, invoice.amount - paidTotal),
      invoiceStatus: settled ? "SETTLED" : "OPEN",
    };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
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
export function createPaymentReconciliation(
  attemptId: number,
  invoiceId: number,
  paymentId: number,
  amount: number,
  trxID: string,
  reason: string
): PaymentReconciliationRow {
  const info = getDb()
    .prepare(
      "INSERT INTO payment_reconciliations (attempt_id, invoice_id, payment_id, amount, trx_id, reason) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(attemptId, invoiceId, paymentId, amount, trxID, reason);
  return getPaymentReconciliation(Number(info.lastInsertRowid))!;
}

export function getPaymentReconciliation(id: number): PaymentReconciliationRow | null {
  const row = getDb()
    .prepare("SELECT * FROM payment_reconciliations WHERE id = ?")
    .get(id) as unknown as PaymentReconciliationRow | undefined;
  return row ? { ...row } : null;
}

/** Open payment reconciliations — v0.12.0, §16 item 7, SCOPED. This
 *  used to take no distributor and return every distributor's
 *  financial records to any caller: a staff user could see another
 *  distributor's unapplied bKash money. With a distributor id it
 *  returns only that distributor's items (through the invoice's
 *  shop); without one it keeps the old unscoped behaviour for
 *  server-side diagnostics only — staff-facing callers must pass
 *  their distributor. */
export function listOpenPaymentReconciliations(distributorId?: number): PaymentReconciliationRow[] {
  if (distributorId === undefined) {
    return plain<PaymentReconciliationRow>(
      getDb().prepare("SELECT * FROM payment_reconciliations WHERE status = 'OPEN' ORDER BY id").all()
    );
  }
  return plain<PaymentReconciliationRow>(
    getDb()
      .prepare(
        `SELECT pr.* FROM payment_reconciliations pr
         JOIN invoices i ON i.id = pr.invoice_id
         JOIN shops s ON s.id = i.shop_id
         WHERE pr.status = 'OPEN' AND s.distributor_id = ? ORDER BY pr.id`
      )
      .all(distributorId)
  );
}

/** Resolve an OPEN reconciliation with a note and no ledger change
 *  (v0.11.2) — e.g. the money was refunded to the retailer offline,
 *  or written off. The note is required by the route and stored, so
 *  the item's history says HOW it closed. Conditional on OPEN: a
 *  second resolve reports false instead of overwriting the first. */
export function resolvePaymentReconciliation(id: number, note: string): boolean {
  const info = getDb()
    .prepare(
      "UPDATE payment_reconciliations SET status = 'RESOLVED', resolution_note = ?, resolved_at = datetime('now') WHERE id = ? AND status = 'OPEN'"
    )
    .run(note, id);
  return info.changes === 1;
}

/** Apply an OPEN reconciliation to its invoice (v0.11.2) — the
 *  unmatched payment becomes a matched one. Atomic (BEGIN
 *  IMMEDIATE): the invoice must still be OPEN and the remaining
 *  balance must cover the amount — "room opens" when the invoice is
 *  corrected upward, or an earlier matched payment is reversed, so
 *  the check is re-done inside the transaction, never trusted from
 *  an earlier read. When the payment now covers the invoice in full
 *  the invoice settles (same cashOutcome rule as the cash/bKash
 *  paths). Returns { applied: true, ... } on success, or
 *  { applied: false, reason } when the item is not OPEN or there is
 *  still no room — the item stays OPEN for a later retry or a
 *  resolve-with-note. */
export function applyPaymentReconciliation(
  id: number
):
  | { applied: true; paymentId: number; settled: boolean; remaining: number; invoiceStatus: string }
  | { applied: false; reason: string } {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const rec = conn
      .prepare("SELECT * FROM payment_reconciliations WHERE id = ?")
      .get(id) as unknown as PaymentReconciliationRow | undefined;
    if (!rec) {
      conn.exec("ROLLBACK");
      return { applied: false, reason: "reconciliation not found" };
    }
    if (rec.status !== "OPEN") {
      conn.exec("ROLLBACK");
      return { applied: false, reason: `reconciliation is ${rec.status.toLowerCase()}` };
    }
    const payment = rec.payment_id
      ? (conn.prepare("SELECT * FROM payments WHERE id = ?").get(rec.payment_id) as unknown as PaymentRow | undefined)
      : undefined;
    if (!payment || payment.matched !== 0) {
      conn.exec("ROLLBACK");
      return { applied: false, reason: "unmatched payment not found" };
    }
    const invoice = conn
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(rec.invoice_id) as unknown as InvoiceRow | undefined;
    if (!invoice) {
      conn.exec("ROLLBACK");
      return { applied: false, reason: "invoice not found" };
    }
    if (invoice.status !== "OPEN") {
      conn.exec("ROLLBACK");
      return { applied: false, reason: `invoice is ${invoice.status.toLowerCase()} — no room to apply` };
    }
    const paidRow = conn
      .prepare(
        "SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ? AND matched = 1"
      )
      .get(rec.invoice_id) as unknown as { total: number };
    const remaining = invoice.amount - paidRow.total;
    if (rec.amount > remaining) {
      conn.exec("ROLLBACK");
      return { applied: false, reason: `amount exceeds the invoice balance of ${formatTaka(remaining)} — no room to apply yet` };
    }
    // Conditional: only an unmatched payment flips to matched.
    const flipped = conn
      .prepare("UPDATE payments SET matched = 1 WHERE id = ? AND matched = 0")
      .run(payment.id);
    if (flipped.changes !== 1) {
      conn.exec("ROLLBACK");
      return { applied: false, reason: "payment was already applied" };
    }
    const paidTotal = invoice.amount - remaining + rec.amount;
    const { outcome } = cashOutcome(paidTotal, invoice.amount);
    const settled = outcome !== "installment";
    if (settled) settleInvoice(rec.invoice_id);
    const note = `Applied to invoice ${invoice.number} — room opened after reconciliation.`;
    conn
      .prepare(
        "UPDATE payment_reconciliations SET status = 'RESOLVED', resolution_note = ?, resolved_at = datetime('now') WHERE id = ? AND status = 'OPEN'"
      )
      .run(note, id);
    conn.exec("COMMIT");
    return {
      applied: true,
      paymentId: payment.id,
      settled,
      remaining: Math.max(0, invoice.amount - paidTotal),
      invoiceStatus: settled ? "SETTLED" : "OPEN",
    };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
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

export function listPromises(distributorId?: number): PromiseRow[] {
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
         WHERE s.distributor_id = ?
         ORDER BY p.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  return plain<PromiseRow>(getDb().prepare(sql).all(...args));
}

/** Total currently LOCKED against one retailer's weekly cap, across ALL
 *  shops sharing that shop's phone number — i.e. across all distributors
 *  the retailer deals with. Retailer identity across distributors is the
 *  shop phone number, stored canonical (01XXXXXXXXX — see
 *  lib/phones.ts), so +88017… and 017… spellings of one retailer sum
 *  together. A shop with no phone sums only its own promises.
 *
 *  WEEKLY (v0.11.0, Phase 2 item 2a): when `weekDateISO` is given, only
 *  LOCKED promises whose promised_date falls in the SAME ISO week
 *  (Mon–Sun, lib/rules.ts isoWeekKey) as that date count — a promise in
 *  next week's window consumes none of this week's cap. Production
 *  callers always pass the new promise's promised_date (the promises
 *  route) or the date under negotiation (the call brain, which passes
 *  today when no date is agreed yet). With no date the all-time total
 *  is returned — kept for diagnostics only, never used for a lock
 *  decision.
 *
 *  DISPUTED (v0.12.0, §16 item 2): a promise on a DISPUTED invoice
 *  counts as ZERO while the dispute is open — the retailer is not
 *  being asked to pay it, so it must not consume weekly capacity.
 *  Resolving the dispute returns the invoice to OPEN and the promise
 *  counts again, automatically and exactly once: the exclusion is a
 *  read-time filter on invoice status, never a status change on the
 *  promise, so nothing can be double-counted or lost.
 *
 *  EXPIRED (v0.17.0, F-01): a LOCKED promise whose promised date
 *  passed unpaid counts as ZERO — it is broken, not locked. Same
 *  read-time filter as DISPUTED (promised_date >= today, Dhaka):
 *  the persisted transition (expireOverduePromises) records it as
 *  BROKEN for the history, but the cap sum never waits for a job. */
export function lockedTotalForShop(shopId: number, weekDateISO?: string, todayISO?: string): number {
  const shop = getDb()
    .prepare("SELECT phone FROM shops WHERE id = ?")
    .get(shopId) as unknown as { phone: string } | undefined;
  const weekKey = weekDateISO ? isoWeekKey(weekDateISO) : null;
  const today = todayISO ?? dhakaTodayISO();
  const rows = (
    !shop || !shop.phone
      ? getDb()
          .prepare(
            `SELECT p.amount AS amount, p.promised_date AS promised_date
             FROM promises p JOIN invoices i ON i.id = p.invoice_id
             WHERE i.shop_id = ? AND p.status = 'LOCKED' AND i.status <> 'DISPUTED' AND p.promised_date >= ?`
          )
          .all(shopId, today)
      : getDb()
          .prepare(
            `SELECT p.amount AS amount, p.promised_date AS promised_date
             FROM promises p
             JOIN invoices i ON i.id = p.invoice_id
             JOIN shops s ON s.id = i.shop_id
             WHERE s.phone = ? AND p.status = 'LOCKED' AND i.status <> 'DISPUTED' AND p.promised_date >= ?`
          )
          .all(shop.phone, today)
  ) as unknown as { amount: number; promised_date: string }[];
  return rows.reduce(
    (sum, r) => (weekKey === null || isoWeekKey(r.promised_date) === weekKey ? sum + r.amount : sum),
    0
  );
}

export function createPromise(
  invoiceId: number,
  amount: number,
  promisedDate: string
): number {
  const info = getDb()
    .prepare(
      "INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES (?, ?, ?, 'LOCKED')"
    )
    .run(invoiceId, amount, promisedDate);
  return Number(info.lastInsertRowid);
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
export function listInstalmentPlans(distributorId?: number): InstalmentPlanRow[] {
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
         WHERE s.distributor_id = ?
         ORDER BY p.invoice_id, p.created_at, p.plan_index`;
  const args = distributorId === undefined ? [] : [distributorId];
  return plain<InstalmentPlanRow>(getDb().prepare(sql).all(...args));
}

/** The next instalment still to arrange for one invoice — the
 *  earliest-due TO_ARRANGE row — or null when the invoice has no
 *  open plan. */
export function nextInstalmentForInvoice(invoiceId: number): InstalmentPlanRow | null {
  const row = getDb()
    .prepare(
      "SELECT * FROM instalment_plans WHERE invoice_id = ? AND status = 'TO_ARRANGE' ORDER BY due_date, plan_index LIMIT 1"
    )
    .get(invoiceId) as unknown as InstalmentPlanRow | undefined;
  return row ?? null;
}

/** Insert a full plan inside the caller's transaction (the lock's own
 *  transaction — plan and promise commit or roll back together).
 *  Row 1 is LOCKED and carries the locked promise's id; the rest are
 *  TO_ARRANGE. */
function createInstalmentPlanOnConn(
  conn: DatabaseSync,
  invoiceId: number,
  amounts: number[],
  dates: string[],
  firstPromiseId: number
): void {
  for (let i = 0; i < amounts.length; i++) {
    conn
      .prepare(
        "INSERT INTO instalment_plans (invoice_id, plan_index, amount, due_date, status, promise_id) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(
        invoiceId,
        i + 1,
        amounts[i],
        dates[i],
        i === 0 ? "LOCKED" : "TO_ARRANGE",
        i === 0 ? firstPromiseId : null
      );
  }
}

/** Close a plan when its invoice settles (inside the caller's
 *  transaction): rows whose promise was kept — by the settle itself
 *  or earlier — read KEPT; anything still to arrange, or still
 *  locked, closes with the invoice. */
function closeInstalmentPlanForInvoiceOnConn(conn: DatabaseSync, invoiceId: number): void {
  conn
    .prepare(
      `UPDATE instalment_plans SET status = 'KEPT' WHERE invoice_id = ?
       AND promise_id IS NOT NULL
       AND promise_id IN (SELECT id FROM promises WHERE invoice_id = ? AND status = 'KEPT')`
    )
    .run(invoiceId, invoiceId);
  conn
    .prepare(
      "UPDATE instalment_plans SET status = 'CLOSED' WHERE invoice_id = ? AND status IN ('TO_ARRANGE', 'LOCKED')"
    )
    .run(invoiceId);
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
 *  connection inside the caller's transaction — no BEGIN/COMMIT of
 *  its own. */
function expireOverduePromisesOnConn(conn: DatabaseSync, todayISO: string): number {
  const rows = conn
    .prepare(
      `SELECT p.id FROM promises p JOIN invoices i ON i.id = p.invoice_id
       WHERE p.status = 'LOCKED' AND p.promised_date < ? AND i.status = 'OPEN'`
    )
    .all(todayISO) as unknown as { id: number }[];
  for (const r of rows) {
    conn
      .prepare(
        "UPDATE promises SET status = 'BROKEN', expired_at = datetime('now') WHERE id = ? AND status = 'LOCKED'"
      )
      .run(r.id);
    conn
      .prepare("UPDATE instalment_plans SET status = 'BROKEN' WHERE promise_id = ? AND status = 'LOCKED'")
      .run(r.id);
  }
  return rows.length;
}

/** Expire overdue promises in its own transaction (see above). Runs
 *  at server startup (instrumentation.ts) and on demand — the lock
 *  and settle paths expire inside their own transactions instead. */
export function expireOverduePromises(todayISO?: string): number {
  const conn = getDb();
  const today = todayISO ?? dhakaTodayISO();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const n = expireOverduePromisesOnConn(conn, today);
    conn.exec("COMMIT");
    return n;
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back — nothing to do.
    }
    throw e;
  }
}

/** Atomic promise lock (v0.11.0, Phase 2 item 2a-iii). The cap check
 *  and the promise insert happen in ONE transaction (BEGIN IMMEDIATE,
 *  so separate processes/connections serialise — two concurrent locks
 *  for the same retailer cannot both see the same room and both get
 *  in). The check uses the ISO week of the new promise's promised_date
 *  (see lockedTotalForShop). The invoice must be OPEN and the amount
 *  must not exceed the OUTSTANDING balance (invoice amount minus
 *  matched payments — v0.11.16, review P1 item 4); anything else is
 *  refused with a reason and locks nothing. Returns the locked total
 *  BEFORE this lock, so the caller can still compute offers from it on
 *  either outcome.
 *
 *  v0.11.16, review P1 item 3: ONE active promise per invoice. The
 *  duplicate check runs inside the same transaction, so two concurrent
 *  locks for one invoice serialise and exactly one wins — the second
 *  gets a conflict (duplicate: true), never a second LOCKED row. A
 *  KEPT/BROKEN promise does not block: only LOCKED counts as active. */
export function lockPromiseAtomic(
  invoiceId: number,
  amount: number,
  promisedDate: string
): { ok: true; promiseId: number; lockedBefore: number } | { ok: false; error: string; lockedBefore: number; duplicate?: boolean } {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const invoice = conn
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(invoiceId) as unknown as InvoiceRow | undefined;
    if (!invoice) {
      conn.exec("ROLLBACK");
      return { ok: false, error: "invoice not found", lockedBefore: 0 };
    }
    const shop = conn
      .prepare("SELECT * FROM shops WHERE id = ?")
      .get(invoice.shop_id) as unknown as ShopRow | undefined;
    if (!shop) {
      conn.exec("ROLLBACK");
      return { ok: false, error: "shop not found", lockedBefore: 0 };
    }
    // Promise expiry (v0.17.0, F-01): expire overdue promises first,
    // in this transaction — the cap total and the one-active-promise
    // check below must see the freed capacity, not a stale LOCKED row.
    expireOverduePromisesOnConn(conn, dhakaTodayISO());
    const lockedBefore = lockedTotalForShop(shop.id, promisedDate);
    // 90-day outer bound (Batch 2, v0.13.0, audit J-P0-07 E2): the
    // atomic lock enforces the API's own date rule too, so no caller
    // can lock a promise further out than 90 days. POST /api/promises
    // already validates this first — this is defence in depth, not a
    // behaviour change for that path. Past dates are NOT rejected
    // (open decision — the owner's word is needed).
    const dateError = validatePromiseDate(promisedDate);
    if (dateError) {
      conn.exec("ROLLBACK");
      return { ok: false, error: dateError, lockedBefore };
    }
    if (invoice.status !== "OPEN") {
      conn.exec("ROLLBACK");
      return {
        ok: false,
        error:
          invoice.status === "DISPUTED"
            ? "Dispute open on this invoice — no new payment promise while it is unresolved."
            : `invoice is ${invoice.status.toLowerCase()}`,
        lockedBefore,
      };
    }
    // One active promise per invoice (v0.11.16, review P1 item 3):
    // a LOCKED promise already on this invoice is a conflict, checked
    // inside the transaction so a race cannot lock twice.
    const existing = conn
      .prepare("SELECT id FROM promises WHERE invoice_id = ? AND status = 'LOCKED' LIMIT 1")
      .get(invoiceId) as unknown as { id: number } | undefined;
    if (existing) {
      conn.exec("ROLLBACK");
      return {
        ok: false,
        error: "A payment promise is already locked for this invoice — close it before locking a new one.",
        lockedBefore,
        duplicate: true,
      };
    }
    // Outstanding balance (v0.11.16, review P1 item 4): what is still
    // owed — the invoice amount minus matched payments, re-checked
    // inside the transaction, never trusted from an earlier read. A
    // promise can never exceed what is still owed.
    const paidRow = conn
      .prepare(
        "SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ? AND matched = 1"
      )
      .get(invoiceId) as unknown as { total: number };
    const outstanding = invoice.amount - paidRow.total;
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
      conn.exec("ROLLBACK");
      return {
        ok: false,
        error:
          amount > outstanding
            ? `promise of ${formatTaka(amount)} exceeds the outstanding balance of ${formatTaka(outstanding)}`
            : "amount must be a positive number",
        lockedBefore,
      };
    }
    const check = checkPromiseLock(shop.weekly_cap, lockedBefore, amount);
    if (!check.allowed) {
      conn.exec("ROLLBACK");
      return { ok: false, error: check.reason, lockedBefore };
    }
    const info = conn
      .prepare("INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES (?, ?, ?, 'LOCKED')")
      .run(invoiceId, amount, promisedDate);
    const promiseId = Number(info.lastInsertRowid);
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
    const openPlan = conn
      .prepare(
        "SELECT * FROM instalment_plans WHERE invoice_id = ? AND status IN ('TO_ARRANGE', 'LOCKED') ORDER BY plan_index"
      )
      .all(invoiceId) as unknown as InstalmentPlanRow[];
    const matchingRow = openPlan.find(
      (r) => r.status === "TO_ARRANGE" && r.amount === amount && r.due_date === promisedDate
    );
    if (matchingRow) {
      conn
        .prepare("UPDATE instalment_plans SET status = 'LOCKED', promise_id = ? WHERE id = ?")
        .run(promiseId, matchingRow.id);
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
        createInstalmentPlanOnConn(
          conn,
          invoiceId,
          option.installments.amounts,
          instalmentPlanDates(promisedDate, option.installments.count),
          promiseId
        );
      }
    }
    conn.exec("COMMIT");
    return { ok: true, promiseId, lockedBefore };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
}

export function setPromiseDelay(promiseId: number, days: number): void {
  getDb()
    .prepare("UPDATE promises SET delivery_late_days = ? WHERE id = ?")
    .run(days, promiseId);
}

export function paidTotalForInvoice(invoiceId: number): number {
  const row = getDb()
    .prepare(
      "SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE invoice_id = ? AND matched = 1"
    )
    .get(invoiceId) as unknown as { total: number };
  return row.total;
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

export function listReceipts(distributorId?: number): ReceiptRow[] {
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
         WHERE s.distributor_id = ?
         ORDER BY r.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  const rows = plain<ReceiptRow>(getDb().prepare(sql).all(...args));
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
export function getDemoHeroReceipt(): ReceiptRow | null {
  if (!isDemoSeedData(1)) return null;
  return listReceipts(1)[0] ?? null;
}

/** Re-check a receipt: look it up, recompute the hash from the stored
 *  promise facts, and say whether it matches. Returns null when no receipt
 *  with that code exists. hashKind is "hmac" for receipts issued with
 *  RECEIPT_HMAC_SECRET, "legacy" for the plain-SHA receipts issued
 *  before v0.11.0 Phase 3, and null when the stored hash matches
 *  neither (valid is false then). */
export function verifyReceipt(
  code: string
): { valid: boolean; hashKind: ReceiptHashKind | null; code: string; shop_name: string; amount: number; promised_date: string; invoice_number: string; hashPrefix: string } | null {
  const row = getDb()
    .prepare(
      `SELECT r.code, r.hash, r.promise_id, s.name AS shop_name, p.amount, p.promised_date, i.number AS invoice_number
       FROM receipts r
       JOIN promises p ON p.id = r.promise_id
       JOIN invoices i ON i.id = p.invoice_id
       JOIN shops s ON s.id = i.shop_id
       WHERE r.code = ?`
    )
    .get(code) as unknown as ReceiptRow | undefined;
  if (!row) return null;
  const hashKind = verifyReceiptHashKind(row.code, row.promise_id, row.amount, row.promised_date, row.hash);
  return {
    valid: hashKind !== null,
    hashKind,
    code: row.code,
    shop_name: row.shop_name,
    amount: row.amount,
    promised_date: row.promised_date,
    invoice_number: row.invoice_number,
    hashPrefix: row.hash.slice(0, 12),
  };
}

export const DISPUTE_CATEGORIES = ["MISSING_PAYMENT", "RETURN", "WRONG_CHARGE", "OTHER"] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];

export function openDispute(
  invoiceId: number,
  reason: string,
  category: DisputeCategory = "OTHER"
): number {
  // v0.17.0, F-12: the dispute insert and the invoice status flip
  // are one financial transition — they commit or roll back
  // together. A crash between the two used to leave a dispute row
  // with no DISPUTED invoice (collection continued) or, worse, a
  // DISPUTED invoice with no dispute row to resolve. Same
  // isTransaction guard as settleInvoice: opens its own transaction
  // only when the caller does not already hold one.
  const conn = getDb();
  const inTxn = conn.isTransaction;
  if (!inTxn) conn.exec("BEGIN IMMEDIATE");
  try {
    const info = conn
      .prepare("INSERT INTO disputes (invoice_id, reason, category) VALUES (?, ?, ?)")
      .run(invoiceId, reason, category);
    conn.prepare("UPDATE invoices SET status = 'DISPUTED' WHERE id = ?").run(invoiceId);
    if (!inTxn) conn.exec("COMMIT");
    return Number(info.lastInsertRowid);
  } catch (e) {
    if (!inTxn) {
      try {
        conn.exec("ROLLBACK");
      } catch {
        // Already rolled back — nothing to do.
      }
    }
    throw e;
  }
}

/** Retailer balance confirmation: the retailer agrees an amount for an
 *  invoice. This is an agreement, not a payment. */
export function confirmBalance(invoiceId: number, amount: number, note: string): number {
  const info = getDb()
    .prepare("INSERT INTO confirmations (invoice_id, amount, note) VALUES (?, ?, ?)")
    .run(invoiceId, amount, note);
  return Number(info.lastInsertRowid);
}

export function listConfirmationsForInvoice(invoiceId: number): { amount: number; note: string; created_at: string }[] {
  return plain<{ amount: number; note: string; created_at: string }>(
    getDb()
      .prepare("SELECT amount, note, created_at FROM confirmations WHERE invoice_id = ? ORDER BY id DESC")
      .all(invoiceId)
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
export function recordDelivery(
  promiseId: number,
  deliveryDate: string,
  products: string,
  price: number,
  evidence: string,
  expectedDeliveryDate?: string,
  evidenceType?: string
): number {
  const type = evidenceType === "photo" ? "photo" : "note";
  const info = getDb()
    .prepare(
      "INSERT INTO deliveries (promise_id, delivery_date, products, price, evidence, expected_delivery_date, evidence_type) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .run(promiseId, deliveryDate, products, price, evidence, expectedDeliveryDate ?? "", type);
  return Number(info.lastInsertRowid);
}

/** Attach a photo to a recorded delivery (v0.15.0, Batch 4, audit
 *  J-P1-11): marks the row as photo evidence and stores the reference
 *  to the PNG file. The file itself is written by the caller (see
 *  lib/delivery-evidence.ts saveEvidencePhoto) — this only records
 *  where it lives. */
export function attachDeliveryPhoto(deliveryId: number, photoPath: string): void {
  getDb()
    .prepare("UPDATE deliveries SET evidence_type = 'photo', evidence_photo_path = ? WHERE id = ?")
    .run(photoPath, deliveryId);
}

export function getDeliveryById(id: number): DeliveryRow | null {
  const row = getDb()
    .prepare("SELECT * FROM deliveries WHERE id = ?")
    .get(id) as unknown as DeliveryRow | undefined;
  return row ? { ...row } : null;
}

export function getDeliveryForPromise(promiseId: number): DeliveryRow | null {
  const row = getDb()
    .prepare("SELECT * FROM deliveries WHERE promise_id = ? ORDER BY id DESC LIMIT 1")
    .get(promiseId) as unknown as DeliveryRow | undefined;
  return row ? { ...row } : null;
}

export interface DeliveryShiftResult {
  daysLate: number;
  shiftDays: number;
  effectiveDate: string;
  originalDate: string;
  rule: DeliveryRule;
}

/** Two-Way Promise shift, derived from one confirmed delivery record —
 *  lateness is actual delivery_date minus the AGREED expected date,
 *  floored at 0, then shifted under the shop's own delivery rule. This
 *  is the ONE computation both call sites use: /api/deliveries/confirm
 *  applies it the moment a delivery is recorded (v0.11.8, gap 1 — the
 *  due date moves on confirm, no staff second step), and
 *  /api/promises/delay re-applies the same shift for deliveries
 *  recorded before the auto-shift existed. Re-applying is idempotent:
 *  the shift is always computed from the promise's ORIGINAL promised
 *  date (promises.original_promised_date, v0.12.0 §16 item 4), so a
 *  second call lands on the same effective date.
 *
 *  v0.12.0, §16 item 4 — DATE CONSISTENCY: the shift used to move
 *  only the invoice due date, leaving the promise date behind — one
 *  moved, the other didn't. Now BOTH move together to the effective
 *  date: the invoice due date AND the promise's promised_date. The
 *  original date is kept in original_promised_date so re-applying
 *  stays idempotent.
 *
 *  Callers must already have checked the promise is LOCKED and the
 *  invoice OPEN (both routes do) — shifting a closed promise or a
 *  settled invoice would rewrite dead dates. Throws when the promise
 *  or delivery is missing, or when the delivery has no agreed date to
 *  measure lateness against. */
export function applyDeliveryShift(promiseId: number, deliveryId: number): DeliveryShiftResult {
  const promise = listPromises().find((p) => p.id === promiseId);
  if (!promise) throw new Error("promise not found");
  const delivery = getDeliveryById(deliveryId);
  if (!delivery) throw new Error("delivery not found");
  if (delivery.promise_id !== promiseId) {
    throw new Error("delivery does not belong to this promise");
  }
  const expected = delivery.expected_delivery_date?.trim() ?? "";
  if (!expected || !/^\d{4}-\d{2}-\d{2}$/.test(expected)) {
    throw new Error("delivery has no agreed delivery date");
  }
  const daysLate = Math.max(
    0,
    Math.round(
      (new Date(delivery.delivery_date + "T00:00:00Z").getTime() -
        new Date(expected + "T00:00:00Z").getTime()) / 86400000
    )
  );
  const invoice = listInvoices().find((i) => i.id === promise.invoice_id);
  const shop = invoice ? listShops().find((s) => s.id === invoice.shop_id) : undefined;
  const rule = shop ? getShopRule(shop.id) : { shiftPerLateDay: 1, maxShiftDays: 7 };
  const shiftDays = applyDeliveryRule(daysLate, rule);
  // v0.12.0, §16 item 4: shift from the ORIGINAL promised date, and
  // move BOTH dates to the effective date — invoice due date and
  // promise date together, never one without the other.
  // v0.17.0, F-12: the three writes (delay marker, promise date,
  // invoice due date) are one transition — they commit or roll back
  // together. A crash between them used to leave the promise moved
  // with the invoice behind, or vice versa. Same isTransaction guard
  // as settleInvoice.
  const originalDate = promise.original_promised_date || promise.promised_date;
  const effectiveDate = shiftDueDate(originalDate, shiftDays);
  const conn = getDb();
  const inTxn = conn.isTransaction;
  if (!inTxn) conn.exec("BEGIN IMMEDIATE");
  try {
    setPromiseDelay(promiseId, daysLate);
    conn
      .prepare(
        "UPDATE promises SET promised_date = ?, original_promised_date = COALESCE(NULLIF(original_promised_date, ''), ?) WHERE id = ?"
      )
      .run(effectiveDate, promise.promised_date, promiseId);
    if (invoice) updateInvoiceDueDate(invoice.id, effectiveDate);
    if (!inTxn) conn.exec("COMMIT");
  } catch (e) {
    if (!inTxn) {
      try {
        conn.exec("ROLLBACK");
      } catch {
        // Already rolled back — nothing to do.
      }
    }
    throw e;
  }
  return { daysLate, shiftDays, effectiveDate, originalDate, rule };
}

export function updateInvoiceDueDate(invoiceId: number, dueDate: string): void {
  getDb().prepare("UPDATE invoices SET due_date = ? WHERE id = ?").run(dueDate, invoiceId);
}

/** Resolve the open dispute on an invoice: the dispute row becomes
 *  RESOLVED and the invoice returns to OPEN. `note` is the optional
 *  "what we agreed" text, stored on the dispute row being resolved —
 *  trimmed, capped at 500 chars, "" when absent or empty. */
export function resolveDispute(invoiceId: number, note?: string): void {
  const clean = (note ?? "").trim().slice(0, 500);
  // v0.17.0, F-12: the dispute resolve and the invoice reopen are
  // one transition — a crash between them used to leave a RESOLVED
  // dispute on a still-DISPUTED invoice (collection stayed blocked
  // with nothing left to resolve) or an OPEN invoice with an OPEN
  // dispute row (collection resumed under an unresolved dispute).
  // Same isTransaction guard as settleInvoice.
  const conn = getDb();
  const inTxn = conn.isTransaction;
  if (!inTxn) conn.exec("BEGIN IMMEDIATE");
  try {
    conn
      .prepare("UPDATE disputes SET status = 'RESOLVED', resolution_note = ? WHERE invoice_id = ? AND status = 'OPEN'")
      .run(clean, invoiceId);
    conn.prepare("UPDATE invoices SET status = 'OPEN' WHERE id = ?").run(invoiceId);
    if (!inTxn) conn.exec("COMMIT");
  } catch (e) {
    if (!inTxn) {
      try {
        conn.exec("ROLLBACK");
      } catch {
        // Already rolled back — nothing to do.
      }
    }
    throw e;
  }
}

/** The "what we agreed" note from the most recently RESOLVED dispute
 *  for an invoice, or null when there is none or the note is empty. */
export function getResolutionNote(invoiceId: number): string | null {
  const row = getDb()
    .prepare("SELECT resolution_note FROM disputes WHERE invoice_id = ? AND status = 'RESOLVED' ORDER BY id DESC LIMIT 1")
    .get(invoiceId) as unknown as { resolution_note: string } | undefined;
  const note = row?.resolution_note ?? "";
  return note === "" ? null : note;
}

export function openDisputeReason(invoiceId: number): string | null {
  const row = getDb()
    .prepare("SELECT reason FROM disputes WHERE invoice_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1")
    .get(invoiceId) as unknown as { reason: string } | undefined;
  return row?.reason ?? null;
}

/** Close a locked promise. KEPT mints a PromiseProof receipt (positive
 *  only, no score) unless one already exists for this promise. The receipt
 *  carries an HMAC-SHA256 fingerprint of its own facts (keyed by
 *  RECEIPT_HMAC_SECRET — v0.11.0, Phase 3 item 3a), so it can be
 *  re-checked later with GET /api/receipts/verify — the code alone
 *  proves nothing. The code is random (DM- + 16 random characters),
 *  never derived from the receipt count, and the status update +
 *  receipt insert happen in ONE transaction (BEGIN IMMEDIATE), so a
 *  close either mints its receipt or mints nothing — never a KEPT
 *  promise with no receipt. A code collision against the UNIQUE
 *  constraint retries with a fresh random code (up to 10 tries).
 *
 *  CONCURRENT CLOSE (v0.11.2, review item 2a): the status update is
 *  CONDITIONAL — UPDATE ... WHERE status = 'LOCKED' — and the
 *  affected-row count is checked. Two closes racing each other
 *  serialise on BEGIN IMMEDIATE; exactly one changes the row, the
 *  other gets { ok: false, alreadyClosed: true } and mints nothing, so
 *  a second close can never overwrite the first close's outcome (a
 *  KEPT close followed by a BROKEN close used to leave a BROKEN
 *  promise holding a KEPT receipt). The receipt lookup on the
 *  already-closed path keeps the old db-level behaviour — closing
 *  twice returns the same receipt code, no duplicate row — while the
 *  route answers the second close with 409. */
export type ClosePromiseResult =
  | { ok: true; receiptCode: string | null; receiptHash: string | null }
  | {
      ok: false;
      alreadyClosed: true;
      status: string;
      receiptCode: string | null;
      receiptHash: string | null;
    };

export function closePromise(promiseId: number, outcome: "KEPT" | "BROKEN"): ClosePromiseResult {
  const conn = getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    // Conditional update: only a still-LOCKED promise moves. 0 rows
    // changed means a concurrent close already took it (or it was
    // never LOCKED) — report that instead of overwriting.
    const changed = conn
      .prepare("UPDATE promises SET status = ? WHERE id = ? AND status = 'LOCKED'")
      .run(outcome, promiseId);
    if (changed.changes !== 1) {
      const current = conn
        .prepare("SELECT status FROM promises WHERE id = ?")
        .get(promiseId) as unknown as { status: string } | undefined;
      if (!current) {
        conn.exec("ROLLBACK");
        throw new Error("promise not found");
      }
      const existing = conn
        .prepare("SELECT code, hash FROM receipts WHERE promise_id = ?")
        .get(promiseId) as unknown as { code: string; hash: string } | undefined;
      conn.exec("COMMIT");
      return {
        ok: false,
        alreadyClosed: true,
        status: current.status,
        receiptCode: existing?.code ?? null,
        receiptHash: existing?.hash ?? null,
      };
    }
    // Instalment plan (v0.14.0, Batch 3, audit J-P1-02): the plan row
    // this promise belongs to follows the outcome — KEPT or BROKEN.
    // The remaining TO_ARRANGE rows stay open: staff can lock the
    // next instalment when ready.
    conn
      .prepare("UPDATE instalment_plans SET status = ? WHERE promise_id = ?")
      .run(outcome, promiseId);
    if (outcome !== "KEPT") {
      conn.exec("COMMIT");
      return { ok: true, receiptCode: null, receiptHash: null };
    }
    const existing = conn
      .prepare("SELECT code, hash FROM receipts WHERE promise_id = ?")
      .get(promiseId) as unknown as { code: string; hash: string } | undefined;
    if (existing) {
      conn.exec("COMMIT");
      return { ok: true, receiptCode: existing.code, receiptHash: existing.hash };
    }
    const promise = conn
      .prepare("SELECT amount, promised_date FROM promises WHERE id = ?")
      .get(promiseId) as unknown as { amount: number; promised_date: string } | undefined;
    if (!promise) {
      conn.exec("ROLLBACK");
      throw new Error("promise not found");
    }
    let code = "";
    let hash = "";
    let inserted = false;
    for (let attempt = 0; attempt < 10 && !inserted; attempt++) {
      code = generateReceiptCode();
      hash = receiptHash(code, promiseId, promise.amount, promise.promised_date);
      try {
        conn
          .prepare("INSERT INTO receipts (promise_id, code, hash) VALUES (?, ?, ?)")
          .run(promiseId, code, hash);
        inserted = true;
      } catch (e) {
        // A UNIQUE collision on receipts.code just means that random
        // code is taken — retry with a fresh one. Any other failure
        // is real and aborts the close (rolled back below).
        const msg = e instanceof Error ? e.message : "";
        if (attempt === 9 || !/UNIQUE constraint failed: receipts\.code/.test(msg)) throw e;
      }
    }
    conn.exec("COMMIT");
    return { ok: true, receiptCode: code, receiptHash: hash };
  } catch (e) {
    try {
      conn.exec("ROLLBACK");
    } catch {
      // Already rolled back / no transaction — nothing to do.
    }
    throw e;
  }
}

export function getPermissions(): Map<number, boolean> {
  const rows = plain<{ shop_id: number; calls_allowed: number }>(
    getDb().prepare("SELECT * FROM shop_permissions").all()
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
}

/** Full permission records, with provenance. */
export function getPermissionRecords(): Map<number, PermissionRow> {
  const rows = plain<PermissionRow>(
    getDb().prepare("SELECT * FROM shop_permissions").all()
  );
  return new Map(rows.map((r) => [r.shop_id, r]));
}

/** True when a permission record is retailer consent — the retailer
 *  themself granted it through a retailer channel. A staff toggle
 *  ('staff-toggle') or a seed fixture ('seed-demo') is NOT retailer
 *  consent, however it is labelled in the UI: only the channel proves
 *  who granted it. */
export function isRetailerVerifiedConsent(record: PermissionRow | undefined): boolean {
  if (!record || record.calls_allowed !== 1) return false;
  return record.channel === "retailer-phone" || record.channel === "retailer-in-person";
}

/** Grant or revoke a shop's call permission, recording who did it, when,
 *  through what channel and for what scope. `capturedBy` defaults to
 *  "system" — the staff permissions route passes the signed-in
 *  username, the phone-call opt-out passes "retailer". `channel`
 *  defaults to "staff-toggle" unless the caller says otherwise (the
 *  phone-call opt-out passes "retailer-phone"). Revoking sets
 *  withdrawn_at; granting again clears it. */
export function setPermission(
  shopId: number,
  allowed: boolean,
  opts?: { capturedBy?: string; scope?: string; channel?: string }
): void {
  const channel = opts?.channel ?? (opts?.capturedBy === "retailer" ? "retailer-phone" : "staff-toggle");
  getDb()
    .prepare(
      `INSERT INTO shop_permissions (shop_id, calls_allowed, captured_by, captured_at, scope, channel, withdrawn_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(shop_id) DO UPDATE SET calls_allowed = excluded.calls_allowed, captured_by = excluded.captured_by, captured_at = excluded.captured_at, scope = excluded.scope, channel = excluded.channel, withdrawn_at = excluded.withdrawn_at`
    )
    .run(
      shopId,
      allowed ? 1 : 0,
      opts?.capturedBy ?? "system",
      new Date().toISOString(),
      opts?.scope ?? "ai-calls",
      channel,
      allowed ? null : new Date().toISOString()
    );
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

export function createEscalation(invoiceId: number, summary: string, assignee = ""): number {
  const info = getDb()
    .prepare("INSERT INTO escalations (invoice_id, summary, assignee) VALUES (?, ?, ?)")
    .run(invoiceId, summary, assignee);
  return Number(info.lastInsertRowid);
}

export function getEscalationById(id: number): EscalationRow | null {
  const row = getDb()
    .prepare(
      `SELECT e.*, i.number AS invoice_number, s.name AS shop_name
       FROM escalations e
       JOIN invoices i ON i.id = e.invoice_id
       JOIN shops s ON s.id = i.shop_id
       WHERE e.id = ?`
    )
    .get(id) as unknown as EscalationRow | undefined;
  return row ? { ...row } : null;
}

/** Hand an escalation to a staff member (or clear it with ""). The
 *  caller validates the assignee names an active user first. */
export function assignEscalation(id: number, assignee: string): void {
  getDb().prepare("UPDATE escalations SET assignee = ? WHERE id = ?").run(assignee, id);
}

export function listEscalations(distributorId?: number): EscalationRow[] {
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
         WHERE s.distributor_id = ?
         ORDER BY e.id DESC`;
  const args = distributorId === undefined ? [] : [distributorId];
  return plain<EscalationRow>(getDb().prepare(sql).all(...args));
}

/** Open escalations handed to one staff member (v0.14.0, Batch 3,
 *  audit J-P1-12): the "Assigned to you (N)" count in the TopBar.
 *  Scoped to the distributor, so staff see only their distributor's
 *  cases; DONE cases never count, and an unassigned case counts for
 *  nobody. */
export function countAssignedOpenEscalations(distributorId: number, username: string): number {
  return listEscalations(distributorId).filter(
    (e) => e.assignee === username && e.status === "OPEN"
  ).length;
}

export function outstandingTotal(distributorId?: number): number {
  // What is actually still owed (v0.11.1): matched payments already
  // made against an OPEN invoice reduce what is outstanding — a
  // partially-paid invoice counts only its remaining balance.
  const sql =
    distributorId === undefined
      ? `SELECT COALESCE(SUM(i.amount - COALESCE(p.paid, 0)), 0) AS total
       FROM invoices i
       LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments WHERE matched = 1 GROUP BY invoice_id) p
         ON p.invoice_id = i.id
       WHERE i.status != 'SETTLED'`
      : `SELECT COALESCE(SUM(i.amount - COALESCE(p.paid, 0)), 0) AS total
       FROM invoices i
       JOIN shops s ON s.id = i.shop_id
       LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments WHERE matched = 1 GROUP BY invoice_id) p
         ON p.invoice_id = i.id
       WHERE i.status != 'SETTLED' AND s.distributor_id = ?`;
  const args = distributorId === undefined ? [] : [distributorId];
  const row = getDb().prepare(sql).get(...args) as unknown as { total: number };
  return row.total;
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
export function recordCall(
  invoiceId: number,
  shopId: number,
  sid: string,
  status: string,
  opts?: { source?: string; outcome?: string }
): number {
  const streamToken = randomBytes(32).toString("hex");
  const source = opts?.source === "auto" ? "auto" : "manual";
  const outcome = opts?.outcome ?? "";
  const info = getDb()
    .prepare(
      "INSERT INTO calls (invoice_id, shop_id, twilio_sid, status, outcome, stream_token, source) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .run(invoiceId, shopId, sid, status, outcome, streamToken, source);
  return Number(info.lastInsertRowid);
}

export function getCallBySid(sid: string): CallRow | null {
  const row = getDb()
    .prepare("SELECT * FROM calls WHERE twilio_sid = ? ORDER BY id DESC LIMIT 1")
    .get(sid) as unknown as CallRow | undefined;
  return row ? { ...row } : null;
}

export function getCall(id: number): CallRow | null {
  const row = getDb().prepare("SELECT * FROM calls WHERE id = ?").get(id) as unknown as CallRow | undefined;
  return row ? { ...row } : null;
}

export function listCallsForInvoice(invoiceId: number): CallRow[] {
  return plain<CallRow>(
    getDb().prepare("SELECT * FROM calls WHERE invoice_id = ? ORDER BY id DESC LIMIT 5").all(invoiceId)
  );
}

/** The latest calls across all invoices, newest first — the live
 *  showcase view (v0.11.14). Shop and invoice are joined in so the
 *  view never needs a second query per row. */
export function listRecentCalls(limit: number, distributorId?: number): (CallRow & { shop_name: string; invoice_number: string })[] {
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 10));
  const sql =
    distributorId === undefined
      ? `SELECT c.*, s.name AS shop_name, i.number AS invoice_number
         FROM calls c
         JOIN shops s ON s.id = c.shop_id
         JOIN invoices i ON i.id = c.invoice_id
         ORDER BY c.id DESC LIMIT ?`
      : `SELECT c.*, s.name AS shop_name, i.number AS invoice_number
         FROM calls c
         JOIN shops s ON s.id = c.shop_id
         JOIN invoices i ON i.id = c.invoice_id
         WHERE s.distributor_id = ?
         ORDER BY c.id DESC LIMIT ?`;
  const args = distributorId === undefined ? [n] : [distributorId, n];
  return plain<CallRow & { shop_name: string; invoice_number: string }>(
    getDb().prepare(sql).all(...args)
  );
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
export function getAutoCallSettings(distributorId = 1): AutoCallSettings {
  const row = getDb()
    .prepare("SELECT * FROM auto_call_settings WHERE distributor_id = ?")
    .get(distributorId) as unknown as
    | { enabled: number; window_start: string; window_end: string; days_overdue: number; max_per_day: number }
    | undefined;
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
export function saveAutoCallSettings(patch: Partial<AutoCallSettings>, distributorId = 1): AutoCallSettings {
  const cur = getAutoCallSettings(distributorId);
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
  getDb()
    .prepare(
      "INSERT INTO auto_call_settings (distributor_id, enabled, window_start, window_end, days_overdue, max_per_day, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, datetime('now')) " +
        "ON CONFLICT(distributor_id) DO UPDATE SET enabled = excluded.enabled, window_start = excluded.window_start, " +
        "window_end = excluded.window_end, days_overdue = excluded.days_overdue, max_per_day = excluded.max_per_day, " +
        "updated_at = excluded.updated_at"
    )
    .run(
      distributorId,
      next.enabled ? 1 : 0,
      next.windowStart,
      next.windowEnd,
      next.daysOverdue,
      next.maxPerDay
    );
  return next;
}

/** Reserve one auto-call slot for an invoice on a Dhaka date
 *  (v0.11.18, review P1 — concurrent ticks). The scheduler checks the
 *  daily limit but used to record the call only AFTER the outbound
 *  dial, so two overlapping ticks could both decide an invoice was
 *  eligible and both dial it. The reservation closes that race: it
 *  runs inside a single BEGIN IMMEDIATE transaction that counts the
 *  slots already taken for the day and inserts the next one, so the
 *  count + insert cannot interleave — a second tick sees the taken
 *  slot and gets false. Returns true when this caller owns the slot
 *  (and must now dial and log the call); false when the day's slots
 *  (maxPerDay) are already taken — the caller must skip the invoice,
 *  not dial it. A failure inside the transaction (including a busy
 *  lock from another process) also returns false: fail closed, never
 *  dial on an unknown reservation state. A reservation is never
 *  released: the once-per-day rule counts attempts, so a slot spent
 *  on a failed dial stays spent until tomorrow, exactly like the
 *  calls row the tick logs for it. */
export function reserveAutoCallSlot(invoiceId: number, maxPerDay: number, dhakaDateISO: string): boolean {
  const max = Math.max(1, Math.min(5, Math.floor(maxPerDay) || 1));
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM auto_call_reservations WHERE invoice_id = ? AND dhaka_date = ?")
      .get(invoiceId, dhakaDateISO) as unknown as { n: number };
    if (row.n >= max) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare("INSERT INTO auto_call_reservations (invoice_id, dhaka_date, slot) VALUES (?, ?, ?)").run(
      invoiceId,
      dhakaDateISO,
      row.n + 1
    );
    db.exec("COMMIT");
    return true;
  } catch {
    try {
      db.exec("ROLLBACK");
    } catch {
      // No transaction was open (e.g. BEGIN itself failed on a busy
      // lock) — nothing to roll back.
    }
    return false;
  }
}

/** How many auto-call slots are reserved for an invoice on a Dhaka
 *  date — tests assert the reservation, not just the dial count. */
export function countAutoCallReservations(invoiceId: number, dhakaDateISO: string): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM auto_call_reservations WHERE invoice_id = ? AND dhaka_date = ?")
    .get(invoiceId, dhakaDateISO) as unknown as { n: number };
  return row.n;
}

/** Manual-call lease (v0.13.0, Batch 2, audit J-P1-03): atomically
 *  take the in-progress lease for an invoice. A lease older than
 *  `staleMinutes` is cleared first — a call whose status callback
 *  never arrived (provider outage, crashed bridge) must not block
 *  all later calls. Returns true when this caller owns the lease
 *  (and must now dial); false when another call is in progress.
 *  Same BEGIN IMMEDIATE pattern as reserveAutoCallSlot: the check +
 *  insert cannot interleave. A failure inside the transaction also
 *  returns false: fail closed, never dial on an unknown lease
 *  state. */
export function reserveManualCallLease(invoiceId: number, staleMinutes = 15): boolean {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM manual_call_leases WHERE created_at < datetime('now', '-' || ? || ' minutes')").run(
      staleMinutes
    );
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM manual_call_leases WHERE invoice_id = ?")
      .get(invoiceId) as unknown as { n: number };
    if (row.n >= 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare("INSERT INTO manual_call_leases (invoice_id) VALUES (?)").run(invoiceId);
    db.exec("COMMIT");
    return true;
  } catch {
    try {
      db.exec("ROLLBACK");
    } catch {
      // No transaction was open (e.g. BEGIN itself failed on a busy
      // lock) — nothing to roll back.
    }
    return false;
  }
}

/** Release the in-progress lease for an invoice — called when the
 *  call ends (every terminal outcome), when the dial itself fails,
 *  and never otherwise. Deleting a row that is not there is a
 *  no-op. */
export function releaseManualCallLease(invoiceId: number): void {
  getDb().prepare("DELETE FROM manual_call_leases WHERE invoice_id = ?").run(invoiceId);
}

/** How many PLACED manual calls a shop has had on a Dhaka date
 *  (v0.13.0, Batch 2, audit J-P1-08): the manual per-shop/day cap.
 *  Only calls that reached the retailer count — a row whose
 *  telephony status is 'failed' or 'no-answer' never connected, so
 *  it does not consume the day and a retry stays possible. Every
 *  other status counts (queued / ringing / in-progress / completed /
 *  busy / canceled): a call that rang the shop, even a busy one,
 *  disturbed them once. */
export function manualCallsToday(shopId: number, dhakaDateISO: string): number {
  const row = getDb()
    .prepare(
      "SELECT COUNT(*) AS n FROM calls WHERE shop_id = ? AND source = 'manual' AND date(created_at, '+6 hours') = ? AND status NOT IN ('failed', 'no-answer')"
    )
    .get(shopId, dhakaDateISO) as unknown as { n: number };
  return row.n;
}

export function updateCallStatus(sid: string, status: string, duration?: number): void {
  if (duration !== undefined) {
    getDb().prepare("UPDATE calls SET status = ?, duration = ? WHERE twilio_sid = ?").run(status, duration, sid);
  } else {
    getDb().prepare("UPDATE calls SET status = ? WHERE twilio_sid = ?").run(status, sid);
  }
}

/** Set the conversation outcome (promise_locked, dispute, opted_out, …)
 *  without touching the telephony status. */
export function setCallOutcome(id: number, outcome: string): void {
  getDb().prepare("UPDATE calls SET outcome = ? WHERE id = ?").run(outcome, id);
}

export function appendCallTurn(id: number, role: string, content: string): void {
  const call = getCall(id);
  if (!call) return;
  let history: { role: string; content: string }[] = [];
  try {
    history = JSON.parse(call.history);
    if (!Array.isArray(history)) history = [];
  } catch {
    history = [];
  }
  history.push({ role, content });
  getDb().prepare("UPDATE calls SET history = ? WHERE id = ?").run(JSON.stringify(history), id);
}

export function getCallHistory(id: number): { role: string; content: string }[] {
  const call = getCall(id);
  if (!call) return [];
  try {
    const history = JSON.parse(call.history);
    return Array.isArray(history) ? history : [];
  } catch {
    return [];
  }
}

export function bumpCallNoInput(id: number): number {
  getDb().prepare("UPDATE calls SET no_input = no_input + 1 WHERE id = ?").run(id);
  const call = getCall(id);
  return call?.no_input ?? 0;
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
  created_at: string;
}

/** The user as the API and UI may see them — never the password hash. */
export function toPublicUser(u: UserRow): {
  id: number;
  username: string;
  role: string;
  distributorId: number;
  active: boolean;
  passwordChanged: boolean;
  created_at: string;
} {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    distributorId: u.distributor_id ?? 1,
    active: u.active === 1,
    passwordChanged: u.password_changed_at !== null,
    created_at: u.created_at,
  };
}

export function createUser(username: string, passwordHash: string, role: string, distributorId = 1): number {
  const info = getDb()
    .prepare("INSERT INTO users (username, password_hash, role, distributor_id) VALUES (?, ?, ?, ?)")
    .run(username, passwordHash, role, distributorId);
  return Number(info.lastInsertRowid);
}

/** Move a staff account to another distributor (admin action). The
 *  account's sessions keep working, but from the next request the user
 *  sees only the new distributor's data. */
export function setUserDistributor(id: number, distributorId: number): void {
  getDb().prepare("UPDATE users SET distributor_id = ? WHERE id = ?").run(distributorId, id);
}

export function getUserByUsername(username: string): UserRow | null {
  const row = getDb()
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(username) as unknown as UserRow | undefined;
  return row ? { ...row } : null;
}

export function getUserById(id: number): UserRow | null {
  const row = getDb()
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(id) as unknown as UserRow | undefined;
  return row ? { ...row } : null;
}

export function listUsers(distributorId?: number): UserRow[] {
  // v0.11.16, tenant isolation (review P0): an admin sees only their
  // own distributor's accounts. No argument keeps the old global read
  // — used only by server internals (auth's usersExist check) and
  // tests; every staff-facing route/page must pass the session user's
  // distributor id.
  if (distributorId === undefined) {
    return plain<UserRow>(getDb().prepare("SELECT * FROM users ORDER BY id").all());
  }
  return plain<UserRow>(
    getDb().prepare("SELECT * FROM users WHERE distributor_id = ? ORDER BY id").all(distributorId)
  );
}

export function setUserActive(id: number, active: boolean): void {
  getDb().prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
}

export function setUserPassword(id: number, hash: string, changedAt: string): void {
  getDb()
    .prepare("UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?")
    .run(hash, changedAt, id);
}

export interface SessionRow {
  id: number;
  user_id: number;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

export function createSession(userId: number, tokenHash: string, expiresAt: string): number {
  const info = getDb()
    .prepare("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
    .run(userId, tokenHash, expiresAt);
  return Number(info.lastInsertRowid);
}

export function getSessionByTokenHash(tokenHash: string): SessionRow | null {
  const row = getDb()
    .prepare("SELECT * FROM sessions WHERE token_hash = ?")
    .get(tokenHash) as unknown as SessionRow | undefined;
  return row ? { ...row } : null;
}

export function deleteSession(tokenHash: string): void {
  getDb().prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export function deleteSessionsForUser(userId: number): void {
  getDb().prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

// --- Login throttling (v0.10.1, security fix 3) --------------------------
// 5 consecutive failed sign-ins lock the account for 15 minutes; a
// successful sign-in clears the record. Only failures for an existing,
// active user are recorded (the login route checks that first) —
// unknown usernames never create rows. An expired lock is cleared lazily
// on the next check, and the failure count restarts from 1 after it.
// While locked, further failures do NOT extend the deadline, so an
// attacker cannot hold an account locked forever by failing forever.
export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_LOCK_MINUTES = 15;

export interface LoginAttemptRow {
  username: string;
  failures: number;
  locked_until: string | null;
}

export function getLoginAttempt(username: string): LoginAttemptRow | null {
  const row = getDb()
    .prepare("SELECT * FROM login_attempts WHERE username = ?")
    .get(username) as unknown as LoginAttemptRow | undefined;
  return row ? { ...row } : null;
}

export function isLoginLocked(username: string): boolean {
  const row = getLoginAttempt(username);
  if (!row?.locked_until) return false;
  if (new Date(row.locked_until).getTime() <= Date.now()) {
    getDb().prepare("DELETE FROM login_attempts WHERE username = ?").run(username);
    return false;
  }
  return true;
}

/** Record one failed sign-in. Returns true when this failure trips the
 *  lock (the 5th consecutive failure). */
export function recordLoginFailure(username: string): boolean {
  const db = getDb();
  const row = getLoginAttempt(username);
  let failures = (row?.failures ?? 0) + 1;
  let lockedUntil = row?.locked_until ?? null;
  if (lockedUntil && new Date(lockedUntil).getTime() <= Date.now()) {
    // A previous lock has expired: start counting again from 1.
    failures = 1;
    lockedUntil = null;
  }
  let tripped = false;
  if (failures >= MAX_LOGIN_FAILURES && !lockedUntil) {
    lockedUntil = new Date(Date.now() + LOGIN_LOCK_MINUTES * 60 * 1000).toISOString();
    tripped = true;
  }
  db.prepare(
    `INSERT INTO login_attempts (username, failures, locked_until) VALUES (?, ?, ?)
     ON CONFLICT(username) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until`
  ).run(username, failures, lockedUntil);
  return tripped;
}

export function resetLoginFailures(username: string): void {
  getDb().prepare("DELETE FROM login_attempts WHERE username = ?").run(username);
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

export function createRetailerLink(shopId: number, tokenHash: string, expiresAt: string): number {
  const info = getDb()
    .prepare("INSERT INTO retailer_links (shop_id, token_hash, expires_at) VALUES (?, ?, ?)")
    .run(shopId, tokenHash, expiresAt);
  return Number(info.lastInsertRowid);
}

export function getRetailerLinkByTokenHash(tokenHash: string): RetailerLinkRow | null {
  const row = getDb()
    .prepare("SELECT * FROM retailer_links WHERE token_hash = ?")
    .get(tokenHash) as unknown as RetailerLinkRow | undefined;
  return row ? { ...row } : null;
}

/** Mark a link used, only if it is still unused and unexpired.
 *  Returns true exactly when this call consumed it. */
export function consumeRetailerLink(id: number): boolean {
  const info = getDb()
    .prepare(
      "UPDATE retailer_links SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL AND expires_at > datetime('now')"
    )
    .run(id);
  return info.changes === 1;
}

export interface RetailerSessionRow {
  id: number;
  shop_id: number;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

export function createRetailerSession(shopId: number, tokenHash: string, expiresAt: string): number {
  const info = getDb()
    .prepare("INSERT INTO retailer_sessions (shop_id, token_hash, expires_at) VALUES (?, ?, ?)")
    .run(shopId, tokenHash, expiresAt);
  return Number(info.lastInsertRowid);
}

export function getRetailerSessionByTokenHash(tokenHash: string): RetailerSessionRow | null {
  const row = getDb()
    .prepare("SELECT * FROM retailer_sessions WHERE token_hash = ?")
    .get(tokenHash) as unknown as RetailerSessionRow | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    getDb().prepare("DELETE FROM retailer_sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  return { ...row };
}

export function deleteRetailerSession(tokenHash: string): void {
  getDb().prepare("DELETE FROM retailer_sessions WHERE token_hash = ?").run(tokenHash);
}
