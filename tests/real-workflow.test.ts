// Real-workflow rebuild (v0.11.7): the retailer starts bKash on their
// own phone, staff never start a payment and never verify one, cash is
// staff-recorded + owner-confirmed, staff note the bKash transaction
// number, and the browser voice call is labelled the demo it is.
// Same tmpdir-DB + handler-direct pattern as tests/routes.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("real_workflow");

await db.getPool().query("UPDATE dataset_settings SET disposable=true");
process.env.DUEMATE_DEMO_DATASET="true";
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
process.env.RETAILER_LINK_SECRET = "real-workflow-test-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.MEDIA_STREAM_URL;
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const retailerBkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const bkashReconcileRoute = await import("../app/api/payments/bkash/reconcile/route.ts");
const bkashStatusRoute = await import("../app/api/payments/bkash/status/route.ts");
const cashRoute = await import("../app/api/payments/cash/route.ts");
const cashConfirmRoute = await import("../app/api/payments/cash/confirm/route.ts");
const trxNoteRoute = await import("../app/api/payments/bkash/trx-note/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.RETAILER_LINK_SECRET;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffId = await db.createUser("staff1", auth.hashPassword("staffpass1"), "staff");
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());
void bossId;
void staffId;

const shopA = await db.createShop("Workflow Shop A", "01710000081", 50000);
const shopB = await db.createShop("Workflow Shop B", "01710000082", 50000);
const invPay = await db.createInvoice(shopA, "INV-W-PAY", 20000, "2026-12-20");
const invOther = await db.createInvoice(shopB, "INV-W-OTHER", 20000, "2026-12-20");
const invDisputed = await db.createInvoice(shopA, "INV-W-DISP", 20000, "2026-12-20");
const invSettled = await db.createInvoice(shopA, "INV-W-SET", 20000, "2026-12-20");
await db.settleInvoice(invSettled);
const invCash = await db.createInvoice(shopA, "INV-W-CASH", 10000, "2026-12-20");
const invCashFull = await db.createInvoice(shopA, "INV-W-CASHFULL", 10000, "2026-12-20");
const invTrx = await db.createInvoice(shopA, "INV-W-TRX", 20000, "2026-12-20");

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

/** A retailer session cookie for a shop, via the real link flow. */
async function retailerCookieForShop(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId);
  const sessionToken = await retailerLinks.createRetailerSessionToken(shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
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

// --- bKash fetch stub -----------------------------------------------------

let createCount = 0;
function stubBkashFetch() {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    const u = String(url);
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 };
    } else if (u.includes("/checkout/create")) {
      createCount++;
      json = {
        paymentID: `TR-W-${String(createCount).padStart(3, "0")}`,
        bkashURL: "https://sandbox.bka.sh/checkout/x",
        statusCode: "0000",
        statusMessage: "Successful",
      };
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

async function retailerCreate(cookie: string | null, invoiceId: number, amount: number) {
  return postJson(
    retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/payments/bkash/create",
    cookie,
    { invoiceId, amount }
  );
}

// --- 1: the dashboard can no longer start a bKash checkout ---------------

test("1: the staff bKash create route is gone, and no dashboard code calls it", () => {
  assert.equal(
    existsSync(path.join(process.cwd(), "app", "api", "payments", "bkash", "create", "route.ts")),
    false,
    "the staff route file is deleted, not just hidden"
  );
  const settlementSrc = readFileSync(path.join(process.cwd(), "app", "SettlementBlocks.tsx"), "utf8");
  assert.doesNotMatch(settlementSrc, /\/api\/payments\/bkash\/create/, "dashboard never starts a checkout");
  // "Pay with bKash" appears only in the transaction-note copy, telling
  // staff the retailer taps it on their own bills link — there is no
  // dashboard button by that name any more.
  assert.doesNotMatch(settlementSrc, /Pay with bKash —/, "no Pay with bKash button on the dashboard");
  assert.doesNotMatch(settlementSrc, /bkashConfigured/, "no bKash credentials/config left on the dashboard blocks");
  // v0.11.16, review item 10/settlement: bkashSandbox returns ONLY as a
  // display label (sandbox vs live) — no checkout, no credentials, no
  // create call. The block takes it as a boolean prop and renders it as
  // text; it never calls the bKash config itself.
  assert.match(settlementSrc, /bkashSandbox\?: boolean/, "the sandbox flag is a display-only prop on the block");
  assert.doesNotMatch(settlementSrc, /bkashSandbox\(\)/, "the block never calls the bKash config itself");
  const pageSrc = readFileSync(path.join(process.cwd(), "app", "dashboard", "settlement", "page.tsx"), "utf8");
  assert.doesNotMatch(pageSrc, /bkashConfigured/, "the settlement page wires no bKash credentials");
  assert.match(pageSrc, /bkashSandbox\(\)/, "the page reads the sandbox flag only to label it");
  // The simulated Stripe option is gone (v0.11.13, Rubai's call): no
  // Stripe block, no "No real money" label, no stripePay handler. The
  // old "Unknown payment" heading is gone too — that spot is now a
  // working offline-cash entry (cash with no invoice to attach it to).
  assert.doesNotMatch(settlementSrc, /Stripe payment — simulated/, "simulated Stripe block is gone");
  assert.doesNotMatch(settlementSrc, /No real money/, "simulated label is gone with the block");
  assert.doesNotMatch(settlementSrc, /stripePay/, "no simulated-payment handler left");
  assert.doesNotMatch(settlementSrc, /Unknown payment/, "no unknown-payment heading left");
  assert.match(settlementSrc, /Cash received offline/, "offline-cash entry takes that spot");
  assert.match(settlementSrc, /\/api\/payments\/cash\/unreferenced/, "offline cash posts to its own route");
});

// --- 2: the retailer starts the payment ------------------------------------

test("2: retailer create happy path — session shop, OPEN invoice, returns bkashURL + sandbox", async () => {
  const cookie = await retailerCookieForShop(shopA);
  const restore = await stubBkashFetch();
  try {
    const { res, body } = await retailerCreate(cookie, invPay, 5000);
    assert.equal(res.status, 200);
    assert.match(String(body.bkashURL), /sandbox\.bka\.sh\/checkout\//);
    assert.equal(body.sandbox, true);
    assert.equal(typeof body.attemptId, "number");
    const attempt = await db.getPaymentAttempt(body.attemptId as number);
    assert.ok(attempt, "attempt row stored");
    assert.equal(attempt.status, "created");
    assert.equal(attempt.invoice_id, invPay);
    assert.equal(attempt.amount, 5000);
    assert.equal(await db.reservedTotalForInvoice(invPay), 5000, "the checkout reserves its amount");
    assert.equal(await db.paidTotalForInvoice(invPay), 0, "no money moved yet");
  } finally {
    restore();
  }
});

test("2: retailer create refuses another shop's invoice with 404 — no leak", async () => {
  const cookie = await retailerCookieForShop(shopA);
  const restore = await stubBkashFetch();
  try {
    const { res, body } = await retailerCreate(cookie, invOther, 5000);
    assert.equal(res.status, 404);
    assert.equal(body.error, "invoice not found", "a wrong-shop invoice looks exactly like a missing one");
    const missing = await retailerCreate(cookie, 999999, 5000);
    assert.equal(missing.res.status, 404);
  } finally {
    restore();
  }
});

test("2: retailer create refuses disputed and settled invoices with 409", async () => {
  await db.openDispute(invDisputed, "wrong amount", "WRONG_CHARGE");
  assert.equal((await db.listInvoices()).find((i) => i.id === invDisputed)?.status, "DISPUTED");
  const cookie = await retailerCookieForShop(shopA);
  const restore = await stubBkashFetch();
  try {
    const disputed = await retailerCreate(cookie, invDisputed, 5000);
    assert.equal(disputed.res.status, 409);
    assert.match(String(disputed.body.error), /disputed/);
    const settled = await retailerCreate(cookie, invSettled, 5000);
    assert.equal(settled.res.status, 409);
    assert.match(String(settled.body.error), /settled/);
  } finally {
    restore();
  }
});

test("2: retailer create refuses an amount over the balance with 400", async () => {
  const cookie = await retailerCookieForShop(shopA);
  const restore = await stubBkashFetch();
  try {
    // 5000 is already reserved on invPay from the happy-path test:
    // a different amount is told a checkout is already open (409),
    // and only an amount over the full balance is exceeds-balance.
    const { res, body } = await retailerCreate(cookie, invPay, 20000);
    assert.equal(res.status, 409);
    assert.match(String(body.error), /already open/);
    const over = await retailerCreate(cookie, invPay, 25000);
    assert.equal(over.res.status, 400);
    assert.match(String(over.body.error), /exceeds the invoice balance of ৳15,000/);
    const zero = await retailerCreate(cookie, invPay, 0);
    assert.equal(zero.res.status, 400);
  } finally {
    restore();
  }
});

test("2: retailer create needs a retailer session — anon 401, staff session 401", async () => {
  const restore = await stubBkashFetch();
  try {
    const anon = await retailerCreate(null, invPay, 5000);
    assert.equal(anon.res.status, 401);
    assert.match(String(anon.body.error), /retailer link/);
    const staffCookie = await loginAs("staff1", "staffpass1");
    const staff = await retailerCreate(staffCookie, invPay, 5000);
    assert.equal(staff.res.status, 401, "a staff login is not a retailer session");
    const bossCookie = await loginAs("boss", "bosspass1");
    const boss = await retailerCreate(bossCookie, invPay, 5000);
    assert.equal(boss.res.status, 401, "even the owner cannot start a checkout as a retailer");
  } finally {
    restore();
  }
});

test("2: retailer create without bKash credentials is a clean 503", async () => {
  const cookie = await retailerCookieForShop(shopA);
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  process.env.BKASH_SANDBOX = "false"; // live mode still requires env credentials
  try {
    const { res, body } = await retailerCreate(cookie, invPay, 1000);
    assert.equal(res.status, 503);
    assert.match(String(body.error), /bKash payment is not connected, so no payment was started/);
  } finally {
    process.env.BKASH_USERNAME = "test-user";
    process.env.BKASH_PASSWORD = "test-pass";
    process.env.BKASH_APP_KEY = "test-key";
    process.env.BKASH_APP_SECRET = "test-secret";
    delete process.env.BKASH_SANDBOX;
  }
});

test("2: the retailer page shows the Pay button only on OPEN invoices, with the sandbox label", () => {
  const pageSrc = readFileSync(path.join(process.cwd(), "app", "retailer", "page.tsx"), "utf8");
  assert.match(pageSrc, /<PayWithBkash/, "retailer page renders the Pay button");
  assert.match(pageSrc, /inv\.status === "OPEN"/, "Pay button lives inside the OPEN-only block");
  const actionsSrc = readFileSync(path.join(process.cwd(), "app", "retailer", "RetailerActions.tsx"), "utf8");
  assert.match(actionsSrc, /export function PayWithBkash/, "Pay button component exists");
  assert.match(actionsSrc, /fetch\("\/api\/retailer\/payments\/bkash\/create"/, "button posts to the retailer route");
  // v0.15.1, Batch 4, audit J-P1-13: the sandbox label lives in the
  // retailer dictionary now (it renders in Bangla by default).
  const dictSrc = readFileSync(path.join(process.cwd(), "lib", "retailer-i18n.ts"), "utf8");
  assert.match(dictSrc, /Sandbox — test payment, no real money moves/, "sandbox label on the retailer page");
  assert.match(actionsSrc, /window\.location\.href = data\.bkashURL/, "retailer browser is redirected to bKash");
});

// --- 3: staff blocked on the server ----------------------------------------

test("3: reconcile is admin-only — anon 401, staff 403, admin OK", async () => {
  // An OPEN reconciliation item, built directly: a verified bKash
  // payment of 15000 that could not be applied.
  const attempt = await db.createPaymentAttempt(invTrx, 15000);
  await db.updatePaymentAttempt(attempt.id, { bkash_payment_id: "TR-W-REC", status: "verified" });
  const paymentId = await db.recordPayment(invTrx, 15000, "BKASH", "TRX-W-REC", false, undefined, attempt.id);
  const rec = await db.createPaymentReconciliation(attempt.id, invTrx, paymentId, 15000, "TRX-W-REC", "test reason");
  const body = { action: "resolve", reconciliationId: rec.id, resolution: "note", note: "refunded offline" };
  const anon = await postJson(
    bkashReconcileRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/reconcile",
    null,
    body
  );
  assert.equal(anon.res.status, 401);
  const staffCookie = await loginAs("staff1", "staffpass1");
  const staff = await postJson(
    bkashReconcileRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/reconcile",
    staffCookie,
    body
  );
  assert.equal(staff.res.status, 403, "staff cannot verify / resolve — the owner alone does");
  assert.match(String(staff.body.error), /admin/);
  assert.equal((await db.getPaymentReconciliation(rec.id))?.status, "OPEN", "the staff attempt changed nothing");
  const bossCookie = await loginAs("boss", "bosspass1");
  const admin = await postJson(
    bkashReconcileRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/reconcile",
    bossCookie,
    body
  );
  assert.equal(admin.res.status, 200);
  assert.equal(admin.body.ok, true);
  assert.equal(admin.body.resolved, true);
  assert.equal((await db.getPaymentReconciliation(rec.id))?.status, "RESOLVED");
});

test("3: bKash status stays staff-readable — it mutates nothing", async () => {
  const attempt = await db.createPaymentAttempt(invTrx, 1000);
  const staffCookie = await loginAs("staff1", "staffpass1");
  const res = await bkashStatusRoute.GET(
    reqWithCookie(`http://localhost/api/payments/bkash/status?attemptId=${attempt.id}`, staffCookie)
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { attempt: { id: number } };
  assert.equal(body.attempt.id, attempt.id);
  const anon = await bkashStatusRoute.GET(
    new Request(`http://localhost/api/payments/bkash/status?attemptId=${attempt.id}`)
  );
  assert.equal(anon.status, 401);
});

// --- 5: cash — staff records, owner confirms -------------------------------

test("5: staff cash record is pending — matched 0, invoice OPEN, paid total unchanged", async () => {
  const staffCookie = await loginAs("staff1", "staffpass1");
  const { res, body } = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    staffCookie,
    { invoiceId: invCash, amount: 4000, idempotencyKey: "key-w-cash-1" }
  );
  assert.equal(res.status, 200);
  assert.equal(body.outcome, "pending");
  assert.equal(body.recordedBy, "staff1");
  assert.match(String(body.message), /waiting for the owner to confirm/);
  const payment = (await db.listPayments()).find((p) => p.id === body.paymentId);
  assert.ok(payment);
  assert.equal(payment.matched, 0, "unmatched until the owner confirms");
  assert.equal(await db.paidTotalForInvoice(invCash), 0);
  assert.equal((await db.listInvoices()).find((i) => i.id === invCash)?.status, "OPEN");
  const pending = (await db.listPendingCashPayments()).find((p) => p.id === body.paymentId);
  assert.ok(pending, "the pending list carries it for the owner");
  assert.equal(pending.invoiceNumber, "INV-W-CASH");
  assert.equal(pending.shopName, "Workflow Shop A");
  assert.equal(pending.amount, 4000);
  assert.equal(pending.recordedBy, "staff1");
});

test("5: owner confirm settles when covered; double-confirm is 409", async () => {
  const staffCookie = await loginAs("staff1", "staffpass1");
  const bossCookie = await loginAs("boss", "bosspass1");
  const recorded = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    staffCookie,
    { invoiceId: invCashFull, amount: 10000, idempotencyKey: "key-w-cash-full" }
  );
  assert.equal(recorded.res.status, 200);
  const paymentId = recorded.body.paymentId as number;
  const confirmed = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    bossCookie,
    { paymentId }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.outcome, "settled");
  assert.equal(confirmed.body.settled, true);
  assert.equal(await db.paidTotalForInvoice(invCashFull), 10000);
  assert.equal((await db.listInvoices()).find((i) => i.id === invCashFull)?.status, "SETTLED");
  assert.equal((await db.listPayments()).find((p) => p.id === paymentId)?.matched, 1);
  assert.equal((await db.listPendingCashPayments()).find((p) => p.id === paymentId), undefined, "no longer pending");
  const again = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    bossCookie,
    { paymentId }
  );
  assert.equal(again.res.status, 409);
  assert.match(String(again.body.error), /already confirmed/);
});

test("5: staff confirm is 403, anon confirm is 401, missing / non-cash confirm is 409", async () => {
  const staffCookie = await loginAs("staff1", "staffpass1");
  const bossCookie = await loginAs("boss", "bosspass1");
  // A fresh pending record to aim the guard tests at.
  const recorded = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    staffCookie,
    { invoiceId: invCash, amount: 1000, idempotencyKey: "key-w-cash-guard" }
  );
  const paymentId = recorded.body.paymentId as number;
  const anon = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    null,
    { paymentId }
  );
  assert.equal(anon.res.status, 401);
  const staff = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    staffCookie,
    { paymentId }
  );
  assert.equal(staff.res.status, 403, "staff record cash; only the owner confirms it");
  assert.match(String(staff.body.error), /admin/);
  assert.equal((await db.listPayments()).find((p) => p.id === paymentId)?.matched, 0, "the staff attempt changed nothing");
  const missing = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    bossCookie,
    { paymentId: 999999 }
  );
  assert.equal(missing.res.status, 409);
  assert.match(String(missing.body.error), /not found/);
  // A non-cash payment (simulated Stripe) cannot be "confirmed" as cash.
  const simId = await db.recordPayment(invCash, 500, "STRIPE_SIM", "SIM-1", true);
  const notCash = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    bossCookie,
    { paymentId: simId }
  );
  assert.equal(notCash.res.status, 409);
  assert.match(String(notCash.body.error), /not a cash payment/);
});

test("5: idempotent re-record returns the original payment, no duplicate", async () => {
  const staffCookie = await loginAs("staff1", "staffpass1");
  const first = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    staffCookie,
    { invoiceId: invCash, amount: 2000, idempotencyKey: "key-w-cash-idem" }
  );
  assert.equal(first.res.status, 200);
  const second = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    staffCookie,
    { invoiceId: invCash, amount: 2000, idempotencyKey: "key-w-cash-idem" }
  );
  assert.equal(second.res.status, 200);
  assert.equal(second.body.paymentId, first.body.paymentId);
  assert.equal(second.body.duplicate, true);
  assert.equal(second.body.outcome, "pending");
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invCash && p.amount === 2000).length, 1);
});

test("5: dashboard shows the pending list with an owner-only Confirm, and staff see only their own wait", async () => {
  const pageSrc = readFileSync(path.join(process.cwd(), "app", "dashboard", "settlement", "page.tsx"), "utf8");
  assert.match(pageSrc, /isAdmin=\{me\.role === "admin"\}/, "owner flag comes from the session role");
  assert.match(pageSrc, /pendingCash, openReconciliations, trxNotes, sample\] = await Promise\.all\(\[[\s\S]*?listPendingCashPayments\(distributorId\)/, "owner pending list is loaded server-side, tenant-scoped (v0.11.16)");
  assert.match(pageSrc, /pendingCash=\{pendingCash\}/, "and passed to the blocks once");
  assert.match(pageSrc, /listBkashTrxNotes\(distributorId\), isSampleScopeWorkspace[\s\S]*trxNotes=\{trxNotes\}/, "noted transaction numbers are loaded server-side, tenant-scoped (v0.11.16)");
  const settlementSrc = readFileSync(path.join(process.cwd(), "app", "SettlementBlocks.tsx"), "utf8");
  assert.match(settlementSrc, /Cash to confirm \(/, "pending-cash section exists");
  assert.match(settlementSrc, /Confirm — count it as paid/, "owner Confirm button exists");
  assert.match(settlementSrc, /Recorded — waiting for owner confirmation/, "staff see the wait, no button");
  assert.match(settlementSrc, /The owner must confirm it before/, "cash copy says plainly the owner must confirm");
  assert.match(settlementSrc, /fetch\("\/api\/payments\/cash\/confirm"/, "Confirm posts to the admin-only route");
  assert.match(settlementSrc, /isAdmin \?/, "the Confirm button renders only for the owner");
});

// --- 3: transaction-number notes ------------------------------------------

test("3: staff note a bKash transaction number; it is stored and visible to the owner", async () => {
  const staffCookie = await loginAs("staff1", "staffpass1");
  const { res, body } = await postJson(
    trxNoteRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/trx-note",
    staffCookie,
    { invoiceId: invTrx, trxNumber: "TRX9TEST123" }
  );
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.trxNumber, "TRX9TEST123");
  assert.equal(body.recordedBy, "staff1");
  const notes = (await db.listBkashTrxNotes()).filter((n) => n.invoiceId === invTrx);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].trxNumber, "TRX9TEST123");
  assert.equal(notes[0].recordedBy, "staff1");
  assert.equal(notes[0].invoiceNumber, "INV-W-TRX");
  assert.equal(notes[0].shopName, "Workflow Shop A");
  // A note never settles or counts: the invoice is untouched.
  assert.equal(await db.paidTotalForInvoice(invTrx), 0);
  assert.equal((await db.listInvoices()).find((i) => i.id === invTrx)?.status, "OPEN");
  const settlementSrc = readFileSync(path.join(process.cwd(), "app", "SettlementBlocks.tsx"), "utf8");
  assert.match(settlementSrc, /bKash transaction number/, "dashboard has the transaction-number box");
  assert.match(settlementSrc, /Noted transaction numbers/, "dashboard lists the noted numbers");
  assert.match(settlementSrc, /This is a note only: it/, "the box says plainly a note never marks anything paid");
});

test("3: transaction-note guards — anon 401, empty number 400, unknown invoice 404", async () => {
  const anon = await postJson(
    trxNoteRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/trx-note",
    null,
    { invoiceId: invTrx, trxNumber: "TRX1" }
  );
  assert.equal(anon.res.status, 401);
  const staffCookie = await loginAs("staff1", "staffpass1");
  const empty = await postJson(
    trxNoteRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/trx-note",
    staffCookie,
    { invoiceId: invTrx, trxNumber: "   " }
  );
  assert.equal(empty.res.status, 400);
  const missing = await postJson(
    trxNoteRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/trx-note",
    staffCookie,
    { invoiceId: 999999, trxNumber: "TRX1" }
  );
  assert.equal(missing.res.status, 404);
});

// --- Live-call demo labelling (portal audit) -------------------------------

test("demo label: the browser voice call says it is a demo, not a phone call", () => {
  const liveSrc = readFileSync(path.join(process.cwd(), "app", "LiveCall.tsx"), "utf8");
  assert.match(liveSrc, /Practice conversation/, "panel heading is practice, not a live call");
  assert.match(liveSrc, /Bangla browser conversation/, "the transport label also applies during an offline typed turn");
  assert.match(liveSrc, /Start the practice conversation/, "the start button says practice");
  assert.doesNotMatch(liveSrc, /Live voice call/, "no 'live voice call' badge left");
  // v0.25.0: the browser conversation lives on Follow-up · Practice.
  const pageSrc = readFileSync(path.join(process.cwd(), "app", "dashboard", "practice", "page.tsx"), "utf8");
  assert.doesNotMatch(pageSrc, /It calls/, "section heading no longer reads as if the site places calls");
  assert.match(pageSrc, /Practise a conversation/, "heading is a practice, not a call");
  // v0.16.0, P2 batch, audit J-P2-04: the demo disclaimer lives in
  // exactly ONE place — the queue page's AI-demo section note. The
  // LiveCall panel used to repeat the same sentence in its amber box;
  // that repeat is gone, so the sentence must appear once across
  // both files, in the page.
  assert.match(pageSrc, /Practice — browser only, not a phone call/, "page copy says demo");
  assert.doesNotMatch(liveSrc, /Practice — browser only, not a phone call/, "the panel no longer repeats the disclaimer");
});
