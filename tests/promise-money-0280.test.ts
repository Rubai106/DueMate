// v0.28.0 — promises, verified money, and holds that must have a way out.
// One coverage calculation (lib/promise-coverage.ts) decides every "kept".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register("./auth-hooks.mjs", import.meta.url);
const { withCsrf } = await import("./test-helpers.ts");
const { setupTestSchema, teardownTestSchema } = await import("./pg-test-setup.mjs");
process.env.DUEMATE_PG_POOL_MAX = "6";
const { schema, db } = await setupTestSchema("promise_money");
const { promiseCoverage } = await import("../lib/promise-coverage.ts");
const { hashPassword } = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { retailerAgreement } = await import("../lib/retailer-agreements.ts");
const { periodSources } = await import("../lib/intelligence-db.ts");
const { decideHistory } = await import("../lib/historical-review.ts");
const mod = (p: string) => import(`../app/api/${p}/route.ts`);
const login = await mod("auth/login"), allocate = await mod("payments/cash/allocate"), reverse = await mod("payments/reverse"),
  cash = await mod("payments/cash"), unref = await mod("payments/cash/unreferenced"), confirm = await mod("payments/cash/confirm"),
  escResolve = await mod("escalations/resolve"), adj = await mod("adjustments"), adjId = await mod("adjustments/[id]"),
  close = await mod("promises/close"), disputeResolve = await mod("disputes/resolve"), deliver = await mod("deliveries/confirm");
after(async () => { await teardownTestSchema(schema, db); });

const pool = db.getPool();
let k = 0;
async function session(name: string, role: string) {
  const id = await db.createUser(name, hashPassword("pm-pass-0280"), role as "admin");
  await db.setUserPassword(id, hashPassword("pm-pass-0280"), new Date().toISOString());
  const res = await login.POST(new Request("http://localhost/x", withCsrf({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: name, password: "pm-pass-0280" }) })));
  assert.equal(res.status, 200);
  return { id, cookie: res.headers.getSetCookie()[0].split(";")[0] };
}
const boss = await session("pmboss", "admin"), staff = await session("pmstaff", "staff");
async function call(m: any, data: any, params?: any, who = boss) {
  const res = await m.POST(new Request("http://localhost/x", withCsrf({ method: "POST", headers: { "Content-Type": "application/json", cookie: who.cookie }, body: JSON.stringify(data) })), params ? { params: Promise.resolve(params) } : undefined);
  return { status: res.status as number, body: await res.json().catch(() => ({})) as any };
}
const ok = (r: { status: number; body: any }, want = 200) => { assert.equal(r.status, want, JSON.stringify(r.body)); return r.body; };
const day = (d: number) => dhakaTodayISO(new Date(Date.now() + d * 864e5));
const newShop = (cap = 1000000) => db.createShop("PM Shop " + ++k, "0171" + String(2000000 + k), cap);
const newInv = (shop: number, amount: number, due = day(30)) => db.createInvoice(shop, "PM-" + ++k, amount, due);
const one = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0];
const st = (id: number) => one("SELECT * FROM invoice_financial_state WHERE id=$1", [id]);
const declare = async (inv: number, amount: number) => ok(await call(cash, { invoiceId: inv, amount, idempotencyKey: "pm-" + ++k })).paymentId as number;
const pay = async (inv: number, amount: number) => { const id = await declare(inv, amount); ok(await call(confirm, { paymentId: id })); return id; };
const promise = async (inv: number, amount: number, date = day(5)) => {
  const r = await db.lockPromiseAtomic(inv, amount, day(1)); assert.ok(r.ok, JSON.stringify(r));
  await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [r.promiseId, date]);
  if (date < day(0)) await db.expireOverduePromises();
  return r.promiseId as number;
};
const ps = (id: number) => one("SELECT p.status,p.expired_at,p.promised_date::text AS date,(SELECT count(*)::int FROM receipts r WHERE r.promise_id=p.id) AS receipts,(SELECT code FROM receipts r WHERE r.promise_id=p.id) AS code FROM promises p WHERE id=$1", [id]);
const undo = async (paymentId: number, amount: number, extra: object = {}) => {
  ok(await call(reverse, { paymentId, reason: "check the slip" }));
  return call(reverse, { action: "review", paymentId, amount, reason: "slip was checked", ...extra });
};

// --- the calculation itself ----------------------------------------------
const P = (id: number, amount: number, status: string, createdAt: number, more: object = {}) =>
  ({ id, amount, status, createdAt, promisedDate: "2026-12-" + String(10 + id), expired: status === "BROKEN", keptAt: null, ...more });
const M = (id: number, amount: number, receivedAt: number, verifiedAt = receivedAt) => ({ id, amount, receivedAt, verifiedAt });
const table: [string, any[], any[], number[]][] = [
  ["no money", [P(1, 100, "LOCKED", 1)], [], [0]],
  ["exact money after the promise", [P(1, 100, "LOCKED", 1)], [M(1, 100, 2)], [100]],
  ["money handed over at the same instant counts", [P(1, 100, "LOCKED", 2)], [M(1, 100, 2)], [100]],
  ["money from before the promise, verified after, does not count", [P(1, 100, "LOCKED", 5)], [M(1, 100, 2, 9)], [0]],
  ["ordinary sequence: 1 kept, then 2 paid", [P(1, 100, "KEPT", 1, { keptAt: 2 }), P(2, 100, "LOCKED", 3)], [M(1, 100, 2), M(2, 100, 4)], [100, 100]],
  ["a kept promise uses up its money", [P(1, 100, "BROKEN", 1), P(2, 100, "KEPT", 2, { keptAt: 3 })], [M(1, 100, 3), M(2, 1, 4)], [0, 100]],
  ["part-payment before the second promise belongs to the first", [P(1, 500, "KEPT", 1, { keptAt: 5 }), P(2, 300, "LOCKED", 3)], [M(1, 300, 2), M(2, 200, 5), M(3, 300, 6)], [500, 300]],
  ["the current promise comes before an expired one", [P(1, 300, "BROKEN", 1), P(2, 100, "LOCKED", 2)], [M(1, 100, 3)], [0, 100]],
  ["a part-paid current promise keeps its part", [P(1, 50, "BROKEN", 1), P(2, 100, "LOCKED", 2)], [M(1, 50, 3)], [0, 50]],
  ["an uncovered expired promise does not block a later expired one", [P(1, 300, "BROKEN", 1), P(2, 100, "BROKEN", 2)], [M(1, 100, 3)], [0, 100]],
  ["a promise broken by a person never takes money", [P(1, 100, "BROKEN", 1, { expired: false })], [M(1, 100, 2)], [0]],
  ["a kept promise never takes money verified after it closed", [P(1, 100, "KEPT", 1, { keptAt: 2 }), P(2, 100, "LOCKED", 3)], [M(1, 100, 4)], [0, 100]],
  ["the older rule's kept promises still use what kept them", [P(1, 100, "KEPT", 3, { keptAt: 4, legacyKept: true }), P(2, 100, "BROKEN", 1)], [M(1, 100, 2, 4)], [100, 0]],
];
for (const [name, promises, payments, want] of table)
  test("coverage: " + name, () => assert.deepEqual(promises.map((p) => promiseCoverage(promises, payments).get(p.id)), want));

// --- FIN-1 ---------------------------------------------------------------
async function splitReceipt(amount: number) {
  const shop = await newShop(), a = await newInv(shop, 5000), b = await newInv(shop, 5000);
  const pid = ok(await call(unref, { shopId: shop, amount })).paymentId as number;
  ok(await call(confirm, { paymentId: pid }));
  const place = async (invoiceId: number, amt: number) => call(allocate, { paymentId: pid, amount, reason: "owner allocation", requestKey: "pm-req-" + ++k,
    lines: [{ invoiceId, version: (await st(invoiceId)).balance_version, amount: amt }] });
  ok(await place(a, amount));
  const child = (await one("SELECT allocation_payment_id AS c FROM cash_assignments WHERE payment_id=$1", [pid])).c as number;
  return { shop, a, b, pid, child, place };
}
const allocated = async (shop: number) => Number((await one("SELECT coalesce(sum(ap.amount),0) AS t FROM allocated_payments ap JOIN invoices i ON i.id=ap.invoice_id WHERE i.shop_id=$1", [shop])).t);

test("FIN-1: money re-applied in review is used up on its receipt and cannot be allocated again", async () => {
  const s = await splitReceipt(5000);
  ok(await undo(s.child, 5000));
  assert.equal((await st(s.a)).status, "SETTLED");
  assert.equal((await s.place(s.b, 5000)).status, 409);
  assert.equal(await allocated(s.shop), 5000);
  // The re-applied line is itself a line of the receipt: reversing and
  // reviewing it again stays tied to the same receipt.
  const posting = (await one("SELECT new_payment AS p FROM allocation_reviews WHERE original_payment=$1", [s.child])).p;
  ok(await undo(posting, 3000));
  assert.equal((await s.place(s.b, 5000)).status, 409);
  ok(await s.place(s.b, 2000));
  assert.equal(await allocated(s.shop), 5000);
});
test("FIN-1: the other order — remainder already placed elsewhere — is refused at the review", async () => {
  const s = await splitReceipt(5000);
  ok(await call(reverse, { paymentId: s.child, reason: "wrong bill" }));
  ok(await s.place(s.b, 5000));
  const r = await call(reverse, { action: "review", paymentId: s.child, amount: 5000, reason: "slip was right" });
  assert.equal(r.status, 409); assert.match(r.body.error, new RegExp(`#${s.pid}`));
  assert.equal(await allocated(s.shop), 5000);
  // A long review reason is accepted (the receipt line stores 300 characters).
  ok(await call(reverse, { action: "review", paymentId: s.child, amount: 0, reason: "x".repeat(500) }));
});
test("FIN-1: a review reason over 300 characters still re-applies", async () => {
  const s = await splitReceipt(5000);
  ok(await call(reverse, { paymentId: s.child, reason: "check" }));
  ok(await call(reverse, { action: "review", paymentId: s.child, amount: 1000, reason: "y".repeat(500) }));
  assert.equal(await allocated(s.shop), 1000);
});
test("FIN-1: a line re-applied before this release (not linked) still counts against its receipt", async () => {
  const s = await splitReceipt(5000);
  ok(await call(reverse, { paymentId: s.child, reason: "check" }));
  const old = (await one("INSERT INTO payments(invoice_id,amount,matched,source) VALUES($1,5000,true,'REVIEW_ALLOCATION') RETURNING id", [s.a])).id;
  await pool.query("INSERT INTO allocation_reviews(original_payment,owner_id,reason,applied,new_payment) VALUES($1,$2,'old review',5000,$3)", [s.child, boss.id, old]);
  assert.equal((await s.place(s.b, 5000)).status, 409);
});

// --- FIN-2 / F2 ----------------------------------------------------------
const hold = async (inv: number, shop: number, action = "human") => {
  const v = (await st(inv)).balance_version;
  assert.equal((await retailerAgreement(shop, inv, action, 0, "", v, "")).status, 200);
  return (await one("SELECT id FROM escalations WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [inv])).id as number;
};
for (const action of ["human", "decline"]) test(`FIN-2: closing the case after '${action}' really reopens the bill`, async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), id = await hold(inv, shop, action);
  assert.equal((await st(inv)).status, "RETAILER_HOLD");
  const r = ok(await call(escResolve, { escalationId: id }, undefined, staff));
  assert.match(r.message, /no longer paused/); assert.equal(r.invoiceStatus, "OPEN");
  assert.equal((await st(inv)).status, "OPEN");
  await pay(inv, 400);
  assert.ok(await one("SELECT 1 FROM invoice_events WHERE invoice_id=$1 AND kind='human help closed'", [inv]));
});
test("FIN-2: another open case keeps the bill paused and the answer says so", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), id = await hold(inv, shop);
  const other = (await one("INSERT INTO escalations(invoice_id,summary) VALUES($1,'second') RETURNING id", [inv])).id;
  const r = ok(await call(escResolve, { escalationId: id }));
  assert.equal((await st(inv)).status, "RETAILER_HOLD"); assert.match(r.message, /still paused/);
  ok(await call(escResolve, { escalationId: other }));
  assert.equal((await st(inv)).status, "OPEN");
});
test("FIN-2: re-resolving a DONE case releases a bill stranded earlier, and leaves other holds alone", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), id = await hold(inv, shop);
  const { strandedHolds } = await import("../lib/escalations.ts");
  const dist = Number((await one("SELECT s.distributor_id AS d FROM shops s JOIN invoices i ON i.shop_id=s.id WHERE i.id=$1", [inv])).d);
  assert.ok(!(await strandedHolds(dist)).some((h) => h.invoiceId === inv), "an open case is not a stranded hold");
  await pool.query("UPDATE escalations SET status='DONE' WHERE id=$1", [id]);
  assert.equal((await strandedHolds(dist)).find((h) => h.invoiceId === inv)?.escalationId, id);
  assert.ok(!(await strandedHolds(999999)).length, "another workspace sees none of it");
  const r = ok(await call(escResolve, { escalationId: id }));
  assert.ok(!(await strandedHolds(dist)).some((h) => h.invoiceId === inv), "released, so no longer listed");
  assert.equal(r.alreadyResolved, true); assert.equal((await st(inv)).status, "OPEN"); assert.match(r.message, /no longer paused/);
  await db.openDispute(inv, "wrong amount", "WRONG_AMOUNT");
  ok(await call(escResolve, { escalationId: id }));
  assert.equal((await st(inv)).status, "DISPUTED");
});
test("FIN-2: an unreviewed reversal outranks reopening; another workspace gets 404", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), paid = await pay(inv, 400), id = await hold(inv, shop);
  ok(await call(reverse, { paymentId: paid, reason: "check the slip" }));
  const { resolveEscalation } = await import("../lib/escalations.ts");
  assert.equal(await resolveEscalation(999999, id), null);
  ok(await call(escResolve, { escalationId: id }));
  assert.equal((await st(inv)).status, "ALLOCATION_REVIEW");
});

// --- FIN-3 / F3 ----------------------------------------------------------
test("FIN-3: a dispute decided after the promised date reopens the bill; the promise goes to review", async () => {
  const inv = await newInv(await newShop(), 1000), p = await promise(inv, 1000);
  await db.openDispute(inv, "wrong amount", "WRONG_AMOUNT");
  await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [p, day(-1)]);
  const r = ok(await call(disputeResolve, { invoiceId: inv, outcome: "not_upheld", note: "Checked the invoice copy" }));
  assert.equal(r.status, "OPEN"); assert.equal((await ps(p)).status, "REVIEW");
  await pay(inv, 300);
  await promise(inv, 700);
});
test("FIN-3: a bill already stranded without a delivery is released by staff; a real delivery hold is not", async () => {
  const inv = await newInv(await newShop(), 1000), p = await promise(inv, 500);
  await db.openDispute(inv, "wrong amount", "WRONG_AMOUNT");
  ok(await call(disputeResolve, { invoiceId: inv, outcome: "not_upheld", note: "Checked the invoice copy" }));
  await pool.query("UPDATE promises SET status='REVIEW' WHERE id=$1", [p]);
  await pool.query("UPDATE invoices SET status='DELIVERY_REVIEW' WHERE id=$1", [inv]);
  const decisions = (await one("SELECT count(*)::int AS n FROM dispute_decisions d JOIN disputes x ON x.id=d.dispute_id WHERE x.invoice_id=$1", [inv])).n;
  const { strandedHolds } = await import("../lib/escalations.ts");
  const dist = Number((await one("SELECT s.distributor_id AS d FROM shops s JOIN invoices i ON i.shop_id=s.id WHERE i.id=$1", [inv])).d);
  assert.equal((await strandedHolds(dist)).find((h) => h.invoiceId === inv)?.escalationId, null);
  assert.equal(ok(await call(disputeResolve, { invoiceId: inv }, undefined, staff)).status, "OPEN");
  assert.equal((await one("SELECT count(*)::int AS n FROM dispute_decisions d JOIN disputes x ON x.id=d.dispute_id WHERE x.invoice_id=$1", [inv])).n, decisions);
  await pay(inv, 100);

  const inv2 = await newInv(await newShop(), 1000), p2 = await promise(inv2, 500);
  ok(await call(deliver, { promiseId: p2, deliveryDate: day(0), products: "Biscuits", price: 500, evidence: "half arrived", partial: true, idempotencyKey: "pm-del-" + ++k }), 201);
  assert.equal((await st(inv2)).status, "DELIVERY_REVIEW");
  assert.ok(!(await strandedHolds(dist)).some((h) => h.invoiceId === inv2), "a real delivery hold is not offered for release");
  assert.equal((await call(disputeResolve, { invoiceId: inv2 }, undefined, staff)).status, 409);
  assert.equal((await st(inv2)).status, "DELIVERY_REVIEW");
});

// --- FIN-4 / FIN-5 / F6 / F7 ---------------------------------------------
test("FIN-4/F6: one payment keeps one promise", async () => {
  const inv = await newInv(await newShop(), 5000), p1 = await promise(inv, 1000, day(-3)), p2 = await promise(inv, 1000);
  await pay(inv, 1000);
  assert.deepEqual([(await ps(p1)).status, (await ps(p2)).status], ["BROKEN", "KEPT"]);
  await pay(inv, 1);
  assert.equal((await ps(p1)).status, "BROKEN"); assert.equal((await ps(p1)).receipts, 0);
  await pay(inv, 999);
  assert.equal((await ps(p1)).status, "KEPT", "money for the missed promise did arrive later");
});
test("FIN-5: an older missed promise does not block the new one", async () => {
  const inv = await newInv(await newShop(), 5000), p1 = await promise(inv, 3000, day(-3)), p2 = await promise(inv, 1000);
  await pay(inv, 1000);
  assert.deepEqual([(await ps(p1)).status, (await ps(p2)).status, (await ps(p2)).receipts], ["BROKEN", "KEPT", 1]);
});
test("ordinary sequence: promise paid and kept, then the next one paid and kept", async () => {
  const inv = await newInv(await newShop(), 3000);
  for (let i = 0; i < 3; i++) { const p = await promise(inv, 1000); await pay(inv, 1000); assert.equal((await ps(p)).status, "KEPT"); assert.equal((await ps(p)).receipts, 1); }
  assert.equal((await st(inv)).status, "SETTLED");
});
test("full payment settles the bill and keeps an expired promise, paid late", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 2000, day(-2));
  await pay(inv, 2000);
  const row = await ps(p);
  assert.equal(row.status, "KEPT"); assert.ok(row.expired_at); assert.equal((await st(inv)).status, "SETTLED");
  assert.match((await db.verifyReceipt(row.code))!.provenance, /settled by verified payment/);
});
test("F7: cash handed over before the promise does not keep it when verified later", async () => {
  const inv = await newInv(await newShop(), 2000), before = await declare(inv, 500), p = await promise(inv, 500);
  ok(await call(confirm, { paymentId: before }));
  assert.equal((await ps(p)).status, "LOCKED");
  await pay(inv, 500);
  assert.equal((await ps(p)).status, "KEPT");
});
test("F7: a split line counts from when the receipt was taken, not from the allocation", async () => {
  const shop = await newShop(), inv = await newInv(shop, 2000);
  const pid = ok(await call(unref, { shopId: shop, amount: 500 })).paymentId; ok(await call(confirm, { paymentId: pid }));
  const p = await promise(inv, 500);
  ok(await call(allocate, { paymentId: pid, amount: 500, reason: "older cash", requestKey: "pm-req-" + ++k, lines: [{ invoiceId: inv, version: (await st(inv)).balance_version, amount: 500 }] }));
  assert.equal((await ps(p)).status, "LOCKED");
});

// --- F8 ------------------------------------------------------------------
test("F8: nobody, owner included, marks an uncovered promise kept; the refusal says what is missing", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000);
  await pay(inv, 400); await declare(inv, 100);
  for (const who of [staff, boss]) {
    const r = await call(close, { promiseId: p, outcome: "KEPT" }, undefined, who);
    assert.equal(r.status, 409); assert.match(r.body.error, /৳600/); assert.match(r.body.error, /৳100/);
    assert.deepEqual([r.body.promised, r.body.covered, r.body.missing], [1000, 400, 600]);
  }
  assert.deepEqual([(await ps(p)).status, (await ps(p)).receipts], ["LOCKED", 0]);
  await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [p, day(0)]); // broken only from its date
  ok(await call(close, { promiseId: p, outcome: "BROKEN" }, undefined, staff));
});
test("F8: a covered promise that is still open can be closed as kept, once", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000);
  assert.equal((await db.coveredByPromise(inv)).get(p) ?? 0, 0);
  const id = await declare(inv, 1000);
  assert.equal((await db.coveredByPromise(inv)).get(p) ?? 0, 0, "declared money covers nothing");
  await pool.query("UPDATE payments SET matched=true WHERE id=$1", [id]);
  assert.equal((await db.coveredByPromise(inv)).get(p), 1000);
  const r = ok(await call(close, { promiseId: p, outcome: "KEPT" }, undefined, staff));
  assert.ok(r.receiptCode); assert.equal((await call(close, { promiseId: p, outcome: "KEPT" })).status, 409);
});

// --- F9 ------------------------------------------------------------------
const deliverLate = (promiseId: number, daysLate: number, delivered = 0, more: object = {}) => call(deliver, { promiseId, deliveryDate: day(delivered), expectedDeliveryDate: day(delivered - daysLate),
  products: "Biscuits", price: 500, evidence: "challan", idempotencyKey: "pm-del-" + ++k, ...more });
test("F9: a late delivery recorded after the sweep moves the date and restores the promise, keeping the expiry on record", async () => {
  const inv = await newInv(await newShop(), 1000), p = await promise(inv, 500, day(-1));
  assert.equal((await ps(p)).status, "BROKEN");
  const r = ok(await deliverLate(p, 4), 201);
  assert.equal(r.shift.effectiveDate, day(3)); assert.equal(r.shift.promiseStatus, "LOCKED");
  const row = await ps(p); assert.deepEqual([row.status, row.expired_at, row.date], ["LOCKED", null, day(3)]);
  const ev = await one("SELECT details FROM invoice_events WHERE invoice_id=$1 AND kind='promise restored after late delivery'", [inv]);
  assert.equal(ev.details.promiseId, p); assert.ok(ev.details.expiredAt);
});
test("F9: still past after the shift — delivery and date recorded, promise stays broken", async () => {
  const inv = await newInv(await newShop(), 1000), p = await promise(inv, 500, day(-10));
  const r = ok(await deliverLate(p, 2), 201);
  assert.equal(r.shift.promiseStatus, "BROKEN");
  const row = await ps(p); assert.equal(row.status, "BROKEN"); assert.ok(row.expired_at); assert.equal(row.date, day(-8));
  assert.equal((await st(inv)).status, "OPEN");
});
test("F9: refused when a newer promise is active, or when a person marked it broken", async () => {
  const inv = await newInv(await newShop(), 1000), p = await promise(inv, 500, day(-1)); await promise(inv, 400);
  const r = await deliverLate(p, 4); assert.equal(r.status, 409); assert.match(r.body.error, /newer/);
  const inv2 = await newInv(await newShop(), 1000), p2 = await promise(inv2, 500, day(0));
  ok(await call(close, { promiseId: p2, outcome: "BROKEN" }));
  assert.equal((await deliverLate(p2, 4)).status, 409);
  // A promise left in review by a dispute, with a new one locked since.
  const inv3 = await newInv(await newShop(), 1000), p3 = await promise(inv3, 500);
  await pool.query("UPDATE promises SET status='REVIEW' WHERE id=$1", [p3]); await promise(inv3, 400);
  assert.equal((await deliverLate(p3, 4)).status, 409);
});
test("F9: the weekly limit is checked again before the promise comes back", async () => {
  const shop = await newShop(1000), inv = await newInv(shop, 1000), p = await promise(inv, 800, day(-1));
  const other = await promise(await newInv(shop, 1000), 800, day(3)); assert.ok(other);
  ok(await deliverLate(p, 4), 201);
  assert.equal((await ps(p)).status, "REVIEW");
});

// --- FIN-8 / FIN-11 ------------------------------------------------------
const loose = (shop: number) => pool.query("SELECT id,amount,paid_at::text,created_at FROM payments WHERE shop_id=$1 AND invoice_id IS NULL AND matched AND source='CASH'", [shop]).then((r) => r.rows);
test("FIN-8: 'received' keeps the unused part as confirmed unallocated cash that can go to the right bill", async () => {
  const shop = await newShop(), wrong = await newInv(shop, 5000), right = await newInv(shop, 5000), id = await pay(wrong, 5000);
  await pool.query("UPDATE payments SET paid_at=$2 WHERE id=$1", [id, day(-40)]);
  ok(await undo(id, 1000, { remainder: "received" }));
  const [row, extra] = await loose(shop); assert.equal(extra, undefined);
  assert.deepEqual([row.amount, row.paid_at], [4000, day(-40)]);
  // A retry is the same decision, not a second receipt; a changed choice is refused.
  ok(await call(reverse, { action: "review", paymentId: id, amount: 1000, reason: "slip was checked", remainder: "received" }));
  assert.equal((await call(reverse, { action: "review", paymentId: id, amount: 1000, reason: "slip was checked", remainder: "not_received" })).status, 409);
  assert.equal((await loose(shop)).length, 1);
  ok(await call(allocate, { paymentId: row.id, amount: 4000, reason: "right bill", requestKey: "pm-req-" + ++k, lines: [{ invoiceId: right, version: (await st(right)).balance_version, amount: 4000 }] }));
  assert.equal(await allocated(shop), 5000);
});
test("FIN-8: 'not_received' and an omitted choice create nothing", async () => {
  for (const extra of [{}, { remainder: "not_received" }]) {
    const shop = await newShop(), id = await pay(await newInv(shop, 1000), 1000);
    ok(await undo(id, 0, extra)); assert.equal((await loose(shop)).length, 0);
  }
  const shop = await newShop(), id = await pay(await newInv(shop, 1000), 1000);
  assert.equal((await undo(id, 0, { remainder: "maybe" })).status, 400);
});
test("FIN-8: a split line's unused part is already back on its receipt, never doubled; bKash is not turned into cash", async () => {
  const s = await splitReceipt(5000);
  ok(await undo(s.child, 1000, { remainder: "received" }));
  assert.equal((await loose(s.shop)).length, 1, "only the original receipt");
  const shop = await newShop(), inv = await newInv(shop, 1000);
  const bk = await db.recordPayment(inv, 500, "BKASH", "PMTRX" + ++k, true);
  assert.equal((await undo(bk, 0, { remainder: "received" })).status, 409);
});
test("FIN-11: a re-applied payment keeps its original date, and close-out still counts it on the review day", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), id = await pay(inv, 400);
  await pool.query("UPDATE payments SET paid_at=$2 WHERE id=$1", [id, day(-40)]);
  const dist = (await one("SELECT distributor_id AS d FROM shops WHERE id=$1", [shop])).d;
  const before = await periodSources(dist, day(-1), day(0));
  ok(await undo(id, 400));
  assert.equal((await one("SELECT paid_at::text AS d FROM payments WHERE invoice_id=$1 AND source='REVIEW_ALLOCATION'", [inv])).d, day(-40));
  const now = await periodSources(dist, day(-1), day(0));
  assert.equal(now.reversals - before.reversals, 400); assert.equal(now.verifiedAllocations - before.verifiedAllocations, 400);
});
test("FIN-11/OPS-3: a substantiated old payment keeps its date; the column default is the Dhaka date", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000);
  const old = (await one("INSERT INTO payments(invoice_id,amount,matched,source,environment,reference,paid_at) VALUES($1,300,true,'BKASH','legacy-review','OLD',$2) RETURNING id", [inv, day(-60)])).id;
  await pool.query("SELECT import_historical_cases()");
  const kase = await one("SELECT id,tenant_id FROM historical_cases WHERE payment_id=$1", [old]);
  assert.equal((await decideHistory(kase.tenant_id, boss.id, kase.id, "substantiated", "bank statement", "PMHIST" + ++k)).status, 200);
  assert.equal((await one("SELECT paid_at::text AS d FROM payments WHERE invoice_id=$1 AND source='HISTORICAL_ALLOCATION'", [inv])).d, day(-60));
  const def = (await one("SELECT column_default AS d FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='payments' AND column_name='paid_at'", [])).d;
  assert.match(def, /Asia\/Dhaka/);
});

// --- FIN-9 ---------------------------------------------------------------
test("FIN-9: a bill settled by credit note keeps no promise and issues no receipt", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 2000, day(-3));
  const note = ok(await call(adj, { invoiceId: inv, category: "return", description: "all goods returned", reason: "returned all", amount: 2000, submit: true }), 201);
  ok(await call(adjId, { action: "approve", note: "ok" }, { id: String(note.adjustment.id) }));
  assert.equal((await st(inv)).status, "SETTLED");
  assert.deepEqual([(await ps(p)).status, (await ps(p)).receipts], ["BROKEN", 0]);
});
test("FIN-9: a kept promise is not said to be settled by payment when a credit note closed the bill", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000); await pay(inv, 1000);
  const note = ok(await call(adj, { invoiceId: inv, category: "return", description: "rest returned", reason: "returned rest", amount: 1000, submit: true }), 201);
  ok(await call(adjId, { action: "approve", note: "ok" }, { id: String(note.adjustment.id) }));
  const v = (await db.verifyReceipt((await ps(p)).code))!;
  assert.equal(v.provenance, "commitment kept"); assert.equal(v.amended, false);
});

// --- FIN-12 / F11 --------------------------------------------------------
test("FIN-12: after the payment is reversed and not re-applied the promise is no longer kept and the receipt says so", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000), id = await pay(inv, 1000), code = (await ps(p)).code;
  assert.equal((await db.verifyReceipt(code))!.amended, false);
  ok(await call(reverse, { paymentId: id, reason: "cash was false" }));
  const under = (await db.verifyReceipt(code))!;
  assert.equal(under.amended, true); assert.match(under.provenance, /under review/); assert.equal((await ps(p)).status, "KEPT", "decided at the review, not before");
  ok(await call(reverse, { action: "review", paymentId: id, amount: 0, reason: "cash was false" }));
  const row = await ps(p); assert.equal(row.status, "REVIEW"); assert.equal(row.code, code, "original receipt kept");
  const v = (await db.verifyReceipt(code))!; assert.equal(v.valid, true); assert.equal(v.amended, true); assert.match(v.provenance, /reversed/);
  assert.ok(await one("SELECT 1 FROM invoice_events WHERE invoice_id=$1 AND kind='promise no longer covered'", [inv]));
});
test("FIN-12: re-applying the whole amount leaves the promise kept", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000), id = await pay(inv, 1000);
  ok(await undo(id, 1000));
  assert.equal((await ps(p)).status, "KEPT"); assert.equal((await db.verifyReceipt((await ps(p)).code))!.amended, false);
});
test("FIN-12: past its date it becomes broken, and later real money keeps it again without being used twice", async () => {
  const inv = await newInv(await newShop(), 3000), p = await promise(inv, 1000), id = await pay(inv, 1000);
  await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [p, day(-1)]);
  ok(await undo(id, 0));
  assert.equal((await ps(p)).status, "BROKEN"); assert.ok((await ps(p)).expired_at);
  await pay(inv, 1000); assert.equal((await ps(p)).status, "KEPT"); assert.equal((await ps(p)).receipts, 1);
  const p2 = await promise(inv, 1000); await pay(inv, 1); assert.equal((await ps(p2)).status, "LOCKED");
});
test("FIN-12: only the promise that lost its money changes; an old promise closed by hand is labelled, not downgraded", async () => {
  const inv = await newInv(await newShop(), 5000), p1 = await promise(inv, 1000), first = await pay(inv, 1000), p2 = await promise(inv, 1000); await pay(inv, 1000);
  ok(await undo(first, 0));
  assert.deepEqual([(await ps(p1)).status, (await ps(p2)).status], ["REVIEW", "KEPT"]);
  const inv2 = await newInv(await newShop(), 5000), other = await pay(inv2, 700), hand = await promise(inv2, 1000);
  await pool.query("UPDATE promises SET status='KEPT' WHERE id=$1", [hand]);
  await pool.query("INSERT INTO receipts(promise_id,code,hash) VALUES($1,'DM-PMHAND0280','x')", [hand]);
  ok(await undo(other, 0));
  assert.equal((await ps(hand)).status, "KEPT");
  const v = (await db.verifyReceipt("DM-PMHAND0280"))!; assert.equal(v.amended, false); assert.match(v.provenance, /no verified payment/);
});

test("ledger-review lists damage from earlier versions, read-only", async () => {
  const { execFileSync } = await import("node:child_process");
  const s = await splitReceipt(5000);
  ok(await call(reverse, { paymentId: s.child, reason: "check" }));
  const old = (await one("INSERT INTO payments(invoice_id,amount,matched,source) VALUES($1,5000,true,'REVIEW_ALLOCATION') RETURNING id", [s.a])).id;
  await pool.query("INSERT INTO allocation_reviews(original_payment,owner_id,reason,applied,new_payment) VALUES($1,$2,'old review',5000,$3)", [s.child, boss.id, old]);
  await pool.query("INSERT INTO cash_assignments(payment_id,invoice_id,shop_id,actor_id,amount,prior_version,remaining,reason,allocation_payment_id) SELECT $1,$2,$3,$4,5000,1,0,'old second use',p.id FROM (SELECT $5::int AS id) p",
    [s.pid, s.b, s.shop, boss.id, (await one("INSERT INTO payments(invoice_id,amount,matched,source) VALUES($1,5000,true,'CASH') RETURNING id", [s.b])).id]);
  const held = await newInv(s.shop, 100); await pool.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1", [held]);
  const url = new URL(process.env.DATABASE_URL!); url.search = "options=" + encodeURIComponent(`-c search_path=${schema}`);
  const out = JSON.parse(execFileSync(process.execPath, ["scripts/ledger-review.mjs"], { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" }));
  assert.ok(out.cashReceiptsOverAllocated.items.some((r: any) => r.payment_id === s.pid && r.allocated === 10000));
  assert.ok(out.strandedHolds.items.some((r: any) => r.invoice_id === held));
  assert.ok(out.keptPromisesWithoutMoney.count > 0, "the promise closed by hand above");
});

// --- FIN-13 --------------------------------------------------------------
test("FIN-13: marked broken while the cash is being confirmed — no kept receipt", async () => {
  const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000), id = await declare(inv, 1000);
  const c = await pool.connect();
  await c.query("BEGIN"); await c.query("UPDATE promises SET status='BROKEN' WHERE id=$1 AND status='LOCKED'", [p]);
  const confirming = call(confirm, { paymentId: id });
  // Commit only once the confirmation is really waiting on this row.
  const pid = (await c.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  for (let i = 0; i < 200 && !(await one("SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))", [pid])); i++)
    await new Promise((r) => setTimeout(r, 50));
  await c.query("COMMIT"); c.release();
  ok(await confirming);
  assert.deepEqual([(await ps(p)).status, (await ps(p)).receipts], ["BROKEN", 0]);
});

// --- pre-merge review of v0.28.0 -------------------------------------------
test("MP-1: closing a human-help case leaves a part-paid promise standing, and it is kept when the rest is paid", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), p = await promise(inv, 1000);
  await pay(inv, 400);
  ok(await call(escResolve, { escalationId: await hold(inv, shop) }));
  assert.deepEqual([(await st(inv)).status, (await ps(p)).status], ["OPEN", "LOCKED"]);
  await pay(inv, 600);
  assert.deepEqual([(await st(inv)).status, (await ps(p)).status, (await ps(p)).receipts], ["SETTLED", "KEPT", 1]);
});
const credit = async (inv: number, amount: number) => {
  const note = ok(await call(adj, { invoiceId: inv, category: "return", description: "damaged goods", reason: "damaged goods", amount, submit: true }), 201);
  ok(await call(adjId, { action: "approve", note: "ok" }, { id: String(note.adjustment.id) }));
};
test("MP-2: a bill paid in full keeps its promise although part was a credit note or cash already on its way", async () => {
  const a = await newInv(await newShop(), 1000), late = await promise(a, 1000, day(-2));
  await credit(a, 200); assert.equal((await ps(late)).status, "BROKEN", "a credit note alone keeps nothing");
  await pay(a, 799); assert.equal((await ps(late)).status, "BROKEN");
  await pay(a, 1); assert.deepEqual([(await st(a)).status, (await ps(late)).status, (await ps(late)).receipts], ["SETTLED", "KEPT", 1]);
  assert.ok((await ps(late)).expired_at, "still on record as late");
  assert.equal((await db.verifyReceipt((await ps(late)).code))!.provenance, "commitment kept", "part was credit, so not 'settled by verified payment'");
  const b = await newInv(await newShop(), 1000), early = await declare(b, 400), p = await promise(b, 1000);
  ok(await call(confirm, { paymentId: early })); assert.equal((await ps(p)).status, "LOCKED");
  const rest = await pay(b, 600); assert.deepEqual([(await st(b)).status, (await ps(p)).status], ["SETTLED", "KEPT"]);
  ok(await undo(rest, 0));
  assert.equal((await ps(p)).status, "REVIEW", "the lower need ends with the money that paid the bill");
});
test("MP-2: one taka still keeps one promise on a fully paid bill", async () => {
  const inv = await newInv(await newShop(), 1000), p1 = await promise(inv, 1000, day(-3));
  await pay(inv, 600); const p2 = await promise(inv, 400); await pay(inv, 400);
  assert.deepEqual([(await st(inv)).status, (await ps(p1)).status, (await ps(p2)).status], ["SETTLED", "BROKEN", "KEPT"]);
});
test("MP-3: when two confirmations overlap, kept_at is never before the money, and a reversal still counts", async () => {
  for (let i = 0; i < 12; i++) {
    const inv = await newInv(await newShop(), 2000), p = await promise(inv, 1000), a = await declare(inv, 500), b = await declare(inv, 500);
    const both = await Promise.all([call(confirm, { paymentId: a }), call(confirm, { paymentId: b })]);
    both.forEach((r) => ok(r));
    const t = await one("SELECT p.status, p.kept_at >= (SELECT max(matched_at) FROM payments WHERE invoice_id=$2) AS after FROM promises p WHERE p.id=$1", [p, inv]);
    assert.deepEqual([t.status, t.after], ["KEPT", true]);
    assert.equal((await db.coveredByPromise(inv)).get(p), 1000);
    if (i < 2) { ok(await undo(i ? a : b, 0)); assert.equal((await ps(p)).status, "REVIEW"); }
  }
});
test("MP-4: a promise that lost its money is kept again when real money comes, on time or late", async () => {
  for (const late of [false, true]) {
    const inv = await newInv(await newShop(), 3000), p = await promise(inv, 1000), code = async () => (await ps(p)).code;
    ok(await undo(await pay(inv, 1000), 0));
    assert.equal((await ps(p)).status, "REVIEW"); const first = await code();
    if (late) await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [p, day(-1)]);
    await pay(inv, 999); assert.equal((await ps(p)).status, "REVIEW");
    await pay(inv, 1);
    const row = await ps(p); assert.deepEqual([row.status, row.receipts, row.code, Boolean(row.expired_at)], ["KEPT", 1, first, late]);
    const v = (await db.verifyReceipt(first))!;
    assert.deepEqual([v.amended, v.eventDate], [true, day(0)]); assert.match(v.provenance, /kept by a later payment/);
  }
});
test("MP-4: a promise in review for a delivery is not kept by money alone", async () => {
  const inv = await newInv(await newShop(), 1000), p = await promise(inv, 500);
  await pool.query("UPDATE promises SET status='REVIEW' WHERE id=$1", [p]); await pay(inv, 500);
  assert.deepEqual([(await ps(p)).status, (await ps(p)).receipts], ["REVIEW", 0]);
});
test("MP-5: cash put on another bill after a reversal is not counted twice in the first period", async () => {
  const shop = await newShop(), a = await newInv(shop, 1000), b = await newInv(shop, 1000), tenant = (await one("SELECT distributor_id AS d FROM shops WHERE id=$1", [shop])).d;
  const first = () => periodSources(tenant, day(-31), day(-29)), before = (await first()).verifiedAllocations, now0 = (await periodSources(tenant, day(-1), day(0))).verifiedAllocations;
  const id = await pay(a, 500); await pool.query("UPDATE payments SET paid_at=$2 WHERE id=$1", [id, day(-30)]);
  const kept = ok(await undo(id, 0, { remainder: "received" })).unallocatedPaymentId;
  ok(await call(allocate, { paymentId: kept, amount: 500, reason: "right bill", requestKey: "pm-req-" + ++k, lines: [{ invoiceId: b, version: (await st(b)).balance_version, amount: 500 }] }));
  assert.equal((await st(b)).accounting_remainder == 500, true);
  assert.equal((await first()).verifiedAllocations - before, 500);
  assert.equal((await periodSources(tenant, day(-1), day(0))).verifiedAllocations - now0, 500);
});
test("CI-1: ledger-review --strict fails on a finding; without it the listing always exits 0", async () => {
  const { spawnSync } = await import("node:child_process");
  const url = new URL(process.env.DATABASE_URL!); url.search = "options=" + encodeURIComponent(`-c search_path=${schema}`);
  const held = await newInv(await newShop(), 100); await pool.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1", [held]);
  const run = (...a: string[]) => spawnSync(process.execPath, ["scripts/ledger-review.mjs", ...a], { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" });
  assert.equal(run().status, 0); const strict = run("--strict"); assert.equal(strict.status, 1); assert.match(strict.stderr, /strandedHolds/);
});

// --- second review of the pre-merge fixes ----------------------------------
test("RV2-1: an entry reversed before the promise was kept does not hide the money behind it", async () => {
  for (const wrong of [0, 600]) {
    const inv = await newInv(await newShop(), 1000); if (wrong) ok(await undo(await pay(inv, wrong), 0));
    const early = await declare(inv, 400), p = await promise(inv, 1000); ok(await call(confirm, { paymentId: early }));
    const rest = await pay(inv, 600), { code } = await ps(p);
    assert.equal((await db.verifyReceipt(code))!.provenance, "commitment kept — bill settled by verified payment");
    ok(await undo(rest, 0));
    assert.equal((await ps(p)).status, "REVIEW"); assert.equal((await db.verifyReceipt(code))!.amended, true);
  }
});
test("RV2-1: money restated by the owner before the promise was kept is behind it; reversing that un-keeps it", async () => {
  const inv = await newInv(await newShop(), 3000), p = await promise(inv, 1000);
  ok(await undo(await pay(inv, 900), 500)); await pay(inv, 500);
  assert.equal((await ps(p)).status, "KEPT"); assert.equal((await db.verifyReceipt((await ps(p)).code))!.amended, false);
  const restated = (await one("SELECT new_payment AS id FROM allocation_reviews v JOIN payments m ON m.id=v.new_payment WHERE m.invoice_id=$1", [inv])).id;
  ok(await undo(restated, 0)); assert.equal((await ps(p)).status, "REVIEW");
});
test("RV2-2: a credit note does not cost an on-time retailer the kept promise", async () => {
  for (const [promised, first, note, after] of [[1000, 0, 200, "REVIEW"], [800, 400, 10, "LOCKED"], [1000, 800, 200, "KEPT"]] as const) {
    const inv = await newInv(await newShop(), 1000), p = await promise(inv, promised);
    if (first) await pay(inv, first); await credit(inv, note);
    assert.equal((await ps(p)).status, after);
    if (after !== "KEPT") { await pay(inv, 999 - first - note); await pay(inv, 1); }
    const row = await ps(p); assert.deepEqual([(await st(inv)).status, row.status, row.receipts, row.expired_at], ["SETTLED", "KEPT", 1, null]);
  }
});
test("RV2-2: credits alone keep nothing, and a set-aside promise never takes a newer promise's money", async () => {
  const a = await newInv(await newShop(), 1000), p = await promise(a, 1000); await credit(a, 1000);
  assert.deepEqual([(await st(a)).status, (await ps(p)).status, (await ps(p)).receipts], ["SETTLED", "REVIEW", 0]);
  const b = await newInv(await newShop(), 1000), old = await promise(b, 1000); await credit(b, 200);
  const newer = await promise(b, 800); await pay(b, 800);
  assert.deepEqual([(await ps(old)).status, (await ps(old)).receipts, (await ps(newer)).status], ["REVIEW", 0, "KEPT"]);
});
test("RV2-3: closing a human-help case with earlier cash on the bill does not cost the kept promise", async () => {
  const shop = await newShop(), inv = await newInv(shop, 1000), early = await declare(inv, 400), p = await promise(inv, 1000);
  ok(await call(confirm, { paymentId: early })); ok(await call(escResolve, { escalationId: await hold(inv, shop) }));
  await pay(inv, 600);
  assert.deepEqual([(await st(inv)).status, (await ps(p)).status, (await ps(p)).receipts], ["SETTLED", "KEPT", 1]);
});
test("OPS-A: the ledger listing uses the app's rule: a credited bill paid in full is not 'kept without money'", async () => {
  const { spawnSync } = await import("node:child_process");
  const url = new URL(process.env.DATABASE_URL!); url.search = "options=" + encodeURIComponent(`-c search_path=${schema}`);
  const good = await newInv(await newShop(), 1000); await promise(good, 1000, day(-2)); await credit(good, 200); await pay(good, 800);
  const bad = await newInv(await newShop(), 1000), p = await promise(bad, 500); await pool.query("UPDATE promises SET status='KEPT',kept_at=now() WHERE id=$1", [p]);
  const run = spawnSync(process.execPath, ["scripts/ledger-review.mjs"], { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" });
  const ids = JSON.parse(run.stdout).keptPromisesWithoutMoney.items.map((i: { invoice_id: number }) => i.invoice_id);
  assert.deepEqual([ids.includes(good), ids.includes(bad)], [false, true]);
});

// --- last check ------------------------------------------------------------
test("RV3-1: an older set-aside or expired promise never takes the money of the one that replaced it", async () => {
  const late = async (id: number) => { await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [id, day(-1)]); await db.expireOverduePromises(); };
  const set = async () => { const inv = await newInv(await newShop(), 1000), old = await promise(inv, 1000); await credit(inv, 200); return { inv, old, newer: await promise(inv, 800) }; };
  const a = await set(); await late(a.newer); await pay(a.inv, 800);
  assert.deepEqual([(await ps(a.old)).status, (await ps(a.old)).receipts, (await ps(a.newer)).status], ["REVIEW", 0, "KEPT"]);
  const b = await set(); ok(await undo(await pay(b.inv, 800), 0)); await pay(b.inv, 800);
  assert.deepEqual([(await ps(b.old)).status, (await ps(b.newer)).status], ["REVIEW", "KEPT"]);
  const c = await newInv(await newShop(), 1000), expired = await promise(c, 300, day(-2)), active = await promise(c, 900);
  await credit(c, 400); await pay(c, 600);
  assert.deepEqual([(await ps(expired)).status, (await ps(active)).status, (await ps(active)).receipts], ["BROKEN", "KEPT", 1]);
});
test("RV3-2: a kept promise with no kept time on record still loses its status with its money", async () => {
  const inv = await newInv(await newShop(), 3000), id = await pay(inv, 1000), p = await promise(inv, 1000);
  await pool.query("UPDATE promises SET status='KEPT',created_at=created_at-interval '1 day' WHERE id=$1", [p]);
  ok(await undo(id, 0)); assert.equal((await ps(p)).status, "REVIEW");
});
test("RV3-3: the ledger listing works on a database from before migration 0041", async () => {
  const { spawnSync } = await import("node:child_process");
  const url = new URL(process.env.DATABASE_URL!); url.search = "options=" + encodeURIComponent(`-c search_path=${schema}`);
  await pool.query("ALTER TABLE promises RENAME COLUMN kept_at TO kept_at_hidden");
  try {
    const run = spawnSync(process.execPath, ["scripts/ledger-review.mjs"], { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr); assert.ok(JSON.parse(run.stdout).keptPromisesWithoutMoney.count > 0);
  } finally { await pool.query("ALTER TABLE promises RENAME COLUMN kept_at_hidden TO kept_at"); }
});
