// Transactional disputes and shifts (v0.17.0, F-12): openDispute,
// resolveDispute and applyDeliveryShift each used to run two or three
// statements without a transaction — a crash between them left the
// dispute and the invoice (or the promise date and the due date)
// disagreeing. All three now run inside one BEGIN IMMEDIATE
// transaction (with the settleInvoice isTransaction guard, so a caller
// that already holds a transaction does not nest one). Verification
// here is behaviour + code inspection: each pair of statements lands
// together in both directions, the shift is idempotent, the guard
// works inside an outer transaction, and source pins assert the
// transaction statements are present in each function.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-txn-dispute-0170-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");

after(() => removeTestDir(dir, db));

function fixture(amount = 10000, dueDate = "2026-12-10") {
  const shopId = db.createShop("Txn Shop", "01710000111", 50000);
  const invoiceId = db.createInvoice(shopId, `INV-T${invoiceIdCounter++}`, amount, dueDate);
  const promiseId = db.createPromise(invoiceId, amount, dueDate);
  return { shopId, invoiceId, promiseId };
}
let invoiceIdCounter = 1;

test("openDispute lands the dispute row AND the DISPUTED invoice together; resolve restores both together", () => {
  const { invoiceId } = fixture();
  const disputeId = db.openDispute(invoiceId, "goods short", "RETURN");
  assert.ok(disputeId > 0);
  assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.status, "DISPUTED");
  assert.equal(db.openDisputeReason(invoiceId), "goods short");
  db.resolveDispute(invoiceId, "replacement sent");
  assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal(db.openDisputeReason(invoiceId), null, "no OPEN dispute remains");
  assert.equal(db.getResolutionNote(invoiceId), "replacement sent");
});

test("openDispute and resolveDispute work inside an outer transaction (no nested-BEGIN error)", () => {
  const { invoiceId } = fixture();
  const conn = db.getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    db.openDispute(invoiceId, "wrong bill", "WRONG_CHARGE");
    assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.status, "DISPUTED");
    db.resolveDispute(invoiceId, "fixed");
    assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.status, "OPEN");
    conn.exec("COMMIT");
  } catch (e) {
    conn.exec("ROLLBACK");
    throw e;
  }
  assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal(db.openDisputeReason(invoiceId), null);
});

test("applyDeliveryShift moves the promise date AND the invoice due date together, idempotently", () => {
  const { invoiceId, promiseId } = fixture(10000, "2026-12-10");
  const deliveryId = db.recordDelivery(promiseId, "2026-12-03", "rice 10 bags", 10000, "photo", "2026-12-01");
  const first = db.applyDeliveryShift(promiseId, deliveryId);
  assert.equal(first.daysLate, 2);
  assert.equal(first.effectiveDate, "2026-12-12");
  assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.due_date, "2026-12-12");
  assert.equal(db.listPromises().find((p) => p.id === promiseId)!.promised_date, "2026-12-12");
  const second = db.applyDeliveryShift(promiseId, deliveryId);
  assert.equal(second.effectiveDate, "2026-12-12", "re-applying must not shift twice");
  assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.due_date, "2026-12-12");
  assert.equal(db.listPromises().find((p) => p.id === promiseId)!.promised_date, "2026-12-12");
});

test("applyDeliveryShift works inside an outer transaction (no nested-BEGIN error)", () => {
  const { invoiceId, promiseId } = fixture(10000, "2026-12-10");
  const deliveryId = db.recordDelivery(promiseId, "2026-12-03", "rice 10 bags", 10000, "photo", "2026-12-01");
  const conn = db.getDb();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const shift = db.applyDeliveryShift(promiseId, deliveryId);
    assert.equal(shift.effectiveDate, "2026-12-12");
    conn.exec("COMMIT");
  } catch (e) {
    conn.exec("ROLLBACK");
    throw e;
  }
  assert.equal(db.listInvoices().find((i) => i.id === invoiceId)!.due_date, "2026-12-12");
  assert.equal(db.listPromises().find((p) => p.id === promiseId)!.promised_date, "2026-12-12");
});

test("source pins: openDispute, resolveDispute and applyDeliveryShift each run in one transaction", () => {
  const src = readFileSync(new URL("../lib/db.ts", import.meta.url), "utf8");
  for (const fn of ["export function openDispute(", "export function resolveDispute(", "export function applyDeliveryShift("]) {
    const start = src.indexOf(fn);
    assert.ok(start >= 0, `${fn} exists`);
    // The next exported function bounds this one's body.
    const next = src.indexOf("\nexport function", start + fn.length);
    const body = src.slice(start, next === -1 ? undefined : next);
    assert.ok(body.includes("BEGIN IMMEDIATE"), `${fn} opens a transaction`);
    assert.ok(body.includes("COMMIT"), `${fn} commits`);
    assert.ok(body.includes("ROLLBACK"), `${fn} rolls back on error`);
    assert.ok(body.includes("isTransaction"), `${fn} guards against nesting`);
  }
});
