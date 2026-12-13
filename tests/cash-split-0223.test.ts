// Split cash allocation (v0.22.3): one confirmed receipt across
// several same-shop invoices, partial allocation with remainder,
// status labels, idempotency, reversal, role gates. Same
// handler-direct pattern as tests/offline-cash.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { paymentState } from "../lib/payment-state.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("cash_split");
const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const allocate = await import("../app/api/payments/cash/allocate/route.ts");
const endpoint = "http://localhost/api/payments/cash/allocate";

after(async () => { await teardownTestSchema(schema, db); });

const bossId = await db.createUser("splitboss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
for (const [name, role] of [["splitstaff", "staff"], ["splitacct", "accountant"]] as const) {
  const id = await db.createUser(name, auth.hashPassword("passpass1"), role);
  await db.setUserPassword(id, auth.hashPassword("passpass1"), new Date().toISOString());
}
const shop = await db.createShop("Split Shop", "01710000101", 100000);
const otherShop = await db.createShop("Split Other", "01710000102", 100000);
const pool = db.getPool();

function cookieOf(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0];
}
async function loginAs(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(new Request("http://localhost/api/auth/login", withCsrf({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  })));
  assert.equal(res.status, 200);
  return cookieOf(res);
}
const ownerCookie = await loginAs("splitboss", "bosspass1");
async function applySplit(data: Record<string, unknown>, cookie = ownerCookie) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookie) headers.set("cookie", cookie);
  const res = await allocate.POST(new Request(endpoint, withCsrf({
    method: "POST", headers, body: JSON.stringify(data),
  })));
  return { res, body: (await res.json()) as Record<string, any> };
}
let seq = 0;
async function receipt(amount: number, shopId = shop): Promise<number> {
  seq++;
  const claim = await db.recordUnreferencedCashAtomic(shopId, amount, "split ledger", `split-key-${seq}`);
  assert.ok(claim.ok);
  assert.ok((await db.confirmCashPaymentAtomic(claim.paymentId)).ok);
  return claim.paymentId;
}
async function invoice(tag: string, amount: number, shopId = shop) {
  const id = await db.createInvoice(shopId, `SPLIT-${tag}`, amount, "2027-02-01");
  return { invoiceId: id, version: 1 };
}
async function stateOf(invoiceId: number) {
  return (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1", [invoiceId])).rows[0];
}
async function snapshot() {
  const rows = (await pool.query(
    `SELECT (SELECT count(*) FROM payments)::int AS payments,
            (SELECT count(*) FROM cash_assignments)::int AS assignments,
            (SELECT coalesce(sum(amount),0) FROM allocated_payments)::int AS allocated,
            (SELECT coalesce(sum(collectible),0) FROM invoice_financial_state)::int AS collectible`)).rows[0];
  return rows;
}

test("status labels: linked cash is Matched in every state", () => {
  const cash = { source: "CASH", matched: 1, invoice_id: null as number | null, allocated_amount: 0 };
  assert.equal(paymentState({ ...cash, matched: 0 }, false), "Recorded");
  assert.equal(paymentState(cash, false), "Confirmed", "confirmed, not yet linked");
  assert.equal(paymentState({ ...cash, invoice_id: 7 }, false), "Matched", "partial cash linked to an invoice");
  assert.equal(paymentState({ ...cash, invoice_id: 7 }, true), "Settled", "linked and invoice closed");
  assert.equal(paymentState({ ...cash, allocated_amount: 4000 }, false), "Matched", "partially split receipt");
  assert.equal(paymentState({ source: "BKASH", matched: 1, invoice_id: 7 }, false), "Matched");
  assert.equal(paymentState({ source: "BKASH", matched: 0, invoice_id: 7 }, false), "Recorded");
});

test("split ৳10,000 across three invoices, one settles, receipts verify", async () => {
  const paymentId = await receipt(10000);
  const a = await invoice("A1", 4000), b = await invoice("B1", 5000), c = await invoice("C1", 6000);
  const { res, body } = await applySplit({
    paymentId, amount: 10000, reason: "ledger split 1", requestKey: "split-req-1",
    lines: [{ ...a, amount: 4000 }, { ...b, amount: 3500 }, { ...c, amount: 2500 }],
  });
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.allocated, 10000);
  assert.equal(body.remainder, 0);
  assert.equal(body.codes.length, 3);
  for (const code of body.codes) assert.ok((await db.verifyReceipt(code))?.valid, code);
  assert.equal((await stateOf(a.invoiceId)).status, "SETTLED");
  assert.equal(Number((await stateOf(b.invoiceId)).collectible), 1500);
  assert.equal(Number((await stateOf(c.invoiceId)).collectible), 3500);
  const parent = (await db.listPayments(1)).find(p => p.id === paymentId);
  assert.equal(Number(parent?.allocated_amount), 10000);
  assert.equal(paymentState(parent!, false), "Matched");
  // Idempotent retry: same key + lines returns originals, no double count.
  const retry = await applySplit({
    paymentId, amount: 10000, reason: "ledger split 1", requestKey: "split-req-1",
    lines: [{ ...a, amount: 4000 }, { ...b, amount: 3500 }, { ...c, amount: 2500 }],
  });
  assert.equal(retry.res.status, 200);
  assert.equal(retry.body.duplicate, true);
  assert.deepEqual(retry.body.codes, body.codes);
  assert.equal(Number((await stateOf(b.invoiceId)).allocated_total), 3500);
  // Same key, different lines: conflict.
  const clash = await applySplit({
    paymentId, amount: 10000, reason: "ledger split 1", requestKey: "split-req-1",
    lines: [{ ...b, amount: 1000 }],
  });
  assert.equal(clash.res.status, 409);
});

test("partial allocation leaves a remainder that can be allocated later", async () => {
  const paymentId = await receipt(8000);
  const a = await invoice("A2", 9000), b = await invoice("B2", 9000);
  const first = await applySplit({
    paymentId, amount: 8000, reason: "part one", requestKey: "split-req-2",
    lines: [{ ...a, amount: 3000 }],
  });
  assert.equal(first.res.status, 200);
  assert.equal(first.body.remainder, 5000);
  const parent = (await db.listPayments(1)).find(p => p.id === paymentId);
  assert.equal(Number(parent?.allocated_amount), 3000);
  assert.equal(paymentState(parent!, false), "Matched", "partially allocated reads Matched, remainder shown separately");
  const second = await applySplit({
    paymentId, amount: 8000, reason: "part two", requestKey: "split-req-3",
    lines: [{ ...b, amount: 5000 }],
  });
  assert.equal(second.res.status, 200);
  assert.equal(second.body.remainder, 0);
  assert.equal(Number((await stateOf(a.invoiceId)).allocated_total), 3000);
  assert.equal(Number((await stateOf(b.invoiceId)).allocated_total), 5000);
});

test("over-sum, over-balance, cross-shop and cross-workspace rejections write nothing", async () => {
  const paymentId = await receipt(5000);
  const a = await invoice("A3", 4000), b = await invoice("B3", 4000);
  const foreign = await invoice("X3", 4000, otherShop);
  const tenant = (await pool.query("INSERT INTO distributors(name) VALUES('Split other ws') RETURNING id")).rows[0].id;
  const foreignShop = await db.createShop("Foreign Split", "01710000103", 5000, tenant);
  const foreignInv = await invoice("F3", 4000, foreignShop);
  const before = await snapshot();
  const overSum = await applySplit({
    paymentId, amount: 5000, reason: "too much", requestKey: "split-req-4",
    lines: [{ ...a, amount: 3000 }, { ...b, amount: 3000 }],
  });
  assert.equal(overSum.res.status, 409);
  const overBalance = await applySplit({
    paymentId, amount: 5000, reason: "too much", requestKey: "split-req-5",
    lines: [{ ...a, amount: 4500 }],
  });
  assert.equal(overBalance.res.status, 409);
  const crossShop = await applySplit({
    paymentId, amount: 5000, reason: "wrong shop", requestKey: "split-req-6",
    lines: [{ ...foreign, amount: 1000 }],
  });
  assert.equal(crossShop.res.status, 409);
  const crossWs = await applySplit({
    paymentId, amount: 5000, reason: "wrong ws", requestKey: "split-req-7",
    lines: [{ ...foreignInv, amount: 1000 }],
  });
  assert.equal(crossWs.res.status, 409);
  assert.deepEqual(await snapshot(), before, "rejected splits leave the database unchanged");
  // Malformed lines are 400s before any write.
  for (const bad of [
    { lines: [] },
    { lines: [{ ...a, amount: 0 }] },
    { lines: [{ ...a, amount: 10.5 }] },
    { lines: [{ ...a, amount: 100 }, { ...a, amount: 100 }] },
    { lines: [{ ...a, amount: 100, extra: 1 }] },
    { requestKey: "x" },
  ]) {
    const r = await applySplit({
      paymentId, amount: 5000, reason: "bad input", requestKey: "split-req-bad",
      lines: [{ ...a, amount: 100 }], ...bad,
    });
    assert.equal(r.res.status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(await snapshot(), before);
});

test("role gates: staff and accountant cannot apply; owner can", async () => {
  const paymentId = await receipt(2000);
  const a = await invoice("A4", 3000);
  const payload = {
    paymentId, amount: 2000, reason: "role gate", requestKey: "split-req-8",
    lines: [{ ...a, amount: 2000 }],
  };
  assert.equal((await applySplit(payload, await loginAs("splitstaff", "passpass1"))).res.status, 403);
  assert.equal((await applySplit(payload, await loginAs("splitacct", "passpass1"))).res.status, 403);
  assert.equal((await applySplit(payload, "")).res.status, 401);
  assert.equal((await applySplit(payload)).res.status, 200);
});

test("reversing one split line restores its invoice and the remainder", async () => {
  const paymentId = await receipt(6000);
  const a = await invoice("A5", 5000), b = await invoice("B5", 5000);
  const applied = await applySplit({
    paymentId, amount: 6000, reason: "split then reverse", requestKey: "split-req-9",
    lines: [{ ...a, amount: 2500 }, { ...b, amount: 2500 }],
  });
  assert.equal(applied.res.status, 200);
  assert.equal(applied.body.remainder, 1000);
  const child = (await pool.query(
    "SELECT allocation_payment_id FROM cash_assignments WHERE payment_id=$1 AND invoice_id=$2",
    [paymentId, a.invoiceId])).rows[0].allocation_payment_id;
  assert.equal((await db.reverseAllocation(1, bossId, child, "wrong invoice")).status, 200);
  assert.equal(Number((await stateOf(a.invoiceId)).allocated_total), 0, "invoice balance restored");
  assert.equal(Number((await stateOf(b.invoiceId)).allocated_total), 2500, "other line untouched");
  const parent = (await db.listPayments(1)).find(p => p.id === paymentId);
  assert.equal(Number(parent?.allocated_amount), 2500);
  assert.equal(parent!.amount - Number(parent?.allocated_amount), 3500, "remainder grows back");
  const childRow = (await db.listPayments(1)).find(p => p.id === child);
  assert.equal(childRow?.reversed, true);
  // Audit rows are append-only.
  await assert.rejects(pool.query("DELETE FROM cash_assignments WHERE payment_id=$1", [paymentId]));
  await assert.rejects(pool.query("UPDATE cash_assignments SET amount=1 WHERE payment_id=$1", [paymentId]));
});
