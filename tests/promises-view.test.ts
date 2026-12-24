// The Promises page reads rules, deliveries and money in batches. Each batch
// must give exactly what the single lookups gave, for this workspace only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { dayWords } from "../lib/day-words.ts";
register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("promises_view", { disposable: true });
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { promiseFacts, coverageOfBills } = await import("../lib/promises-view.ts");
const { billsOwe } = await import("../lib/credit-view.ts");

test("batched rules, deliveries, coverage and balances match the single lookups", async () => {
  const other = (await pool.query("INSERT INTO distributors(name) VALUES('Other') RETURNING id")).rows[0].id as number;
  const rows: { id: number; shop_id: number; invoice: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const shop = await db.createShop(`View Shop ${i}`, `0171300010${i}`, 90000, i === 5 ? other : 1);
    if (i % 2) await pool.query("UPDATE shops SET delivery_rule=$2 WHERE id=$1", [shop, JSON.stringify({ shiftPerLateDay: 2, maxShiftDays: 5 })]);
    const invoice = await db.createInvoice(shop, `VIEW-${i}`, 10000, "2027-02-01");
    const id = await db.createPromise(invoice, 4000, "2027-01-20");
    if (i === 1 || i === 2) await db.recordPayment(invoice, 1500 * i, "CASH", `view-${i}`, true);
    rows.push({ id, shop_id: shop, invoice });
  }
  for (const note of ["first", "second"])
    await pool.query("INSERT INTO deliveries(promise_id,delivery_date,products,price,evidence) VALUES($1,'2026-12-20','soap',0,$2)", [rows[0].id, note]);
  await pool.query("INSERT INTO deliveries(promise_id,delivery_date,products,price,evidence) VALUES($1,'2026-12-20','soap',0,'theirs')", [rows[5].id]);

  const facts = await promiseFacts(1, rows), mine = rows.slice(0, 5);
  const covered = await coverageOfBills(mine.map((r) => r.invoice)), owes = await billsOwe(1, rows.map((r) => r.invoice));
  const bills = new Map((await db.listInvoices(1)).map((i) => [i.id, i]));
  for (const r of mine) {
    assert.deepEqual(facts.ruleOf(r.shop_id), await db.getShopRule(r.shop_id));
    assert.equal(facts.deliveries.get(r.id)?.evidence, (await db.getDeliveryForPromise(r.id))?.evidence);
    assert.equal(covered.get(r.id), (await db.coveredByPromise(r.invoice)).get(r.id));
    const paid = await db.paidTotalForInvoice(r.invoice);
    assert.equal(Number(bills.get(r.invoice)?.allocated_total), Number(paid));
    assert.equal(owes.get(r.invoice), 10000 - Number(paid));
  }
  assert.equal(facts.deliveries.get(rows[0].id)?.evidence, "second", "the newest delivery");
  assert.equal(facts.deliveries.has(rows[5].id), false, "another workspace's delivery is not read");
  assert.equal(owes.has(rows[5].invoice), false, "nor its balance");
  assert.deepEqual((await promiseFacts(1, [])).deliveries.size, 0);
});

test("dates in words", () => {
  const today = "2026-12-30";
  assert.deepEqual(["2026-12-30", "2026-12-31", "2027-01-03", "2026-12-29", "2026-12-26"].map((d) => dayWords(d, today)),
    ["today", "tomorrow", "in 4 days", "1 day late", "4 days late"]);
  assert.equal(dayWords("2026-12-26", today, false), "4 days ago");
});
