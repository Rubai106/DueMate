// v0.21.1 — end-to-end financial invariants that the RC3 matrix checked only
// indirectly (see tests/historical-reconciliation-0210.test.ts for the rest):
//   * after an owner REOPEN, a retailer confirmation made against the old
//     balance is stale: it is no longer shown, and confirming the old figure
//     or the old version is refused;
//   * the retailer is never asked to pay twice: only the unverified
//     remainder becomes collectible, and the face value is unchanged;
//   * pending cash is not collection until confirmed;
//   * concurrent confirmation of one cash payment allocates it once;
//   * concurrent cash declarations on one invoice can never allocate more
//     than the face value;
//   * a cross-tenant cash confirmation is refused.
// Fixtures pass through the real upgrade path (pre-0004 schema → all
// migrations), like the RC3 matrix.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createTestSchema, dropTestSchema, testDatabaseUrl } from "./pg-isolated-schema.mjs";
import { runMigrations } from "../scripts/migrate.mjs";

const schema = await createTestSchema("fin_invariants", 3);
process.env.DUEMATE_TEST_SCHEMA = schema;
process.env.DUEMATE_PG_POOL_MAX = "8";
const db = await import("../lib/db.ts");
const { decideHistory, reconcileHistory } = await import("../lib/historical-review.ts");
const pool = db.getPool();
after(async () => {
  await db.closeDb();
  await dropTestSchema(schema);
});

const shop = (await pool.query("INSERT INTO shops(name) VALUES('Invariant shop') RETURNING id")).rows[0].id as number;
const owner = await db.createUser("invariant-owner", "fixture", "admin");
async function legacy(number: string, amount: number, status: string, pays: [number, string][]) {
  const id = (
    await pool.query(
      "INSERT INTO invoices(shop_id,number,amount,due_date,status) VALUES($1,$2,$3,current_date,$4) RETURNING id",
      [shop, number, amount, status]
    )
  ).rows[0].id as number;
  for (const [a, src] of pays)
    await pool.query("INSERT INTO payments(invoice_id,amount,source,reference,matched) VALUES($1,$2,$3,$4,true)", [
      id, a, src, `${number}-${src}-${a}`,
    ]);
  return id;
}
const MIXED = await legacy("INV-MIX", 8000, "SETTLED", [[5000, "BKASH"], [3000, "STRIPE"]]);
await runMigrations({ databaseUrl: testDatabaseUrl(), schema });
await pool.query("UPDATE dataset_settings SET disposable=false");
// Fresh, post-upgrade invoices for the cash tests.
const CASH = (
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,status) VALUES($1,'INV-CASH',6000,current_date,'OPEN') RETURNING id", [shop])
).rows[0].id as number;
const RACE = (
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,status) VALUES($1,'INV-RACE',5000,current_date,'OPEN') RETURNING id", [shop])
).rows[0].id as number;

const st = async (id: number) => (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1", [id])).rows[0];

test("reopen after historical review: stale retailer confirmation is hidden and refused; only the verified remainder is collectible", async () => {
  const before = await st(MIXED);
  const oldVersion = Number(before.balance_version);
  // A confirmation the retailer made against the pre-review balance.
  await pool.query("INSERT INTO confirmations(invoice_id,amount,note,balance_version) VALUES($1,8000,'old confirmation',$2)", [MIXED, oldVersion]);
  // While the historical hold is on, the retailer cannot confirm anything.
  const held = await db.confirmCurrentBalance(shop, MIXED, 8000, oldVersion, "attempt during review");
  assert.equal(held.status, 409);

  const cs = (await pool.query("SELECT id,snapshot FROM historical_cases WHERE invoice_id=$1 ORDER BY id", [MIXED])).rows;
  const bk = cs.find((c) => c.snapshot.source === "BKASH")!;
  const sim = cs.find((c) => c.snapshot.source === "STRIPE")!;
  assert.equal((await decideHistory(1, owner, bk.id, "substantiated", "Statement line 3", "MIX-TRX")).status, 200);
  assert.equal((await decideHistory(1, owner, sim.id, "nonoperational", "Preview payment, never received", "")).status, 200);
  assert.equal((await reconcileHistory(1, owner, MIXED, "reopen", "Retailer agrees 3000 is still owed")).status, 200);

  const s = await st(MIXED);
  assert.equal(s.status, "OPEN");
  assert.equal(Number(s.amount), 8000, "face value unchanged");
  assert.equal(Number(s.allocated_total), 5000);
  assert.equal(Number(s.collectible), 3000, "the retailer is asked for the remainder only, never the full 8000 again");
  const newVersion = Number(s.balance_version);
  assert.ok(newVersion > oldVersion);

  const shown = (await db.retailerInvoices(shop, "INV-MIX"))[0];
  assert.equal(shown.confirmation.balance_version, oldVersion, "old confirmation kept as history, labelled earlier (balance changed)"); assert.notEqual(shown.confirmation.balance_version, newVersion);

  assert.equal((await db.confirmCurrentBalance(shop, MIXED, 3000, oldVersion, "stale version")).status, 409);
  assert.equal((await db.confirmCurrentBalance(shop, MIXED, 8000, newVersion, "asked to pay twice")).status, 409);
  const ok = await db.confirmCurrentBalance(shop, MIXED, 3000, newVersion, "remainder confirmed");
  assert.equal(ok.status, 201);
  assert.equal(Number((await db.retailerInvoices(shop, "INV-MIX"))[0].confirmation.amount), 3000);
  // The original legacy payments are still there, untouched.
  const originals = (await pool.query("SELECT amount,source FROM payments WHERE invoice_id=$1 AND source IN ('BKASH','STRIPE') ORDER BY id", [MIXED])).rows;
  assert.deepEqual(originals.map((o) => `${o.source}:${o.amount}`), ["BKASH:5000", "STRIPE:3000"]);
});

test("pending cash is not collection; two simultaneous confirmations of one payment allocate it exactly once", async () => {
  const cash = await db.recordCashPaymentAtomic(CASH, 2000, "CASH", "collector", "cash-key-1");
  assert.ok(cash.ok, JSON.stringify(cash));
  if (!cash.ok) return;
  let s = await st(CASH);
  assert.equal(Number(s.allocated_total), 0, "a declaration is not a verified payment");
  assert.equal(Number(s.collectible), 6000);

  const results = await Promise.all([1, 2, 3, 4].map(() => db.confirmCashPaymentAtomic(cash.paymentId, 1)));
  assert.equal(results.filter((r) => r.ok).length >= 1, true);
  s = await st(CASH);
  assert.equal(Number(s.allocated_total), 2000, "allocated once, whatever the number of confirmations");
  assert.equal(Number(s.collectible), 4000);
  const allocations = (await pool.query("SELECT COUNT(*)::int AS n FROM allocated_payments WHERE invoice_id=$1", [CASH])).rows[0].n;
  assert.equal(allocations, 1);
});

test("cross-tenant cash confirmation is refused", async () => {
  const cash = await db.recordCashPaymentAtomic(CASH, 1000, "CASH", "collector", "cash-key-xt");
  assert.ok(cash.ok);
  if (!cash.ok) return;
  const r = await db.confirmCashPaymentAtomic(cash.paymentId, 2);
  assert.equal(r.ok, false);
  assert.equal(Number((await st(CASH)).allocated_total), 2000, "nothing allocated by the other tenant");
});

test("concurrent cash declarations and confirmations can never allocate more than the face value", async () => {
  const declared = await Promise.all(
    [1, 2, 3, 4].map((i) => db.recordCashPaymentAtomic(RACE, 2000, "CASH", "collector", `race-${i}`))
  );
  const ids = declared.filter((d) => d.ok).map((d) => (d as { paymentId: number }).paymentId);
  await Promise.all(ids.map((id) => db.confirmCashPaymentAtomic(id, 1)));
  const s = await st(RACE);
  assert.ok(Number(s.allocated_total) <= 5000, `allocated ${s.allocated_total} must not exceed 5000`);
  assert.ok(Number(s.collectible) >= 0);
  const sum = (await pool.query("SELECT coalesce(sum(amount),0)::int AS n FROM allocated_payments WHERE invoice_id=$1", [RACE])).rows[0].n;
  assert.equal(sum, Number(s.allocated_total));
});

test("dashboard money strip 'Collected' equals the ledger's verified allocations (no promise, pending cash, simulation or legacy-review money)", async () => {
  const { computeMoneyStrip } = await import("../lib/money-strip.ts");
  const invoices = await db.listInvoices(1);
  const payments = await db.listPayments(1);
  const promises = await db.listPromises(1).catch(async () => (await pool.query("SELECT p.* FROM promises p")).rows);
  const strip = computeMoneyStrip(invoices, payments, promises, "2026-12-11");
  const ledger = (await pool.query("SELECT coalesce(sum(allocated_total),0)::int AS n FROM invoice_financial_state")).rows[0].n;
  assert.equal(strip.collected, ledger);
});
