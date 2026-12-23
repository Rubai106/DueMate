// v0.25.1 — bKash sandbox checkout in the demo workspace on an
// OPERATIONAL (non-disposable) dataset, which is the live shape:
// sandbox create/settle/count only in demo scope, clear refusal in
// operational workspaces, live refused in the demo workspace.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("bkash_demo_workspace");
const { startBkashCheckout } = await import("../lib/bkash-create.ts");

const realFetch = globalThis.fetch;
let createCount = 0;
globalThis.fetch = (async (url: unknown) => {
  const u = String(url);
  const json = u.includes("/token/grant")
    ? { id_token: "stub-token" }
    : { paymentID: `TR-DEMO-${++createCount}`, bkashURL: "https://sandbox.bka.sh/checkout/x", statusCode: "0000" };
  return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_SANDBOX;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  await teardownTestSchema(schema, db);
});

const pool = db.getPool();
// Seeded demo distributor 1 is demo scope after migration 0034.
const demoShop = await db.createShop("Demo Sandbox Shop", "01710000101", 50000, 1);
const demoInv = await db.createInvoice(demoShop, "INV-DEMO-SBX", 100, "2026-12-27");
// A registered operational workspace.
const opDist = Number((await pool.query(
  "INSERT INTO distributors(name) VALUES('Operational Distributor') RETURNING id")).rows[0].id);
const opShop = await db.createShop("Operational Shop", "01710000102", 50000, opDist);
const opInv = await db.createInvoice(opShop, "INV-OP-SBX", 100, "2026-12-27");

test("migration 0034 marks only the seeded demo distributors as demo", async () => {
  const rows = (await pool.query("SELECT id,is_demo FROM distributors ORDER BY id")).rows;
  assert.equal(rows.find((r: any) => r.id === 1).is_demo, true);
  assert.equal(rows.find((r: any) => r.id === 2).is_demo, true);
  assert.equal(rows.find((r: any) => r.id === opDist).is_demo, false);
  assert.equal(await db.isDemoScopeForInvoice(demoInv), true);
  assert.equal(await db.isDemoScopeForInvoice(opInv), false);
});

test("sandbox checkout creation reaches bKash in the demo workspace", async () => {
  delete process.env.BKASH_SANDBOX;
  const res = await startBkashCheckout(demoInv, 100);
  assert.equal(res.ok, true, JSON.stringify(res));
  if (res.ok) assert.match(res.bkashURL, /sandbox\.bka\.sh/);
});

test("sandbox checkout in an operational workspace refuses with a clear reason", async () => {
  delete process.env.BKASH_SANDBOX;
  const res = await startBkashCheckout(opInv, 100);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 403);
    assert.match(res.error, /not connected for this business, so no payment was started/);
    assert.match(res.error, /pay your distributor directly/i);
  }
});

test("live checkout is refused in the demo workspace, allowed operationally", async () => {
  process.env.BKASH_SANDBOX = "false";
  process.env.BKASH_USERNAME = "u";
  process.env.BKASH_PASSWORD = "p";
  process.env.BKASH_APP_KEY = "k";
  process.env.BKASH_APP_SECRET = "s";
  const demoInv2 = await db.createInvoice(demoShop, "INV-DEMO-LIVE", 100, "2026-12-27");
  const demo = await startBkashCheckout(demoInv2, 50);
  assert.equal(demo.ok, false);
  if (!demo.ok) assert.match(demo.error, /Live bKash payments cannot run in the sample workspace/);
  const op = await startBkashCheckout(opInv, 100);
  assert.equal(op.ok, true, JSON.stringify(op));
  delete process.env.BKASH_SANDBOX;
});

test("sandbox settlement settles and counts in the demo workspace", async () => {
  delete process.env.BKASH_SANDBOX;
  const attempt = (await pool.query(
    "SELECT id FROM payment_attempts WHERE invoice_id=$1 AND environment='sandbox' ORDER BY id LIMIT 1", [demoInv])).rows[0];
  assert.ok(attempt, "sandbox attempt from creation test");
  const settled = await db.settleBkashPaymentAtomic(attempt.id, demoInv, 100, "TRX-DEMO-1");
  assert.equal(settled.settled, true, JSON.stringify(settled));
  assert.equal(await db.paidTotalForInvoice(demoInv), 100);
  const pay = (await pool.query("SELECT environment FROM payments WHERE invoice_id=$1", [demoInv])).rows[0];
  assert.equal(pay.environment, "sandbox", "attempt environment carried onto the payment");
  const listed = await db.listPayments(1);
  assert.equal(listed.find((p: any) => p.invoice_id === demoInv)?.matched, 1);
});

test("sandbox settlement and counting are refused in an operational workspace", async () => {
  delete process.env.BKASH_SANDBOX;
  const attempt = await db.createPaymentAttempt(opInv, 40);
  const res = await db.settleBkashPaymentAtomic(attempt.id, opInv, 40, "TRX-OP-1");
  assert.equal(res.settled, false);
  assert.match(res.reason ?? "", /environment requires review/);
  // Even a directly-inserted matched sandbox payment never counts there.
  await pool.query(
    "INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched,environment) VALUES($1,$2,40,'BKASH','direct',true,'sandbox')",
    [opInv, opShop]);
  assert.equal(await db.paidTotalForInvoice(opInv), 0);
  const listed = await db.listPayments(opDist);
  assert.equal(listed.find((p: any) => p.reference === "direct")?.matched, 0);
});

test("the shop's bKash button follows the same rule as the checkout", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync("app/retailer/page.tsx", "utf8");
  assert.match(page, /const canPayBkash = bkashConfigured\(\) && invoices\.length > 0 && \(await isDemoScopeForInvoice\(invoices\[0\]\.id\)\) === bkashSandbox\(\);/);
  assert.match(page, /inv\.status === "OPEN" && canPayBkash \?/);
});
