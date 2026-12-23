// Offline cash with no invoice to attach it to (v0.11.13, Rubai's
// call): someone hands over cash offline, staff record the amount
// and the shop, and it counts only after the owner confirms it —
// same rule as the invoice Cash block. Same tmpdir-DB +
// handler-direct pattern as tests/real-workflow.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("offline_cash");


const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const offlineRoute = await import("../app/api/payments/cash/unreferenced/route.ts");
const cashConfirmRoute = await import("../app/api/payments/cash/confirm/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffId = await db.createUser("staff1", auth.hashPassword("staffpass1"), "staff");
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());
void bossId;
void staffId;

const shopA = await db.createShop("Offline Shop A", "01710000091", 50000);
const shopB = await db.createShop("Offline Shop B", "01710000092", 50000);
const invA = await db.createInvoice(shopA, "INV-OFF-A", 20000, "2026-12-20");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

function reqWithCookie(url: string, cookie: string | null, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

async function loginAs(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  assert.equal(res.status, 200, `fixture login as ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}

async function postJson(
  handler: (req: Request, ...args: never[]) => Promise<Response>,
  url: string,
  cookie: string | null,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await handler(
    reqWithCookie(url, cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

// Collected total, same definition as the Overview dashboard:
// matched payments only, whatever they attach to.
async function collectedTotal(): Promise<number> {
  return (await db.listPayments())
    .filter((p) => p.matched === 1)
    .reduce((s, p) => s + p.amount, 0);
}

// Loaded before the first test: waiting between tests lets node run `after`
// early on a busy machine, which drops the tables the later tests need.
const allocate = await import("../app/api/payments/cash/allocate/route.ts");
const endpoint = "http://localhost/api/payments/cash/allocate";
const ownerCookie = await loginAs("boss","bosspass1");

test("offline cash: staff record is pending — unmatched, no invoice, not counted yet", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const before = await collectedTotal();
  const { res, body } = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 5000, idempotencyKey: "key-off-1" }
  );
  assert.equal(res.status, 200);
  assert.equal(body.outcome, "pending");
  assert.equal(typeof body.paymentId, "number");
  assert.equal(body.shopName, "Offline Shop A");
  assert.match(String(body.message), /waiting for the owner to confirm/);
  // The stored row carries the shop and no invoice, still unmatched.
  const row = (await db.listPayments()).find((p) => p.id === (body.paymentId as number));
  assert.ok(row);
  assert.equal(row.invoice_id, null);
  assert.equal(row.shop_id, shopA);
  assert.equal(row.source, "CASH");
  assert.equal(row.matched, 0);
  assert.match(row.reference, /unreferenced/);
  // It counts for nothing until the owner confirms it.
  assert.equal(await collectedTotal(), before);
  assert.equal(await db.paidTotalForInvoice(invA), 0);
  // It shows in the waiting list as unreferenced cash for its shop.
  const pending = (await db.listPendingCashPayments()).find((p) => p.id === (body.paymentId as number));
  assert.ok(pending);
  assert.equal(pending.invoiceId, null);
  assert.equal(pending.invoiceNumber, null);
  assert.equal(pending.shopName, "Offline Shop A");
  assert.equal(pending.recordedBy, "staff1");
  assert.equal(pending.amount, 5000);
});

test("offline cash: owner confirm counts it in the totals, invoice untouched", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const boss = await loginAs("boss", "bosspass1");
  const { body } = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopB, amount: 7000, idempotencyKey: "key-off-2" }
  );
  const paymentId = body.paymentId as number;
  const before = await collectedTotal();
  const confirmed = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.outcome, "confirmed");
  assert.match(String(confirmed.body.message), /unreferenced cash/);
  // Now it counts — and no invoice was touched by it.
  assert.equal(await collectedTotal(), before + 7000);
  assert.equal(await db.paidTotalForInvoice(invA), 0);
  const row = (await db.listPayments()).find((p) => p.id === paymentId);
  assert.ok(row && row.matched === 1);
  // It leaves the waiting list once confirmed.
  assert.equal((await db.listPendingCashPayments()).some((p) => p.id === paymentId), false);
  // A second confirm is a 409, not a double count.
  const again = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId }
  );
  assert.equal(again.res.status, 409);
  assert.equal(await collectedTotal(), before + 7000);
});

test("offline cash: staff confirm is 403, anon record is 401, bad shop/amount rejected", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const boss = await loginAs("boss", "bosspass1");
  const { body } = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 3000, idempotencyKey: "key-off-3" }
  );
  const paymentId = body.paymentId as number;
  // Staff record cash; only the owner confirms it — same as the
  // invoice Cash block.
  const staffConfirm = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    staff,
    { paymentId }
  );
  assert.equal(staffConfirm.res.status, 403);
  const anon = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    null,
    { shopId: shopA, amount: 3000, idempotencyKey: "key-off-3-anon" }
  );
  assert.equal(anon.res.status, 401);
  const badShop = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: 99999, amount: 3000, idempotencyKey: "key-off-3-badshop" }
  );
  assert.equal(badShop.res.status, 404);
  const badAmount = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 0, idempotencyKey: "key-off-3-badamount" }
  );
  assert.equal(badAmount.res.status, 400);
  // Owner can still confirm it after the failed attempts.
  const ok = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId }
  );
  assert.equal(ok.res.status, 200);
});

test("offline cash: idempotency — same key returns the original, reused key is a 409", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const first = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 2000, idempotencyKey: "key-off-4" }
  );
  assert.equal(first.res.status, 200);
  const retry = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 2000, idempotencyKey: "key-off-4" }
  );
  assert.equal(retry.res.status, 200);
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.paymentId, first.body.paymentId);
  const stored = (await db.listPayments()).find(p => p.id === first.body.paymentId);
  assert.ok(stored?.idempotency_key);
  assert.equal(
    (await db.listPayments()).filter(p => p.idempotency_key === stored.idempotency_key).length,
    1,
    "a retried submission records once"
  );
  // Same key, different shop or amount: conflict, never a silent match.
  const clash = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopB, amount: 2000, idempotencyKey: "key-off-4" }
  );
  assert.equal(clash.res.status, 409);
});

test("offline cash: UI pins — entry block, shop dropdown, no unknown heading; page wires shops", () => {
  const src = readFileSync(path.join(process.cwd(), "app", "SettlementBlocks.tsx"), "utf8");
  assert.doesNotMatch(src, /Unknown payment/, "no unknown-payment heading left");
  assert.match(src, /Cash received offline/, "offline-cash entry takes that spot");
  assert.match(src, /Shop — cash received offline/, "the entry asks for the shop");
  assert.match(src, /\/api\/payments\/cash\/unreferenced/, "the entry posts to its own route");
  assert.match(src, /Unreferenced cash/, "waiting unreferenced cash is labelled so");
  assert.doesNotMatch(src, /Stripe payment — simulated/, "Stripe block stays gone");
  const page = readFileSync(path.join(process.cwd(), "app", "dashboard", "settlement", "page.tsx"), "utf8");
  assert.match(page, /shops=\{shops\.map/, "the settlement page passes shops to the blocks");
  assert.match(page, /Unreferenced cash/, "latest matched handles a payment with no invoice");
});

const pool = db.getPool();
const applyCash = (data:Record<string,unknown>, cookie=ownerCookie) => postJson(allocate.POST,endpoint,cookie,data);
async function cashFixture(tag:string, amount=600, shop=shopA, confirmed=true) {
  const invoiceId = await db.createInvoice(shop,"ASSIGN-"+tag,1000,"2027-01-02");
  const claim = await db.recordUnreferencedCashAtomic(shop,amount,"field ledger",tag);
  assert.ok(claim.ok);
  const paymentId = claim.paymentId;
  if (confirmed) assert.ok((await db.confirmCashPaymentAtomic(paymentId)).ok);
  return {paymentId,invoiceId,version:1,amount,reason:"field ledger 23"};
}
async function stateOf(invoiceId:number) {
  return (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0];
}

test("assignment requires an owner, CSRF, confirmed same-shop cash and exact input", async()=>{
  const a = await cashFixture("guard",600,shopA,false);
  assert.equal((await applyCash(a)).res.status,409);
  await db.confirmCashPaymentAtomic(a.paymentId);
  assert.equal((await applyCash(a,await loginAs("staff1","staffpass1"))).res.status,403);
  assert.equal((await allocate.POST(new Request(endpoint,{method:"POST",headers:{cookie:ownerCookie},body:JSON.stringify(a)}))).status,403);
  for (const bad of [{reason:"  "},{version:"1"},{amount:0},{paymentId:2**32},{invoiceId:0.2}])
    assert.equal((await applyCash({...a,...bad})).res.status,400);
  for (const conflict of [{amount:500},{version:2},{invoiceId:await db.createInvoice(shopB,"WRONG",1000,"2027-01-01")}])
    assert.equal((await applyCash({...a,...conflict})).res.status,409);
  const tenant = (await pool.query("INSERT INTO distributors(name) VALUES('Other cash') RETURNING id")).rows[0].id;
  const foreign = await cashFixture("foreign",600,await db.createShop("Other cash","01710000096",5000,tenant));
  assert.deepEqual((await applyCash(foreign)).body,(await applyCash({...a,paymentId:2147483647})).body);
  assert.equal((await applyCash({...a,invoiceId:foreign.invoiceId})).res.status,409);
  await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1",[a.invoiceId]);
  assert.equal((await applyCash({...a,version:2})).res.status,409);
  assert.equal(Number((await stateOf(a.invoiceId)).allocated_total),0);
});

test("concurrent duplicate, original declaration retry, audit, receipt and reversal",async()=>{
  const a = await cashFixture("race");
  const pair = await Promise.all([applyCash(a),applyCash(a)]);
  assert.deepEqual(pair.map(p=>p.res.status),[200,200]);
  assert.deepEqual(pair.map(p=>p.body.duplicate).sort(),[false,true]);
  assert.equal(pair[0].body.code,pair[1].body.code);
  assert.ok(await db.verifyReceipt(String(pair[0].body.code)));
  assert.equal(Number((await stateOf(a.invoiceId)).collectible),400);
  assert.equal((await stateOf(a.invoiceId)).balance_version,2);
  const retry = await db.recordUnreferencedCashAtomic(shopA,600,"field ledger","race");
  assert.ok(retry.ok && retry.duplicate && retry.paymentId===a.paymentId);
  assert.equal((await applyCash({...a,invoiceId:invA})).res.status,409);
  assert.equal((await db.listPayments(1)).find(p=>p.id===a.paymentId)?.assignment_reason,a.reason);
  await assert.rejects(pool.query("DELETE FROM cash_assignments WHERE payment_id=$1",[a.paymentId]));
  assert.equal((await db.reverseAllocation(1,bossId,a.paymentId,"wrong reference")).status,200);
  assert.equal((await applyCash(a)).res.status,409);
  assert.equal((await stateOf(a.invoiceId)).status,"ALLOCATION_REVIEW");
  assert.equal(Number((await stateOf(a.invoiceId)).allocated_total),0);
});

test("two distinct cash payments compete for one balance on separate connections",async()=>{
  const a=await cashFixture("one"), b=await cashFixture("two");
  const lock=await pool.connect();
  await lock.query("BEGIN");
  try {
    await lock.query("SELECT FROM invoices WHERE id=$1 FOR UPDATE",[a.invoiceId]);
    const requests=Promise.all([applyCash(a),applyCash({...b,invoiceId:a.invoiceId})]);
    let count=0;
    for(let n=0;n<100 && count<2;n++){
      await new Promise(resolve=>setTimeout(resolve,10));
      await lock.query("SELECT pg_stat_clear_snapshot()");
      count=(await lock.query("SELECT FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM invoices WHERE id=%AND shop_id=%FOR UPDATE'")).rowCount ?? 0;
    }
    await lock.query("COMMIT");
    assert.deepEqual((await requests).map(r=>r.res.status).sort(),[200,409]);
    assert.ok(count>=2);
    assert.equal(Number((await stateOf(a.invoiceId)).collectible),400);
  } finally { await lock.query("ROLLBACK"); lock.release(); }
});

test("pending credit blocks allocation, approved return reduces available amount and exact cash settles",async()=>{
  const a=await cashFixture("credit");
  const note=await db.createAdjustment({invoiceId:a.invoiceId,distributorId:1,actor:{id:staffId,role:"staff"},
    category:"return",description:"damaged stock",quantity:1,amount:400,reason:"returned carton",supportingRef:"return 23",idempotencyKey:null,submit:true});
  assert.equal((await applyCash(a)).res.status,409);
  const id=(note.body.adjustment as {id:number}).id;
  const approved=await db.decideAdjustment({distributorId:1,id,actor:{id:bossId,role:"admin"},decision:"approve",note:"ledger checked"});
  assert.equal(approved.status,200);
  assert.equal((await applyCash(a)).res.status,409);
  const over=await cashFixture("over",601);
  assert.equal((await applyCash({...a,version:2,paymentId:over.paymentId,amount:601})).res.status,409);
  assert.equal((await applyCash({...a,version:2})).res.status,200);
  const state=await stateOf(a.invoiceId);
  assert.equal(state.status,"SETTLED");
  assert.deepEqual([state.amount,state.credited_total,state.allocated_total].map(Number),[1000,400,600]);
});

test("audit failure rolls back payment link, version and receipt",async()=>{
  const a=await cashFixture("rollback");
  await assert.rejects(db.assignConfirmedCash(1,bossId,{...a,reason:"x"}),/check constraint/);
  assert.equal((await stateOf(a.invoiceId)).balance_version,1);
  assert.equal((await pool.query("SELECT invoice_id FROM payments WHERE id=$1",[a.paymentId])).rows[0].invoice_id,null);
  assert.equal((await pool.query("SELECT FROM agreement_evidence WHERE payment_id=$1",[a.paymentId])).rowCount,0);
});

test("active reservation and outstanding cash declarations require review",async()=>{
  const a=await cashFixture("reserved");
  const attempt=await db.createPaymentAttempt(a.invoiceId,500);
  assert.equal((await applyCash(a)).res.status,409);
  await pool.query("UPDATE payment_attempts SET reserved_until=now()-interval '1 minute' WHERE id=$1",[attempt.id]);
  assert.equal((await applyCash(a)).res.status,200);
  const b=await cashFixture("pending");
  await db.recordCashPaymentAtomic(b.invoiceId,30,"CASH","other declaration","pending-other");
  assert.equal((await applyCash(b)).res.status,409);
  assert.equal(Number((await stateOf(b.invoiceId)).allocated_total),0);
});

test("one payment competing across invoices goes to only one destination",async()=>{
  const a=await cashFixture("two-bills");
  const other=await db.createInvoice(shopA,"ANOTHER-BILL",1000,"2027-01-01");
  const responses=await Promise.all([applyCash(a),applyCash({...a,invoiceId:other})]);
  assert.deepEqual(responses.map(r=>r.res.status).sort(),[200,409]);
  assert.deepEqual([Number((await stateOf(a.invoiceId)).allocated_total),Number((await stateOf(other)).allocated_total)].sort(),[0,600]);
});
