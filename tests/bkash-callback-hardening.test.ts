// bKash callback/status hardening (v0.19.0, C8). Same tmpdir-DB +
// handler-direct pattern as tests/bkash-reservations.test.ts:
// handlers called directly with Request objects, bKash fetch stubbed,
// no network, no server.
//
// What this file proves that the earlier files do not:
// - POST callback validation: missing paymentID is 400, an unknown
//   (forged) paymentID is 404, and neither moves any money.
// - The callback the way bKash REALLY sends it: a browser GET
//   redirect `?paymentID=…&status=success|failure|cancel`. GET
//   success verifies and settles exactly like POST; GET cancel /
//   failure fails the attempt WITHOUT calling bKash at all (no money
//   moved, nothing to execute) and shows a plain-language page.
// - Duplicate callbacks are a no-op: POST twice, or GET after POST,
//   records exactly one payment and never settles twice.
// - Amount/paymentID validation at the query: a Completed query for
//   the wrong amount, or answering for a different paymentID, settles
//   nothing. Execute saying Completed while the query says Failed
//   also settles nothing — the query, never execute, decides.
// - Status polling guards: missing/unknown attemptId, and the
//   staff-only read.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("audit_c_bkash_callback", {disposable:true});

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.MEDIA_STREAM_URL;
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const retailerBkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");
const bkashStatusRoute = await import("../app/api/payments/bkash/status/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
void bossId;

const shopCb = await db.createShop("BkashCb Shop", "01710000088", 50000);
const invMissing = await db.createInvoice(shopCb, "INV-CB-MISS", 20000, "2026-12-20");
const invUnknown = await db.createInvoice(shopCb, "INV-CB-UNK", 20000, "2026-12-20");
const invForm = await db.createInvoice(shopCb, "INV-CB-FORM", 20000, "2026-12-20");
const invQueryParam = await db.createInvoice(shopCb, "INV-CB-QP", 20000, "2026-12-20");
const invDup = await db.createInvoice(shopCb, "INV-CB-DUP", 20000, "2026-12-20");
const invAmount = await db.createInvoice(shopCb, "INV-CB-AMT", 20000, "2026-12-20");
const invWrongId = await db.createInvoice(shopCb, "INV-CB-WID", 20000, "2026-12-20");
const invExecOnly = await db.createInvoice(shopCb, "INV-CB-EXEC", 20000, "2026-12-20");
const invGetOk = await db.createInvoice(shopCb, "INV-CB-GET", 20000, "2026-12-20");
const invGetCancel = await db.createInvoice(shopCb, "INV-CB-CXL", 20000, "2026-12-20");
const invGetFail = await db.createInvoice(shopCb, "INV-CB-FAIL", 20000, "2026-12-20");
const invChain = await db.createInvoice(shopCb, "INV-CB-CHAIN", 20000, "2026-12-20");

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

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}

async function retailerCookieForShop(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId);
  const sessionToken = await retailerLinks.createRetailerSessionToken(shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
}

// --- bKash fetch stub -----------------------------------------------------
// mode.query drives the /payment/status answer; paymentID "attempt"
// means "the attempt's own paymentID", any other string is returned
// verbatim, null omits the field. Execute ALWAYS reports Completed,
// so only the query can settle anything. `calls` records every
// bKash URL hit, so tests can prove a path made no bKash call at all.
type StubMode = {
  query?: { status?: string; amount?: string; currency?: string | null; trxID?: string; paymentID?: string | null };
};
let mode: StubMode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
let createCount = 0;
let calls: string[] = [];
async function stubBkashFetch() {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    calls.push(u);
    const body = typeof init?.body === "string" ? init.body : "";
    const parsed = JSON.parse(body || "{}") as { paymentID?: string; amount?: string };
    const attempt = parsed.paymentID ? await db.getPaymentAttemptByBkashId(parsed.paymentID) : null;
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 };
    } else if (u.includes("/checkout/create")) {
      createCount++;
      json = {
        paymentID: `TR-CB-${String(createCount).padStart(3, "0")}`,
        bkashURL: "https://sandbox.payment.bkash.com/?paymentId=x",
        statusCode: "0000",
        statusMessage: "Successful",
      };
    } else if (u.includes("/checkout/execute")) {
      json = {
        paymentID: parsed.paymentID ?? "",
        transactionStatus: "Completed",
        amount: String(attempt?.amount ?? 0),
        trxID: "TRX-EXECUTE-ONLY",
        currency: "BDT",
      };
    } else if (u.includes("/payment/status")) {
      const q = mode.query ?? { status: "Completed", amount: "attempt", currency: "BDT" };
      const amount = q.amount === "attempt" ? String(attempt?.amount ?? 0) : q.amount;
      json = { paymentID: parsed.paymentID ?? "" };
      if (q.status !== undefined) json.transactionStatus = q.status;
      if (amount !== undefined) json.amount = amount;
      json.trxID = q.trxID ?? `TRX-${parsed.paymentID}`;
      if (q.currency !== null) json.currency = q.currency ?? "BDT";
      if (q.paymentID === undefined || q.paymentID === "attempt") {
        json.paymentID = parsed.paymentID ?? "";
      } else if (q.paymentID !== null) {
        json.paymentID = q.paymentID;
      }
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

/** Build an open attempt directly (the create route is covered by
 *  tests/bkash-reservations.test.ts; here the callback is the unit
 *  under test). Returns the attempt id and its bKash paymentID. */
async function makeAttempt(invoiceId: number, amount: number, paymentID: string) {
  const attempt = await db.createPaymentAttempt(invoiceId, amount);
  await db.updatePaymentAttempt(attempt.id, { bkash_payment_id: paymentID, status: "created" });
  return { attemptId: attempt.id, paymentID };
}

async function firePostCallback(paymentID: string) {
  const res = await (bkashCallbackRoute.POST as (req: Request) => Promise<Response>)(
    new Request("http://localhost/api/payments/bkash/callback", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentID }),
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

async function firePostCallbackForm(paymentID: string) {
  const res = await (bkashCallbackRoute.POST as (req: Request) => Promise<Response>)(
    new Request("http://localhost/api/payments/bkash/callback", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `paymentID=${encodeURIComponent(paymentID)}`,
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

async function firePostCallbackQueryParam(paymentID: string) {
  const res = await (bkashCallbackRoute.POST as (req: Request) => Promise<Response>)(
    new Request(`http://localhost/api/payments/bkash/callback?paymentID=${encodeURIComponent(paymentID)}`, withCsrf( {
      method: "POST",
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

async function fireGetCallback(paymentID: string, status?: string) {
  const qs = status === undefined ? `paymentID=${encodeURIComponent(paymentID)}` : `paymentID=${encodeURIComponent(paymentID)}&status=${status}`;
  const res = await (bkashCallbackRoute.GET as (req: Request) => Promise<Response>)(
    new Request(`http://localhost/api/payments/bkash/callback?${qs}`)
  );
  return { res, text: await res.text() };
}

// --- POST validation ------------------------------------------------------

test("C8 POST callback with no paymentID is 400 and moves no money", async () => {
  const restore = await stubBkashFetch();
  try {
    const res = await (bkashCallbackRoute.POST as (req: Request) => Promise<Response>)(
      new Request("http://localhost/api/payments/bkash/callback", withCsrf( {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }))
    );
    assert.equal(res.status, 400);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.ok, false);
    assert.match(String(body.error), /paymentID is required/);
    assert.equal(await db.paidTotalForInvoice(invMissing), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invMissing).length, 0);
  } finally {
    restore();
  }
});

test("C8 POST callback with an unknown (forged) paymentID is 404 and moves no money", async () => {
  const restore = await stubBkashFetch();
  try {
    const { res, body } = await firePostCallback("TR-FORGED-000");
    assert.equal(res.status, 404);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /unknown paymentID/);
    assert.equal(await db.paidTotalForInvoice(invUnknown), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invUnknown).length, 0);
  } finally {
    restore();
  }
});

test("C8 POST callback accepts a form-encoded body", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const { attemptId, paymentID } = await makeAttempt(invForm, 20000, "TR-CB-FORM");
    const { res, body } = await firePostCallbackForm(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.settled, true, "20000 of 20000 settles the invoice in full");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invForm), 20000);
    assert.equal((await db.listInvoices()).find((i) => i.id === invForm)?.status, "SETTLED");
  } finally {
    restore();
  }
});

test("C8 POST callback accepts paymentID as a query param", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const { attemptId, paymentID } = await makeAttempt(invQueryParam, 8000, "TR-CB-QP");
    const { res, body } = await firePostCallbackQueryParam(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.settled, false, "8000 of 20000 is a partial success");
    assert.equal(body.remaining, 12000);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invQueryParam), 8000);
  } finally {
    restore();
  }
});

// --- duplicate callbacks --------------------------------------------------

test("C8 duplicate POST callback is a no-op: one payment row, paid total unchanged", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const { attemptId, paymentID } = await makeAttempt(invDup, 20000, "TR-CB-DUP");
    const first = await firePostCallback(paymentID);
    assert.equal(first.res.status, 200);
    assert.equal(first.body.ok, true);
    const second = await firePostCallback(paymentID);
    assert.equal(second.res.status, 200);
    assert.equal(second.body.ok, true);
    assert.equal(second.body.alreadyVerified, true);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invDup).length, 1, "exactly one payment row");
    assert.equal(await db.paidTotalForInvoice(invDup), 20000, "paid total is the amount once, not twice");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
  } finally {
    restore();
  }
});

// --- query validation: amount / paymentID / execute vs query ---------------

test("C8 query Completed for the wrong amount settles nothing", async () => {
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await makeAttempt(invAmount, 20000, "TR-CB-AMT");
    // bKash says Completed — but for 15000, not the attempted 20000.
    mode = { query: { status: "Completed", amount: "15000", currency: "BDT" } };
    const { res, body } = await firePostCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /15,000|expected ৳20,000/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(await db.paidTotalForInvoice(invAmount), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invAmount).length, 0);
  } finally {
    restore();
  }
});

test("C8 query Completed for a different paymentID settles nothing", async () => {
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await makeAttempt(invWrongId, 20000, "TR-CB-WID");
    // Everything matches except the paymentID the query answers for.
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT", paymentID: "TR-OTHER-999" } };
    const { res, body } = await firePostCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /different payment/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(await db.paidTotalForInvoice(invWrongId), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invWrongId).length, 0);
  } finally {
    restore();
  }
});

test("C8 execute Completed but query Failed settles nothing — the query decides", async () => {
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await makeAttempt(invExecOnly, 20000, "TR-CB-EXEC");
    // The stub's execute ALWAYS answers Completed (with its own
    // TRX-EXECUTE-ONLY); only the query may settle.
    mode = { query: { status: "Failed", amount: "attempt", currency: "BDT" } };
    const { res, body } = await firePostCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /Failed/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(await db.paidTotalForInvoice(invExecOnly), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invExecOnly).length, 0);
  } finally {
    restore();
  }
});

// --- GET redirect: the way bKash really calls back -------------------------

test("C8 GET redirect ?paymentID&status=success verifies and settles like POST", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const { attemptId, paymentID } = await makeAttempt(invGetOk, 20000, "TR-CB-GET");
    const { res, text } = await fireGetCallback(paymentID, "success");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/html/);
    assert.match(text, /bKash confirmed the payment/); // v0.26.0 wording: confirmation comes from bKash
    assert.match(text, /INV-CB-GET/);
    assert.match(text, /settled in full/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invGetOk), 20000);
    assert.equal((await db.listInvoices()).find((i) => i.id === invGetOk)?.status, "SETTLED");
    // Refreshing the redirect (a duplicate GET) records nothing twice.
    const again = await fireGetCallback(paymentID, "success");
    assert.equal(again.res.status, 200);
    assert.match(again.text, /already recorded/);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invGetOk).length, 1);
    assert.equal(await db.paidTotalForInvoice(invGetOk), 20000);
  } finally {
    restore();
  }
});

test("C8 GET redirect ?status=cancel fails the attempt (retry unlocked) and makes NO bKash call", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const { attemptId, paymentID } = await makeAttempt(invGetCancel, 20000, "TR-CB-CXL");
    calls = [];
    const { res, text } = await fireGetCallback(paymentID, "cancel");
    assert.equal(res.status, 200);
    assert.match(text, /Payment did not go through/);
    assert.match(text, /try paying again/);
    assert.doesNotMatch(text, /No money was taken/);
    assert.equal(calls.length, 0, "a cancel needs no grant, execute or query — no allocation posted");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed", "failed releases the reservation; owner re-check can still recover it");
    assert.equal(await db.paidTotalForInvoice(invGetCancel), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invGetCancel).length, 0);
  } finally {
    restore();
  }
});

test("C8 GET redirect ?status=failure fails the attempt (retry unlocked) and makes NO bKash call", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const { attemptId, paymentID } = await makeAttempt(invGetFail, 20000, "TR-CB-FAIL");
    calls = [];
    const { res, text } = await fireGetCallback(paymentID, "failure");
    assert.equal(res.status, 200);
    assert.match(text, /Payment did not go through/);
    assert.doesNotMatch(text, /No money was taken/);
    assert.equal(calls.length, 0, "a failure at bKash's page needs no grant, execute or query");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed", "failed releases the reservation; owner re-check can still recover it");
    assert.equal(await db.paidTotalForInvoice(invGetFail), 0);
  } finally {
    restore();
  }
});

test("C8 GET redirect with an unknown paymentID is 404 and moves no money", async () => {
  const restore = await stubBkashFetch();
  try {
    const { res, text } = await fireGetCallback("TR-FORGED-001", "success");
    assert.equal(res.status, 404);
    assert.match(text, /Payment not found/);
    assert.equal(await db.paidTotalForInvoice(invUnknown), 0, "a forged redirect moves no money");
  } finally {
    restore();
  }
});

test("C8 GET redirect with no paymentID is a 400 page", async () => {
  const restore = await stubBkashFetch();
  try {
    const res = await (bkashCallbackRoute.GET as (req: Request) => Promise<Response>)(
      new Request("http://localhost/api/payments/bkash/callback?status=success")
    );
    assert.equal(res.status, 400);
    assert.match(await res.text(), /Payment reference missing/);
  } finally {
    restore();
  }
});

// --- full chain: retailer create (stubbed bKash) -> GET redirect -----------

test("C8 create through the retailer route, then the GET redirect, settles", async () => {
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const cookie = await retailerCookieForShop(shopCb);
    const createdRes = await (retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>)(
      reqWithCookie("http://localhost/api/retailer/payments/bkash/create", cookie, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId: invChain, amount: 20000 }),
      })
    );
    assert.equal(createdRes.status, 200);
    const created = (await createdRes.json()) as Record<string, unknown>;
    const attemptId = created.attemptId as number;
    assert.ok(attemptId);
    assert.match(String(created.bkashURL), /sandbox\.payment\.bkash\.com/);
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    assert.ok(paymentID, "the attempt carries the bKash paymentID");
    // The retailer's browser is redirected back by bKash — GET.
    const { res, text } = await fireGetCallback(paymentID, "success");
    assert.equal(res.status, 200);
    assert.match(text, /bKash confirmed the payment/); // v0.26.0 wording: confirmation comes from bKash
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invChain), 20000);
    assert.equal((await db.listInvoices()).find((i) => i.id === invChain)?.status, "SETTLED");
  } finally {
    restore();
  }
});

// --- status polling ---------------------------------------------------------

test("C8 status: missing attemptId is 400, unknown attemptId is 404", async () => {
  const boss = await bossSession();
  const anon = await (bkashStatusRoute.GET as (req: Request) => Promise<Response>)(
    new Request("http://localhost/api/payments/bkash/status")
  );
  assert.equal(anon.status, 401, "anonymous is 401 before the 400 is even reached");
  const missing = await (bkashStatusRoute.GET as (req: Request) => Promise<Response>)(
    reqWithCookie("http://localhost/api/payments/bkash/status", boss)
  );
  assert.equal(missing.status, 400);
  const unknown = await (bkashStatusRoute.GET as (req: Request) => Promise<Response>)(
    reqWithCookie("http://localhost/api/payments/bkash/status?attemptId=999999", boss)
  );
  assert.equal(unknown.status, 404);
});

test("C8 status: the owning staff sees the attempt, anonymous gets 401", async () => {
  const boss = await bossSession();
  const attempt = await db.createPaymentAttempt(invGetOk, 20000);
  await db.updatePaymentAttempt(attempt.id, { bkash_payment_id: "TR-CB-STATUS", status: "created" });
  const res = await (bkashStatusRoute.GET as (req: Request) => Promise<Response>)(
    reqWithCookie(`http://localhost/api/payments/bkash/status?attemptId=${attempt.id}`, boss)
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { attempt: Record<string, unknown> };
  assert.equal(body.attempt.id, attempt.id);
  assert.equal(body.attempt.bkash_payment_id, "TR-CB-STATUS");
  assert.equal(body.attempt.status, "created");
  const anon = await (bkashStatusRoute.GET as (req: Request) => Promise<Response>)(
    new Request(`http://localhost/api/payments/bkash/status?attemptId=${attempt.id}`)
  );
  assert.equal(anon.status, 401);
});
