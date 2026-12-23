// The side-menu counts were rewritten to read a workspace's bills once
// instead of asking the ledger view twice. These tests keep the old question
// as the referee: same numbers for every kind of bill, in every workspace.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("menu_counts");
after(() => teardownTestSchema(schema, db));

const REFEREE = `SELECT count(DISTINCT f.shop_id)::int AS shops, count(*)::int AS due
  FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
  WHERE s.distributor_id = $1 AND f.status <> 'SETTLED' AND greatest(f.accounting_remainder, 0) > 0`;

test("menu counts equal the ledger view for open, part-paid, credited, disputed, settled and held bills", async () => {
  const pool = db.getPool();
  const other = Number((await pool.query("INSERT INTO distributors(name) VALUES('Other house') RETURNING id")).rows[0].id);
  const shops = [await db.createShop("MC One", "01710000901", 900000), await db.createShop("MC Two", "01710000902", 900000),
    await db.createShop("MC Paid", "01710000903", 900000)];
  const bill = (shop: number, n: string, amount = 1000) => db.createInvoice(shop, n, amount, "2027-01-01");
  const pay = (invoice: number, amount: number, matched = true) => pool.query(
    "INSERT INTO payments(invoice_id,amount,source,matched,reference) VALUES($1,$2,'CASH',$3,$4)", [invoice, amount, matched, `MC-${invoice}-${amount}`]);
  const open = await bill(shops[0], "MC-OPEN");
  const part = await bill(shops[0], "MC-PART"); await pay(part, 400);
  const reported = await bill(shops[0], "MC-REPORTED"); await pay(reported, 1000, false);
  const credited = await bill(shops[1], "MC-CREDIT");
  const person = async (name: string, role: string) => Number((await pool.query("INSERT INTO users(username,password_hash,role,distributor_id) VALUES($1,'x',$2,1) RETURNING id", [name, role])).rows[0].id);
  const [clerk, boss] = [await person("mc-clerk", "staff"), await person("mc-boss", "admin")];
  const note = await db.createAdjustment({ distributorId: 1, actor: { id: clerk, role: "staff" }, invoiceId: credited, category: "other",
    description: "full return", quantity: null, amount: 1000, reason: "checked", supportingRef: "", idempotencyKey: null, submit: true });
  assert.equal((await db.decideAdjustment({ distributorId: 1, actor: { id: boss, role: "admin" }, id: (note.body.adjustment as { id: number }).id,
    decision: "approve", note: "" })).status, 200);
  const disputed = await bill(shops[1], "MC-DISPUTED"); await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [disputed]);
  const settled = await bill(shops[2], "MC-SETTLED"); await pay(settled, 1000); await pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [settled]);
  const held = await bill(shops[2], "MC-HELD"); await pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [held]);
  const move = await db.createShop("MC Other", "01710000904", 900000);
  await bill(move, "MC-ELSEWHERE"); await pool.query("UPDATE shops SET distributor_id=$1 WHERE id=$2", [other, move]);

  const compare = async (label: string) => {
    for (const tenant of [1, other]) {
      const referee = (await pool.query(REFEREE, [tenant])).rows[0];
      const { shops: s, due } = await db.sidebarCounts(tenant);
      assert.deepEqual({ shops: s, due }, referee, `${label}, workspace ${tenant}`);
    }
  };
  await compare("before any historical case");
  assert.deepEqual({ ...(await db.sidebarCounts(1)), disputes: 0 }, { shops: 2, due: 4, disputes: 0 });
  assert.equal((await db.sidebarCounts(other)).due, 1, "the other workspace counts only its own bill");

  // A bill stored as settled but opened again for historical review is owed.
  const payment = (await pool.query("INSERT INTO payments(invoice_id,amount,source,matched,reference) VALUES($1,1,'CASH',false,'MC-H') RETURNING id", [held])).rows[0].id;
  await pool.query("INSERT INTO historical_cases(payment_id,invoice_id,reason,snapshot) VALUES($1,$2,'test',$3)", [payment, held, JSON.stringify({ amount: 1000, matched: true })]);
  assert.equal((await pool.query("SELECT status FROM invoice_financial_state WHERE id=$1", [held])).rows[0].status, "HISTORICAL_REVIEW");
  await compare("with a held bill");
  assert.equal((await db.sidebarCounts(1)).due, 5);
  assert.ok(open);
});
