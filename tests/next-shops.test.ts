// Today's "Do this first" (lib/next-shops.ts) must never suggest a shop that
// "Who to contact" would tell the user to leave alone.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Open all day: outside contact hours that reason is reported before the weekly limit.
process.env.CALL_HOURS_START = process.env.CALL_HOURS_END = "00:00";
const { schema, db } = await setupTestSchema("next_shops");
const pool = db.getPool();
const { nextShops } = await import("../lib/next-shops.ts");
const { recordContactEvent } = await import("../lib/intelligence-db.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
after(() => teardownTestSchema(schema, db));

const day = (n: number) => dhakaTodayISO(new Date(Date.now() + n * 864e5));
const boss = await db.createUser("nextshops", "x", "admin");
let k = 0;
const workspace = async () => Number((await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", ["Next " + ++k])).rows[0].id);
const shop = (dist: number, phone = "0171" + String(3000000 + ++k)) => db.createShop("Next shop " + ++k, phone, 1000000, dist);
const bill = (s: number, amount: number, due: string) => db.createInvoice(s, "NXT-" + ++k, amount, due);
const ids = async (dist: number) => (await nextShops(dist, day(0))).list.map((x) => x.invoiceId);

test("the longest overdue bill comes first, one per shop, and only bills whose day has come", async () => {
  const dist = await workspace(), a = await shop(dist), b = await shop(dist), c = await shop(dist, ""), d = await shop(dist);
  const a1 = await bill(a, 5000, day(-3)), b1 = await bill(b, 9000, day(-12)), c1 = await bill(c, 700, day(0));
  await bill(b, 4000, day(-8));
  await bill(d, 90000, day(1));
  const { list } = await nextShops(dist, day(0));
  assert.deepEqual(list.map((x) => x.invoiceId), [b1, a1, c1]);
  assert.deepEqual(list.map((x) => x.days), [12, 3, 0]);
  assert.deepEqual(list.map((x) => x.phone), [true, true, false], "no number means a visit");
  assert.equal((await nextShops(dist, day(0), 2)).list.length, 2);
});

test("another distributor's shops never appear, and no workspace means nothing", async () => {
  const mine = await workspace(), other = await workspace();
  await bill(await shop(other), 5000, day(-5));
  assert.deepEqual(await ids(mine), []);
  assert.deepEqual(await nextShops(0, day(0)), { list: [], closed: null });
});

const reasons: [string, (dist: number, s: number, i: number) => Promise<unknown>][] = [
  ["a dispute is open", (_d, _s, i) => pool.query("INSERT INTO disputes(invoice_id,reason,status) VALUES($1,'damaged','OPEN')", [i])],
  ["a person is dealing with it", (_d, _s, i) => pool.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,'asked for a person')", [i])],
  ["cash waits for the owner", (_d, _s, i) => db.recordPayment(i, 500, "CASH", "slip", false, undefined, null)],
  ["a credit note waits for approval", (d, s, i) => pool.query(
    "INSERT INTO invoice_adjustments(distributor_id,invoice_id,shop_id,reference,category,description,amount,reason,status,created_by) VALUES($1,$2,$3,$4,'return','two cartons',300,'sent back','submitted',$5)", [d, i, s, "CN-" + i, boss])],
  ["the shop confirmed a date still to come", (_d, _s, i) => pool.query("INSERT INTO promises(invoice_id,amount,promised_date,status) VALUES($1,100,$2,'LOCKED')", [i, day(2)])],
  ["a proposed date waits for the shop's answer", (d, s, i) => pool.query(
    "INSERT INTO commitment_proposals(distributor_id,shop_id,invoice_id,amount,promised_date,proposed_by,channel,recorded_by,balance_version) VALUES($1,$2,$3,100,$4,'retailer','phone',$5,1)", [d, s, i, day(2), boss])],
  ["a bKash payment is in progress", (_d, _s, i) => pool.query("INSERT INTO payment_attempts(invoice_id,amount,status,idempotency_key) VALUES($1,100,'executed',$2)", [i, randomUUID()])],
  ["the shop asked to be called on a later day", (d, _s, i) => pool.query(
    "INSERT INTO follow_up_reviews(invoice_id,distributor_id,actor_id,request_key,balance_version,result,review_on) VALUES($1,$2,$3,$4,1,'callback',$5)", [i, d, boss, randomUUID(), day(3)])],
  ["the shop asked not to be contacted", (_d, s) => pool.query(
    "INSERT INTO shop_permissions(shop_id,calls_allowed,channel,withdrawn_at) VALUES($1,false,'retailer-link',now()) ON CONFLICT (shop_id) DO UPDATE SET calls_allowed=false, channel='retailer-link', withdrawn_at=now()", [s])],
  ["the weekly contact limit is reached", async (d, s, i) => {
    for (let n = 0; n < 10; n++) await recordContactEvent(d, s, i, "sr_visit", "test", "allowed");
  }],
];
for (const [why, stop] of reasons) test(`not suggested while ${why}`, async () => {
  const dist = await workspace(), s = await shop(dist), i = await bill(s, 5000, day(-4));
  assert.deepEqual(await ids(dist), [i], "suggested before");
  await stop(dist, s, i);
  assert.deepEqual(await ids(dist), [], "left alone after");
});

test("Who to contact still uses the same rules and order", () => {
  const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const queue = read("app/dashboard/queue/page.tsx") + read("lib/worklist-db.ts"), next = read("lib/next-shops.ts");
  for (const rule of ["status='awaiting_retailer'", "created_at >= now() - interval '14 days'", "now() - interval '2 hours'", "status='created'", "/frequency|cooldown/", "orderWorklist(", "pending_declarations", "pending_adjustments", "optedOut", "LOCKED"]) {
    const loose = (t: string) => t.replace(/\b[a-z]\.(?=[a-z_]+)(?!test)/g, "");
    assert.ok(loose(queue).includes(rule), "queue: " + rule);
    assert.ok(loose(next).includes(rule), "today: " + rule);
  }
});
