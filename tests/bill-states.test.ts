// lib/bill-states.ts reads a workspace's bills in one pass. The ledger view
// is the referee: every column of every bill must be the same.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("bill_states");
after(() => teardownTestSchema(schema, db));
const { billStates } = await import("../lib/bill-states.ts");
const { moneyByShop } = await import("../lib/money.ts");
const pool = db.getPool();
const q = async (sql: string, a: unknown[] = []) => (await pool.query(sql, a)).rows;
const VIEW = "SELECT f.* FROM invoice_financial_state f JOIN shops s ON s.id=f.shop_id JOIN invoices i ON i.id=f.id WHERE s.distributor_id=$1 AND i.distributor_id=$1";

test("one pass equals the ledger view, column by column, for every kind of bill", async () => {
  const other = Number((await q("INSERT INTO distributors(name) VALUES('Other house') RETURNING id"))[0].id);
  const person = async (name: string, role: string) => Number((await q("INSERT INTO users(username,password_hash,role,distributor_id) VALUES($1,'x',$2,1) RETURNING id", [name, role]))[0].id);
  const [clerk, boss] = [await person("bs-clerk", "staff"), await person("bs-boss", "admin")];
  const shops: number[] = []; for (let k = 0; k < 4; k++) shops.push(await db.createShop(`BS ${k}`, `0171000095${k}`, 900000, k === 3 ? other : 1));
  let n = 0;
  const bill = async (shop: number, status?: string, amount = 1000) => { const id = await db.createInvoice(shop, `BS-${++n}`, amount, `2027-01-${String((n % 27) + 1).padStart(2, "0")}`); if (status) await q("UPDATE invoices SET status=$2 WHERE id=$1", [id, status]); return id; };
  const pay = async (id: number, amount: number, more: { matched?: boolean; source?: string; env?: string } = {}) => Number((await q("INSERT INTO payments(invoice_id,amount,source,matched,environment) VALUES($1,$2,$3,$4,$5) RETURNING id", [id, amount, more.source ?? "CASH", more.matched ?? true, more.env ?? "operational"]))[0].id);
  const note = async (id: number, amount: number, approve: boolean) => { const a = await db.createAdjustment({ distributorId: 1, actor: { id: clerk, role: "staff" }, invoiceId: id, category: "other", description: "goods back", quantity: null, amount, reason: "checked", supportingRef: "", idempotencyKey: null, submit: true });
    if (approve) assert.equal((await db.decideAdjustment({ distributorId: 1, actor: { id: boss, role: "admin" }, id: (a.body.adjustment as { id: number }).id, decision: "approve", note: "" })).status, 200); };
  for (const shop of shops.slice(0, 3)) {
    await bill(shop);
    const part = await bill(shop); await pay(part, 300); await pay(part, 200);
    const both = await bill(shop); await pay(both, 400); await pay(both, 100, { matched: false }); await pay(both, 50, { matched: false, source: "BKASH" });
    const over = await bill(shop); await pay(over, 1500);
    const settled = await bill(shop); await pay(settled, 1000); await q("UPDATE invoices SET status='SETTLED' WHERE id=$1", [settled]);
    await bill(shop, "SETTLED"); const d = await bill(shop, "DISPUTED"); await pay(d, 10); await bill(shop, "RETAILER_HOLD"); await bill(shop, "ALLOCATION_REVIEW");
    const back = await bill(shop), p = await pay(back, 700, { matched: false }); await q("INSERT INTO allocation_reversals(payment_id,actor,reason,original_amount) VALUES($1,$2,'wrong amount',700)", [p, boss]); await pay(back, 600, { matched: false });
    const sand = await bill(shop); await pay(sand, 250, { env: "sandbox" }); await pay(sand, 250, { env: "demo" });
  }
  const credited = await bill(shops[0]!); await note(credited, 250, true); await note(credited, 100, false);
  for (const status of [undefined, "SETTLED"]) {
    const h = await bill(shops[1]!, status), p = await pay(h, 1, { matched: false });
    await q("INSERT INTO historical_cases(payment_id,invoice_id,reason,snapshot) VALUES($1,$2,'test',$3)", [p, h, JSON.stringify({ amount: 900, matched: true })]);
  }
  const elsewhere = await bill(shops[3]!); await pay(elsewhere, 100);
  await q("UPDATE shops SET distributor_id=$1 WHERE id=$2", [other, shops[2]]); // a shop that moved: its old bills belong to neither list

  for (const tenant of [1, other, 999999]) {
    const view = await q(`SELECT * FROM (${VIEW}) x ORDER BY id`, [tenant]), fast = await q(`SELECT * FROM ${billStates()} x ORDER BY id`, [tenant]);
    assert.deepEqual(fast, view, `workspace ${tenant}`); if (view.length) assert.deepEqual(Object.keys(fast[0]), Object.keys(view[0]), "same columns, same order");
  }
  const one = await q(`SELECT * FROM ${billStates("$2")} x ORDER BY id`, [1, [shops[1]]]);
  assert.deepEqual(one, await q(`SELECT * FROM (${VIEW}) x WHERE shop_id=$2 ORDER BY id`, [1, shops[1]]));
  assert.ok(one.some((r) => r.status === "HISTORICAL_REVIEW") && one.some((r) => r.status === "SETTLED"));
  // The totals built on it, for some shops and for all.
  const all = await moneyByShop(1, "2027-01-10"), some = await moneyByShop(1, "2027-01-10", [shops[0]!]);
  assert.deepEqual(some.get(shops[0]!), all.get(shops[0]!)); assert.equal(some.size, 1);
  const owed = (await q(`SELECT sum(CASE WHEN status='SETTLED' THEN 0 ELSE greatest(accounting_remainder,0) END)::int AS n FROM (${VIEW}) x`, [1]))[0].n;
  assert.equal([...all.values()].reduce((t, p) => t + p.owed, 0), owed);
});
