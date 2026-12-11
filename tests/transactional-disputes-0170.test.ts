import {dhakaTodayISO} from "../lib/dates.ts";
// Transactional disputes and shifts (v0.17.0, F-12): openDispute,
// resolveDispute and applyDeliveryShift each used to run two or three
// statements without a transaction — a crash between them left the
// dispute and the invoice (or the promise date and the due date)
// disagreeing. All three now run inside one withTx transaction (and
// take an optional pg client, so a caller that already holds a
// transaction passes it in instead of nesting one). Verification here
// is behaviour + code inspection: each pair of statements lands
// together in both directions, the shift is idempotent, an outer
// transaction rolls everything back on failure, and source pins assert
// the transaction plumbing is present in each function.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("transactional_disputes_0170");



after(() => teardownTestSchema(schema, db));

async function fixture(amount = 10000, dueDate = dhakaTodayISO()) {
  const shopId = await db.createShop("Txn Shop", "01710000111", 50000);
  const invoiceId = await db.createInvoice(shopId, `INV-T${invoiceIdCounter++}`, amount, dueDate);
  const promiseId = await db.createPromise(invoiceId, amount, dueDate);
  return { shopId, invoiceId, promiseId };
}
let invoiceIdCounter = 1;

test("openDispute lands the dispute row AND the DISPUTED invoice together; resolve restores both together", async () => {
  const { invoiceId } = await fixture();
  const disputeId = await db.openDispute(invoiceId, "goods short", "RETURN");
  assert.ok(disputeId > 0);
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "DISPUTED");
  assert.equal(await db.openDisputeReason(invoiceId), "goods short");
  await db.resolveDispute(invoiceId, "replacement sent");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal(await db.openDisputeReason(invoiceId), null, "no OPEN dispute remains");
  assert.equal(await db.getResolutionNote(invoiceId), "replacement sent");
});

test("openDispute and resolveDispute work inside an outer transaction (no nested-BEGIN error)", async () => {
  const { invoiceId } = await fixture();
  // The helpers take the outer transaction's client and join it — the
  // pool reads below would not see uncommitted rows, so the in-tx
  // assertions read through the client itself.
  await db.withTx(async (client) => {
    await db.openDispute(invoiceId, "wrong bill", "WRONG_CHARGE", client);
    const disputed = await client.query("SELECT status FROM invoices WHERE id = $1", [invoiceId]);
    assert.equal(disputed.rows[0].status, "DISPUTED");
    await db.resolveDispute(invoiceId, "fixed", client);
    const open = await client.query("SELECT status FROM invoices WHERE id = $1", [invoiceId]);
    assert.equal(open.rows[0].status, "OPEN");
  });
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal(await db.openDisputeReason(invoiceId), null);
});

test("a failure inside the outer transaction rolls the dispute back with it", async () => {
  const { invoiceId } = await fixture();
  await assert.rejects(
    db.withTx(async (client) => {
      await db.openDispute(invoiceId, "wrong bill", "WRONG_CHARGE", client);
      throw new Error("boom mid-transaction");
    }),
    /boom mid-transaction/
  );
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal(await db.openDisputeReason(invoiceId), null, "no dispute row survives the rollback");
});

test("applyDeliveryShift moves the promise date AND the invoice due date together, idempotently", async () => {
  const { invoiceId, promiseId } = await fixture(10000, "2026-12-10");
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-03", "rice 10 bags", 10000, "photo", "2026-12-01");
  const first = await db.applyDeliveryShift(promiseId, deliveryId);
  assert.equal(first.daysLate, 2);
  assert.equal(first.effectiveDate, "2026-12-12");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.due_date, "2026-12-12");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)!.promised_date, "2026-12-12");
  const second = await db.applyDeliveryShift(promiseId, deliveryId);
  assert.equal(second.effectiveDate, "2026-12-12", "re-applying must not shift twice");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.due_date, "2026-12-12");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)!.promised_date, "2026-12-12");
});

test("applyDeliveryShift works inside an outer transaction (no nested-BEGIN error)", async () => {
  const { invoiceId, promiseId } = await fixture(10000, "2026-12-10");
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-03", "rice 10 bags", 10000, "photo", "2026-12-01");
  const shift = await db.withTx(async (client) => db.applyDeliveryShift(promiseId, deliveryId, client));
  assert.equal(shift.effectiveDate, "2026-12-12");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.due_date, "2026-12-12");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)!.promised_date, "2026-12-12");
});

test("source pins: openDispute, resolveDispute and applyDeliveryShift each run in one transaction", () => {
  const src = readFileSync(new URL("../lib/db.ts", import.meta.url), "utf8");
  for (const fn of ["export async function openDispute(", "export async function resolveDispute(", "export async function applyDeliveryShift("]) {
    const start = src.indexOf(fn);
    assert.ok(start >= 0, `${fn} exists`);
    // The next exported function bounds this one's body.
    const next = src.indexOf("\nexport async function", start + fn.length);
    const body = src.slice(start, next === -1 ? undefined : next);
    assert.ok(body.includes("withTx"), `${fn} runs inside withTx`);
    assert.ok(/client\?\s*:\s*(pg\.PoolClient|DbClient)/.test(body), `${fn} takes an optional outer-transaction client`);
    // The join takes two shapes in this file — `if (client) return run(client);`
    // (openDispute) and `if (client) await run(client);` (resolveDispute,
    // applyDeliveryShift) — either way the caller's client is used, never nested.
    assert.ok(/if \(client\)|client\s*\?\s*apply\(client\)/.test(body), `${fn} joins the caller's transaction instead of nesting`);
  }
});
