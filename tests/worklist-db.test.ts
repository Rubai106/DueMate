// "Who to contact" reads unpaid bills only. It must show exactly what reading
// the whole ledger showed, and the daily figures must add up to the totals.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("worklist_db");
const pool = db.getPool();
const { unsettledInvoices, promiseCounts, lockedPromises } = await import("../lib/worklist-db.ts");
const { receivedByDay, agreedDates } = await import("../lib/insights.ts");
const { verifiedReceived } = await import("../lib/money.ts");
const { todayActions } = await import("../lib/today.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
after(() => teardownTestSchema(schema, db));

const day = (n: number) => dhakaTodayISO(new Date(Date.now() + n * 864e5));
let k = 0;
const workspace = async () => Number((await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", ["List " + ++k])).rows[0].id);
const shop = (dist: number) => db.createShop("List shop " + ++k, "0171" + String(4000000 + ++k), 1000000, dist);
const bill = (s: number, amount: number, due: string) => db.createInvoice(s, "WL-" + ++k, amount, due);
const promise = (i: number, d: string, status: string) => pool.query("INSERT INTO promises(invoice_id,amount,promised_date,status) VALUES($1,100,$2,$3)", [i, d, status]);

const mine = await workspace(), other = await workspace();
const a = await shop(mine), b = await shop(mine), c = await shop(other);
const open1 = await bill(a, 5000, day(-4)), paid = await bill(a, 700, day(-9)), open2 = await bill(b, 900, day(3)), theirs = await bill(c, 4000, day(-2));
await db.recordPayment(paid, 700, "CASH", "list cash", true, day(-2), null);
await pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [paid]);
await promise(paid, day(-3), "KEPT"); await promise(open1, day(-1), "BROKEN"); await promise(open1, day(2), "LOCKED"); await promise(open2, day(-1), "LOCKED"); await promise(theirs, day(1), "LOCKED");

test("the unpaid bills are the same rows and figures as the whole ledger gives", async () => {
  const pick = (r: { id: number; accounting_remainder?: number; status: string; human_help?: boolean }) => [r.id, Number(r.accounting_remainder), r.status, r.human_help];
  const whole = (await db.listInvoices(mine)).filter((i) => i.status !== "SETTLED" && Number(i.accounting_remainder) > 0);
  const got = await unsettledInvoices(mine);
  assert.deepEqual(got.map((i) => i.id).sort(), [open1, open2].sort());
  assert.deepEqual(got.map(pick).sort(), whole.map(pick).sort());
});

test("kept promises on settled bills still count, and another distributor's never do", async () => {
  assert.deepEqual(await promiseCounts(mine), new Map([[a, { kept: 1, total: 3 }], [b, { kept: 0, total: 1 }]]));
  assert.deepEqual((await lockedPromises(mine, day(0))).map((p) => p.invoice_id), [open1], "a passed date no longer holds the bill back");
  assert.deepEqual((await unsettledInvoices(-1)), []);
});

test("the days add up to the verified total", async () => {
  const days = await receivedByDay(mine, day(-13), day(0)), total = await verifiedReceived(mine, day(-13), day(0));
  assert.equal(days.length, 14);
  assert.equal(days[0].day, day(-13)); assert.equal(days[13].day, day(0));
  assert.deepEqual(days.filter((d) => d.amount), [{ day: day(-2), amount: 700, count: 1 }]);
  assert.deepEqual({ amount: 700, count: 1 }, total);
  assert.equal((await receivedByDay(other, day(-13), day(0))).reduce((n, d) => n + d.amount, 0), 0);
});

test("agreed dates: every coming one, and missed ones as Today counts them", async () => {
  const got = await agreedDates(mine, day(0), day(7));
  assert.deepEqual(got.list.map((x) => [x.day, x.amount, x.shopId]), [[day(2), 100, a]]);
  assert.equal(got.missed.count, (await todayActions(mine, day(0))).find((x) => x.key === "commitments-missed")?.count);
  assert.deepEqual(got.missed, { count: 1, amount: 100 });
});
