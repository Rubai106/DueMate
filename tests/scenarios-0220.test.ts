// v0.22.0 — brief scenarios not covered elsewhere:
//  9  a QR/bKash payment the retailer reports (transaction number noted)
//     is not counted until verified;
// 16  a partially paid invoice that is then disputed: the verified part
//     stays verified, the remainder is reported as disputed (never chased,
//     never in undisputed outstanding).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { dhakaTodayISO } from "../lib/dates.ts";

const { schema, db } = await setupTestSchema("scenarios0220");
after(() => teardownTestSchema(schema, db));
const today = dhakaTodayISO();
const state = async (id: number) => (await db.getPool().query("SELECT * FROM invoice_financial_state WHERE id=$1", [id])).rows[0];

test("scenario 9: a reported bKash/QR transaction number is not money until verified", async () => {
  const shop = await db.createShop("QR Store", "", 50000);
  const inv = await db.createInvoice(shop, "QR-1", 8000, today);
  await db.recordBkashTrxNote(inv, "TRX9AB12CD34", "staff-1");
  const s = await state(inv);
  assert.equal(Number(s.allocated_total), 0);
  assert.equal(Number(s.collectible), 8000);
  assert.equal(s.status, "OPEN");
});

test("scenario 16: disputed partial invoice — verified part kept, remainder disputed and separate", async () => {
  const shop = await db.createShop("Partial Dispute Store", "", 50000);
  const inv = await db.createInvoice(shop, "PD-1", 10000, today);
  const cash = await db.recordCashPaymentAtomic(inv, 4000, "CASH", "test", "pd-cash-1");
  assert.ok(cash.ok);
  if (cash.ok) await db.confirmCashPaymentAtomic(cash.paymentId, 1);
  await db.openDispute(inv, "Retailer says 2 cartons were short");
  const s = await state(inv);
  assert.equal(s.status, "DISPUTED");
  assert.equal(Number(s.allocated_total), 4000, "the verified part stays verified");
  assert.equal(Number(s.collectible), 0, "nothing is collectible while disputed");
  const ageing = await db.ageingReport(1, { asOf: today });
  const disputed = ageing.reduce((n, r) => n + r.disputed, 0);
  assert.equal(disputed >= 6000, true, "the 6,000 remainder is reported as disputed");
  const rows = await db.exportLedgerRows(1, today);
  const row = rows.find((r) => r.invoice === "PD-1")!;
  assert.equal(Number(row.disputed_remainder), 6000);
  assert.equal(Number(row.outstanding), 0);
  assert.equal(Number(row.verified_paid), 4000);
});

test("scenarios 12–14: return, damaged-goods and scheme notes each reduce only what is owed, once approved", async () => {
  const pool = db.getPool();
  const owner = await db.createUser("sc-owner", "x", "admin", 1);
  const acct = await db.createUser("sc-acct", "x", "accountant", 1);
  const shop = await db.createShop("Credit Mix Store", "", 50000);
  const inv = await db.createInvoice(shop, "CM-1", 9000, today);
  let n = 0;
  for (const category of ["return", "damaged", "scheme"] as const) {
    const r = await db.createAdjustment({ distributorId: 1, actor: { id: acct, role: "accountant" }, invoiceId: inv, category,
      description: `${category} items`, quantity: 1, amount: 1000, reason: `synthetic ${category}`, supportingRef: "", idempotencyKey: `sc-${category}`, submit: true });
    assert.equal(r.status, 201, category);
    const id = (r.body as { adjustment: { id: number } }).adjustment.id;
    assert.equal(Number((await state(inv)).collectible), 9000 - n * 1000, `${category} changes nothing until approved`);
    const d = await db.decideAdjustment({ distributorId: 1, actor: { id: owner, role: "admin" }, id, decision: "approve", note: "" });
    assert.equal(d.status, 200, category);
    n++;
  }
  const s = await state(inv);
  assert.equal(Number(s.amount), 9000, "face value unchanged");
  assert.equal(Number(s.credited_total), 3000);
  assert.equal(Number(s.allocated_total), 0, "credits are not payments");
  assert.equal(Number(s.collectible), 6000);
  const cats = (await pool.query("SELECT category FROM invoice_adjustments WHERE invoice_id=$1 AND status='approved' ORDER BY id", [inv])).rows.map((r) => r.category);
  assert.deepEqual(cats, ["return", "damaged", "scheme"]);
});
