// P1 regression (v0.22.4): the legacy single-invoice allocation
// request must never link a receipt that already has split
// allocations — the child payments already represent that money, so
// linking the parent would count it twice. Same handler-direct
// pattern as tests/cash-split-0223.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("cash_legacy_p1");
const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const allocate = await import("../app/api/payments/cash/allocate/route.ts");
const endpoint = "http://localhost/api/payments/cash/allocate";

after(async () => { await teardownTestSchema(schema, db); });

const bossId = await db.createUser("p1boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const shop = await db.createShop("P1 Shop", "01710000201", 100000);
const pool = db.getPool();

function cookieOf(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0];
}
const loginRes = await loginRoute.POST(new Request("http://localhost/api/auth/login", withCsrf({
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "p1boss", password: "bosspass1" }),
})));
assert.equal(loginRes.status, 200);
const ownerCookie = cookieOf(loginRes);

async function apply(data: Record<string, unknown>) {
  const headers = new Headers({ "Content-Type": "application/json", cookie: ownerCookie });
  const res = await allocate.POST(new Request(endpoint, withCsrf({
    method: "POST", headers, body: JSON.stringify(data),
  })));
  return { res, body: (await res.json()) as Record<string, any> };
}
let seq = 0;
async function receipt(amount: number): Promise<number> {
  seq++;
  const claim = await db.recordUnreferencedCashAtomic(shop, amount, "p1 ledger", `p1-key-${seq}`);
  assert.ok(claim.ok);
  assert.ok((await db.confirmCashPaymentAtomic(claim.paymentId)).ok);
  return claim.paymentId;
}
async function invoice(tag: string, amount: number) {
  const id = await db.createInvoice(shop, `P1-${tag}`, amount, "2027-02-01");
  return { invoiceId: id, version: 1 };
}
async function snapshot() {
  return (await pool.query(
    `SELECT (SELECT count(*) FROM payments)::int AS payments,
            (SELECT count(*) FROM cash_assignments)::int AS assignments,
            (SELECT coalesce(sum(amount),0) FROM allocated_payments)::int AS allocated,
            (SELECT coalesce(sum(collectible),0) FROM invoice_financial_state)::int AS collectible,
            (SELECT count(*) FROM payments WHERE invoice_id IS NOT NULL)::int AS linked`)).rows[0];
}

test("legacy allocate on an untouched receipt still works", async () => {
  const paymentId = await receipt(4000);
  const a = await invoice("L1", 6000);
  const r = await apply({ paymentId, invoiceId: a.invoiceId, version: 1, amount: 4000, reason: "legacy ok" });
  assert.equal(r.res.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.code);
  // Idempotent legacy retry still returns the original code.
  const retry = await apply({ paymentId, invoiceId: a.invoiceId, version: 1, amount: 4000, reason: "legacy ok" });
  assert.equal(retry.res.status, 200);
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.code, r.body.code);
  // Reverse direction: split path on a legacy-linked receipt refuses.
  const b = await invoice("L2", 6000);
  const split = await apply({
    paymentId, amount: 4000, reason: "split after legacy", requestKey: "p1-req-legacy",
    lines: [{ ...b, amount: 1000 }],
  });
  assert.equal(split.res.status, 409);
});

test("full split then legacy request is rejected, nothing changes", async () => {
  const paymentId = await receipt(10000);
  const a = await invoice("F1", 6000), b = await invoice("F2", 6000), c = await invoice("F3", 20000);
  const split = await apply({
    paymentId, amount: 10000, reason: "full split", requestKey: "p1-req-full",
    lines: [{ ...a, amount: 6000 }, { ...b, amount: 4000 }],
  });
  assert.equal(split.res.status, 200, JSON.stringify(split.body));
  assert.equal(split.body.remainder, 0);
  const before = await snapshot();
  // The P1 attack: old-format request links the whole parent receipt.
  const legacy = await apply({ paymentId, invoiceId: c.invoiceId, version: 1, amount: 10000, reason: "legacy double count" });
  assert.equal(legacy.res.status, 409, JSON.stringify(legacy.body));
  assert.deepEqual(await snapshot(), before, "rejected legacy request changes no balances or records");
  const parent = (await pool.query("SELECT invoice_id FROM payments WHERE id=$1", [paymentId])).rows[0];
  assert.equal(parent.invoice_id, null, "parent receipt stays unlinked");
});

test("partial split then legacy request is rejected, remainder stays split-only", async () => {
  const paymentId = await receipt(10000);
  const a = await invoice("P1A", 6000), c = await invoice("P1C", 20000);
  const split = await apply({
    paymentId, amount: 10000, reason: "partial split", requestKey: "p1-req-partial",
    lines: [{ ...a, amount: 3000 }],
  });
  assert.equal(split.res.status, 200);
  assert.equal(split.body.remainder, 7000);
  const before = await snapshot();
  const legacy = await apply({ paymentId, invoiceId: c.invoiceId, version: 1, amount: 10000, reason: "legacy remainder grab" });
  assert.equal(legacy.res.status, 409);
  assert.deepEqual(await snapshot(), before);
  // The remainder is still allocatable through the split path.
  const rest = await apply({
    paymentId, amount: 10000, reason: "remainder via split", requestKey: "p1-req-rest",
    lines: [{ invoiceId: c.invoiceId, version: 1, amount: 7000 }],
  });
  assert.equal(rest.res.status, 200, JSON.stringify(rest.body));
  assert.equal(rest.body.remainder, 0);
});

test("all split lines reversed: legacy still rejected, split path re-allocates", async () => {
  const paymentId = await receipt(5000);
  const a = await invoice("R1", 6000), c = await invoice("R2", 6000);
  const split = await apply({
    paymentId, amount: 5000, reason: "split then reverse all", requestKey: "p1-req-rev",
    lines: [{ ...a, amount: 5000 }],
  });
  assert.equal(split.res.status, 200);
  const child = (await pool.query(
    "SELECT allocation_payment_id FROM cash_assignments WHERE payment_id=$1", [paymentId]
  )).rows[0].allocation_payment_id;
  assert.equal((await db.reverseAllocation(1, bossId, child, "wrong invoice")).status, 200);
  const before = await snapshot();
  const legacy = await apply({ paymentId, invoiceId: c.invoiceId, version: 1, amount: 5000, reason: "legacy after reversal" });
  assert.equal(legacy.res.status, 409, "split history keeps the receipt on the split path");
  assert.deepEqual(await snapshot(), before);
  // Correct behaviour: re-allocate the restored remainder via split.
  const again = await apply({
    paymentId, amount: 5000, reason: "re-split after reversal", requestKey: "p1-req-rev2",
    lines: [{ invoiceId: c.invoiceId, version: 1, amount: 5000 }],
  });
  assert.equal(again.res.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.remainder, 0);
});
