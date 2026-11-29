import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDeliveryRule, type DeliveryRule } from "./rules.ts";
import { receiptHash, verifyReceiptHash } from "./receipts.ts";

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

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  const schema = readFileSync(schemaPath(), "utf8");
  db.exec(schema);
  // Migrations for DBs created before these columns existed (SQLite has no
  // ADD COLUMN IF NOT EXISTS, so check pragma table_info first).
  ensureColumn("calls", "stream_token", "TEXT NOT NULL DEFAULT ''");
  ensureColumn("promises", "delivery_late_days", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("shops", "delivery_rule", `TEXT NOT NULL DEFAULT '{"shiftPerLateDay":1,"maxShiftDays":7}'`);
  ensureColumn("shops", "distributor_id", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn("disputes", "category", "TEXT NOT NULL DEFAULT 'OTHER'");
  ensureColumn("receipts", "hash", "TEXT NOT NULL DEFAULT ''");
  ensureColumn("payments", "paid_at", "TEXT NOT NULL DEFAULT (datetime('now'))");
  return db;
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

export function listShops(): ShopRow[] {
  return plain<ShopRow>(getDb().prepare("SELECT * FROM shops ORDER BY id").all());
}

export function listInvoices(): InvoiceRow[] {
  return plain<InvoiceRow>(
    getDb().prepare("SELECT * FROM invoices ORDER BY due_date").all()
  );
}

export function createShop(name: string, phone: string, weeklyCap: number): number {
  const info = getDb()
    .prepare("INSERT INTO shops (name, phone, weekly_cap) VALUES (?, ?, ?)")
    .run(name, phone, weeklyCap);
  return Number(info.lastInsertRowid);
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

export interface PaymentRow {
  id: number;
  invoice_id: number | null;
  amount: number;
  source: string;
  reference: string;
  matched: number;
  created_at: string;
}

export function recordPayment(
  invoiceId: number | null,
  amount: number,
  source: string,
  reference: string,
  matched: boolean,
  paidAt?: string
): number {
  const info = getDb()
    .prepare(
      "INSERT INTO payments (invoice_id, amount, source, reference, matched, paid_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(
      invoiceId,
      amount,
      source,
      reference,
      matched ? 1 : 0,
      paidAt ?? new Date().toISOString().slice(0, 10)
    );
  return Number(info.lastInsertRowid);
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

export function settleInvoice(invoiceId: number): void {
  getDb().prepare("UPDATE invoices SET status = 'SETTLED' WHERE id = ?").run(invoiceId);
}

export interface PaymentAttemptRow {
  id: number;
  invoice_id: number;
  amount: number;
  bkash_payment_id: string | null;
  bkash_trx_id: string | null;
  status: string; // created | executed | verified | failed
  idempotency_key: string;
  created_at: string;
}

/** Mint a bKash payment attempt. A fresh idempotency key (random UUID)
 *  is generated per create, so a retried create never reuses a paymentID. */
export function createPaymentAttempt(invoiceId: number, amount: number): PaymentAttemptRow {
  const key = randomUUID();
  const info = getDb()
    .prepare(
      "INSERT INTO payment_attempts (invoice_id, amount, idempotency_key) VALUES (?, ?, ?)"
    )
    .run(invoiceId, amount, key);
  return getPaymentAttempt(Number(info.lastInsertRowid))!;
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

export function listPayments(): PaymentRow[] {
  return plain<PaymentRow>(
    getDb().prepare("SELECT * FROM payments ORDER BY id DESC").all()
  );
}

export interface PromiseRow {
  id: number;
  invoice_id: number;
  amount: number;
  promised_date: string;
  status: string;
  created_at: string;
  delivery_late_days: number;
  shop_id?: number;
  invoice_number?: string;
  shop_name?: string;
}

export function listPromises(): PromiseRow[] {
  return plain<PromiseRow>(
    getDb()
      .prepare(
        `SELECT p.*, i.number AS invoice_number, i.shop_id AS shop_id, s.name AS shop_name
         FROM promises p
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY p.id DESC`
      )
      .all()
  );
}

/** Total currently LOCKED against one retailer's weekly cap, across ALL
 *  shops sharing that shop's phone number — i.e. across all distributors
 *  the retailer deals with. Retailer identity across distributors is the
 *  shop phone number: same phone = same retailer = one shared cap. */
export function lockedTotalForShop(shopId: number): number {
  const shop = getDb()
    .prepare("SELECT phone FROM shops WHERE id = ?")
    .get(shopId) as unknown as { phone: string } | undefined;
  if (!shop || !shop.phone) {
    const row = getDb()
      .prepare(
        `SELECT COALESCE(SUM(p.amount),0) AS total
         FROM promises p JOIN invoices i ON i.id = p.invoice_id
         WHERE i.shop_id = ? AND p.status = 'LOCKED'`
      )
      .get(shopId) as unknown as { total: number };
    return row.total;
  }
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(p.amount),0) AS total
       FROM promises p
       JOIN invoices i ON i.id = p.invoice_id
       JOIN shops s ON s.id = i.shop_id
       WHERE s.phone = ? AND p.status = 'LOCKED'`
    )
    .get(shop.phone) as unknown as { total: number };
  return row.total;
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
  promise_id: number;
  shop_name: string;
  amount: number;
  promised_date: string;
  invoice_number: string;
}

export function listReceipts(): ReceiptRow[] {
  return plain<ReceiptRow>(
    getDb()
      .prepare(
        `SELECT r.code, r.hash, r.promise_id, s.name AS shop_name, p.amount, p.promised_date, i.number AS invoice_number
         FROM receipts r
         JOIN promises p ON p.id = r.promise_id
         JOIN invoices i ON i.id = p.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY r.id DESC`
      )
      .all()
  );
}

/** Re-check a receipt: look it up, recompute the hash from the stored
 *  promise facts, and say whether it matches. Returns null when no receipt
 *  with that code exists. */
export function verifyReceipt(
  code: string
): { valid: boolean; code: string; shop_name: string; amount: number; promised_date: string; invoice_number: string; hashPrefix: string } | null {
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
  return {
    valid: verifyReceiptHash(row.code, row.promise_id, row.amount, row.promised_date, row.hash),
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
  const info = getDb()
    .prepare("INSERT INTO disputes (invoice_id, reason, category) VALUES (?, ?, ?)")
    .run(invoiceId, reason, category);
  getDb().prepare("UPDATE invoices SET status = 'DISPUTED' WHERE id = ?").run(invoiceId);
  return Number(info.lastInsertRowid);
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
  products: string;
  price: number;
  evidence: string;
  created_at: string;
}

/** Record a delivery against a promise, with evidence (a note or a photo
 *  reference supplied by the distributor). */
export function recordDelivery(
  promiseId: number,
  deliveryDate: string,
  products: string,
  price: number,
  evidence: string
): number {
  const info = getDb()
    .prepare(
      "INSERT INTO deliveries (promise_id, delivery_date, products, price, evidence) VALUES (?, ?, ?, ?, ?)"
    )
    .run(promiseId, deliveryDate, products, price, evidence);
  return Number(info.lastInsertRowid);
}

export function getDeliveryForPromise(promiseId: number): DeliveryRow | null {
  const row = getDb()
    .prepare("SELECT * FROM deliveries WHERE promise_id = ? ORDER BY id DESC LIMIT 1")
    .get(promiseId) as unknown as DeliveryRow | undefined;
  return row ? { ...row } : null;
}

export function updateInvoiceDueDate(invoiceId: number, dueDate: string): void {
  getDb().prepare("UPDATE invoices SET due_date = ? WHERE id = ?").run(dueDate, invoiceId);
}

export function resolveDispute(invoiceId: number): void {
  getDb()
    .prepare("UPDATE disputes SET status = 'RESOLVED' WHERE invoice_id = ? AND status = 'OPEN'")
    .run(invoiceId);
  getDb().prepare("UPDATE invoices SET status = 'OPEN' WHERE id = ?").run(invoiceId);
}

export function openDisputeReason(invoiceId: number): string | null {
  const row = getDb()
    .prepare("SELECT reason FROM disputes WHERE invoice_id = ? AND status = 'OPEN' ORDER BY id DESC LIMIT 1")
    .get(invoiceId) as unknown as { reason: string } | undefined;
  return row?.reason ?? null;
}

/** Close a locked promise. KEPT mints a PromiseProof receipt (positive
 *  only, no score) unless one already exists for this promise. The receipt
 *  carries a SHA-256 hash of its own facts, so it can be re-checked later
 *  with GET /api/receipts/verify — the code alone proves nothing. */
export function closePromise(promiseId: number, outcome: "KEPT" | "BROKEN"): { receiptCode: string | null; receiptHash: string | null } {
  getDb().prepare("UPDATE promises SET status = ? WHERE id = ?").run(outcome, promiseId);
  if (outcome !== "KEPT") return { receiptCode: null, receiptHash: null };
  const existing = getDb()
    .prepare("SELECT code, hash FROM receipts WHERE promise_id = ?")
    .get(promiseId) as unknown as { code: string; hash: string } | undefined;
  if (existing) return { receiptCode: existing.code, receiptHash: existing.hash };
  const promise = getDb()
    .prepare("SELECT amount, promised_date FROM promises WHERE id = ?")
    .get(promiseId) as unknown as { amount: number; promised_date: string };
  const count = (getDb().prepare("SELECT COUNT(*) AS c FROM receipts").get() as unknown as { c: number }).c;
  const code = `DM-${1042 + count}`;
  const hash = receiptHash(code, promiseId, promise.amount, promise.promised_date);
  getDb()
    .prepare("INSERT INTO receipts (promise_id, code, hash) VALUES (?, ?, ?)")
    .run(promiseId, code, hash);
  return { receiptCode: code, receiptHash: hash };
}

export function getPermissions(): Map<number, boolean> {
  const rows = plain<{ shop_id: number; calls_allowed: number }>(
    getDb().prepare("SELECT * FROM shop_permissions").all()
  );
  return new Map(rows.map((r) => [r.shop_id, r.calls_allowed === 1]));
}

export function setPermission(shopId: number, allowed: boolean): void {
  getDb()
    .prepare(
      "INSERT INTO shop_permissions (shop_id, calls_allowed) VALUES (?, ?) ON CONFLICT(shop_id) DO UPDATE SET calls_allowed = excluded.calls_allowed"
    )
    .run(shopId, allowed ? 1 : 0);
}

export interface EscalationRow {
  id: number;
  summary: string;
  status: string;
  created_at: string;
  invoice_number: string;
  shop_name: string;
}

export function createEscalation(invoiceId: number, summary: string): number {
  const info = getDb()
    .prepare("INSERT INTO escalations (invoice_id, summary) VALUES (?, ?)")
    .run(invoiceId, summary);
  return Number(info.lastInsertRowid);
}

export function listEscalations(): EscalationRow[] {
  return plain<EscalationRow>(
    getDb()
      .prepare(
        `SELECT e.*, i.number AS invoice_number, s.name AS shop_name
         FROM escalations e
         JOIN invoices i ON i.id = e.invoice_id
         JOIN shops s ON s.id = i.shop_id
         ORDER BY e.id DESC`
      )
      .all()
  );
}

export function outstandingTotal(): number {
  const row = getDb()
    .prepare(
      "SELECT COALESCE(SUM(amount),0) AS total FROM invoices WHERE status != 'SETTLED'"
    )
    .get() as unknown as { total: number };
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
  created_at: string;
}

/** Phone-call audit log. One row per outbound Twilio call; the status
 *  webhook only updates status/duration/outcome here — it never settles,
 *  promises, or changes an invoice. A fresh random stream token is
 *  minted per call (v0.10.1, security fix 5): the media-twiml route
 *  hands it to Twilio as a <Stream> custom parameter and the bridge
 *  verifies it before accepting the stream. */
export function recordCall(invoiceId: number, shopId: number, sid: string, status: string): number {
  const streamToken = randomBytes(32).toString("hex");
  const info = getDb()
    .prepare("INSERT INTO calls (invoice_id, shop_id, twilio_sid, status, stream_token) VALUES (?, ?, ?, ?, ?)")
    .run(invoiceId, shopId, sid, status, streamToken);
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
  password_changed_at: string | null;
  active: number; // 1 = enabled, 0 = disabled
  created_at: string;
}

/** The user as the API and UI may see them — never the password hash. */
export function toPublicUser(u: UserRow): {
  id: number;
  username: string;
  role: string;
  active: boolean;
  passwordChanged: boolean;
  created_at: string;
} {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    active: u.active === 1,
    passwordChanged: u.password_changed_at !== null,
    created_at: u.created_at,
  };
}

export function createUser(username: string, passwordHash: string, role: string): number {
  const info = getDb()
    .prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)")
    .run(username, passwordHash, role);
  return Number(info.lastInsertRowid);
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

export function listUsers(): UserRow[] {
  return plain<UserRow>(getDb().prepare("SELECT * FROM users ORDER BY id").all());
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
