// The daily figures behind the charts (lib/insights.ts), and one retry rule for reported cash.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("insights");
const pool = db.getPool();
const { receivedByDay, visitsToday, firstSavedDay } = await import("../lib/insights.ts");
const { verifiedReceived } = await import("../lib/money.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { addDaysISO } = await import("../lib/date-input.ts");
after(() => teardownTestSchema(schema, db));

const today = dhakaTodayISO(), from = addDaysISO(today, -13);
let k = 0;
const workspace = async () => Number((await pool.query("INSERT INTO distributors(name,status) VALUES($1,'approved') RETURNING id", ["Insights " + ++k])).rows[0].id);
const bill = async (dist: number, amount = 5000) => { const shop = await db.createShop("Shop " + ++k, "0191" + String(3000000 + ++k), 1000000, dist); return { shop, id: await db.createInvoice(shop, "INS-" + ++k, amount, today) }; };
const cash = (id: number, amount: number, key = "ins:" + ++k) => db.recordCashPaymentAtomic(id, amount, "CASH", "slip", key);

test("only confirmed money is received, the days add up to the month's figure, and another workspace is left out", async () => {
  const mine = await workspace(), other = await workspace(), a = await bill(mine), b = await bill(other);
  await cash(a.id, 1000);
  const paid = await cash(a.id, 2000), theirs = await cash(b.id, 3000);
  assert.ok(paid.ok && theirs.ok);
  await db.confirmCashPaymentAtomic(paid.paymentId, mine); await db.confirmCashPaymentAtomic(theirs.paymentId, other);
  const days = await receivedByDay(mine, from, today);
  assert.equal(days.length, 14);
  assert.deepEqual(days.at(-1), { day: today, amount: 2000, count: 1 }, "reported cash is not received");
  assert.equal(days.reduce((n, d) => n + d.amount, 0), (await verifiedReceived(mine, from, today)).amount);
});

test("a retry that overlaps the first request gets the saved report back, also for the whole balance", async () => {
  const b = await bill(await workspace()), both = await Promise.all([cash(b.id, 5000, "ins:same"), cash(b.id, 5000, "ins:same")]);
  assert.ok(both.every((r) => r.ok), JSON.stringify(both));
  assert.equal(new Set(both.map((r) => r.ok && r.paymentId)).size, 1);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM payments WHERE invoice_id=$1", [b.id])).rows[0].n, 1);
});

test("an SR's visits today are all counted, however many", async () => {
  const w = await workspace(), sr = await db.createUser("ins-sr", "x", "sr", w), b = await bill(w);
  await pool.query("INSERT INTO field_visits(distributor_id,shop_id,recorded_by,outcome) SELECT $1,$2,$3,'discussed' FROM generate_series(1,38)", [w, b.shop, sr]);
  await pool.query("INSERT INTO field_visits(distributor_id,shop_id,recorded_by,outcome,created_at) VALUES($1,$2,$3,'discussed',now()-interval '2 days')", [w, b.shop, sr]);
  assert.deepEqual(await visitsToday(w, sr, today), { count: 38, shopIds: [b.shop] });
  assert.equal(await firstSavedDay(w), null, "nothing saved yet is not a date");
});
