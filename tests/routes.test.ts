import {grantSharedCapacity} from "./test-helpers.ts";
// Route-level tests (v0.10.0, item E): promises 409/201 + options,
// bKash create/callback with stubbed fetch, receipt verify, call
// outbound guards, and the auth gaps auth.test.ts does not cover
// (401 on the staff-guarded bKash/outbound routes — login success/
// failure and the users role gate already live in tests/auth.test.ts
// and are not duplicated here). Handlers are called directly with
// Request objects (auth-hooks maps "next/server" + "@/"), on a
// throwaway DB — no network, no server, nothing touches the shipped
// database. Every stubbed fetch is restored in a finally block.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Fixture dates are relative to the upcoming Saturday (Dhaka), not
// hardcoded: these tests were written against Sat 2026-12-12 and the
// promise fixtures expired the next day. Offsets preserve the exact
// weekday/week relationships (D(0)=Saturday, D(2)=next Monday).
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const _today = dhakaTodayISO();
const BASE = addDaysISO(_today, (6 - new Date(_today + "T00:00:00Z").getUTCDay() + 7) % 7);
const D = (offset: number) => addDaysISO(BASE, offset);

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("routes", {disposable:true});

// Call-hours window wide open (real time in Dhaka may be outside
// 09:00–20:00 when the suite runs); the outside-hours test narrows it.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
// bKash creds present for the create/callback tests — fetch is stubbed,
// so no real bKash call is ever made.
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
const promisesRoute = await import("../app/api/promises/route.ts");
const retailerBkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");
const verifyRoute = await import("../app/api/receipts/verify/route.ts");
const outboundRoute = await import("../app/api/call/outbound/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_PHONE_NUMBER;
  delete process.env.MEDIA_STREAM_URL;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

// Users: "admin" is still on changeme (the forced-change fixture);
// "boss" is a second admin whose password is already changed, so the
// staff-guarded route tests never depend on the change-password flow.
// "boss2" is the distributor-2 admin (v0.11.16, tenant isolation): the
// cross-distributor fixtures below log in as the distributor that owns
// the invoice — a distributor-1 session must NOT see distributor 2's
// invoices at all.
const adminId = await db.createUser("admin", auth.hashPassword("changeme"), "admin");
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const boss2Id = await db.createUser("boss2", auth.hashPassword("boss2pass1"), "admin", 2);
await db.setUserPassword(boss2Id, auth.hashPassword("boss2pass1"), new Date().toISOString());
void adminId;

// Two distributors, one retailer (same phone 01710000002), cap ৳50,000.
// Distributor 1 already locked ৳30,000, so the shared room is ৳20,000.
// v0.11.0, Phase 3 item 3e: getDb() already ensures distributors 1
// and 2 exist (same ids and names), so these inserts tolerate them.
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["DueMate sample distributor"]);
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT DO NOTHING", ["Sample Distributor 2"]);
const shopA = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders", "01710000002", 50000, 1])).rows[0].id
);
const shopB = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders (Distributor 2)", "01710000002", 50000, 2])).rows[0].id
);
await grantSharedCapacity(shopA,shopB);
const invA = await db.createInvoice(shopA, "INV-221", 30000, D(0));
const invB = await db.createInvoice(shopB, "INV-225", 30000, D(0));
await db.createPromise(invA, 30000, D(0)); // shared locked = 30000
// A second retailer with a fresh cap and an invoice smaller than the
// room — the suggestedAmount-cap case (room 50000, invoice 8000).
const shopS = await db.createShop("Sara Store", "01710000003", 50000);
const invS = await db.createInvoice(shopS, "INV-226", 8000, D(8));
// bKash invoices (a separate retailer, so callbacks never touch the
// Promise Lock fixtures above).
const shopBk = await db.createShop("bKash Shop", "01710000009", 50000);
const invBk1 = await db.createInvoice(shopBk, "INV-B1", 20000, D(8));
const invBk2 = await db.createInvoice(shopBk, "INV-B2", 20000, D(8));
const invBk3 = await db.createInvoice(shopBk, "INV-B3", 20000, D(8));
// Call shops: one callable, one do-not-call.
const shopOk = await db.createShop("Call Shop", "01710000001", 50000);
const invOk = await db.createInvoice(shopOk, "INV-T1", 10000, D(8));
await db.setPermission(shopOk, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny (Phase 2 item 2d): the callable fixture grants explicitly — retailer channel, since v0.19.0 strict consent
const shopBlocked = await db.createShop("Blocked Shop", "01710000004", 50000);
const invBlocked = await db.createInvoice(shopBlocked, "INV-T2", 5000, D(8));
await db.setPermission(shopBlocked, false);
// A kept promise mints the receipt the verify tests check.
// Its own bill: a paid one has nothing left to call about.
const invReceipt = await db.createInvoice(await db.createShop("Receipt Shop", "01710000012", 50000), "INV-T3", 10000, D(8));
const receiptPromise = await db.createPromise(invReceipt, 10000, D(-2));
await db.recordPayment(invReceipt, 10000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
const { receiptCode } = await db.closePromise(receiptPromise, "KEPT");
assert.ok(receiptCode, "fixture receipt must exist");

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

async function loginAs(username: string, password: string) {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body, cookie: cookieOf(res) };
}

/** A staff session for the route tests. This is fixture setup, not login
 *  coverage — the login/role-gate cases live in tests/auth.test.ts. */
async function bossSession(): Promise<string> {
  const { res, cookie } = await loginAs("boss", "bosspass1");
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  assert.ok(cookie, "fixture login must set a session cookie");
  return cookie;
}
/** The distributor-2 admin's session (v0.11.16, tenant isolation). */
async function boss2Session(): Promise<string> {
  const { res, cookie } = await loginAs("boss2", "boss2pass1");
  assert.equal(res.status, 200, "fixture login as boss2 must succeed");
  assert.ok(cookie, "fixture login must set a session cookie");
  return cookie;
}
/** A retailer session cookie for a shop, via the real link flow
 *  (v0.11.7: bKash checkouts start from the retailer session, not a
 *  staff session). */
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

// --- fetch stubs ----------------------------------------------------------

// bKash stub: grant/create/execute/query by URL path. Each create returns
// a fresh paymentID so attempts never collide; the query result is driven
// by the mutable bkashQuery, so one stub serves the Completed, Failed and
// wrong-amount cases. Execute and query answer DIFFERENTLY on purpose
// (v0.11.0, Phase 1 item 1d): execute reports a non-Completed status
// with a wrong amount and a different trxID, so a test can only pass
// when the callback settles on the QUERY response alone — a callback
// that fell back to execute fields would settle the wrong amount or
// fail outright.
let bkashQuery: { status: string; amount: string; currency?: string; trxID?: string } = { status: "Completed", amount: "15000" };
let bkashCreateCount = 0;
let bkashFetchCalls: { url: string; body: string }[] = [];
function stubBkashFetch() {
  const prev = globalThis.fetch;
  bkashFetchCalls = [];
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    bkashFetchCalls.push({ url: u, body });
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 };
    } else if (u.includes("/checkout/create")) {
      bkashCreateCount++;
      const paymentID = `TR-TEST-${String(bkashCreateCount).padStart(3, "0")}`;
      json = { paymentID, bkashURL: `https://sandbox.bka.sh/checkout/${paymentID}`, statusCode: "0000", statusMessage: "Successful" };
    } else if (u.includes("/checkout/execute")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      // Deliberately NOT the query's answer: Initiated, wrong amount,
      // execute-only trxID. The callback must ignore all of this.
      json = { paymentID: parsed.paymentID ?? "", transactionStatus: "Initiated", amount: "1", trxID: "TRX-EXECUTE-ONLY", currency: "BDT" };
    } else if (u.includes("/payment/status")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = {
        paymentID: parsed.paymentID ?? "",
        transactionStatus: bkashQuery.status,
        amount: bkashQuery.amount,
        trxID: bkashQuery.trxID ?? `TRX-${parsed.paymentID}`,
        currency: bkashQuery.currency ?? "BDT",
      };
      // A query that omits transactionStatus is simulated by deleting
      // the key: bkashQuery.status === "" means "no such field".
      if (bkashQuery.status === "") delete json.transactionStatus;
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

function stubTwilioFetch(sid: string) {
  const prev = globalThis.fetch;
  const calls: { url: string; body: string }[] = [];
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    // Twilio gets a URLSearchParams body, not a string — String() serialises it.
    const body = init?.body != null ? String(init.body) : "";
    calls.push({ url: u, body });
    return new Response(JSON.stringify({ sid, status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

function blockFetch() {
  const prev = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    throw new Error("fetch must not be called here");
  }) as typeof fetch;
  return { count: () => n, restore: () => { globalThis.fetch = prev; } };
}

function setTwilioCreds() {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
}

function clearTwilioCreds() {
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_PHONE_NUMBER;
}

// --- promises -------------------------------------------------------------

test("promises GET: second distributor sees the shared room, names in labels, no cap numbers", async () => {
  const cookie = await boss2Session();
  const res = await promisesRoute.GET(
    reqWithCookie(`http://localhost/api/promises?invoiceId=${invB}`, cookie)
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    invoiceId: number;
    options: { label: string; amount?: number; needsAmount?: boolean }[];
  };
  assert.equal(body.invoiceId, invB);
  // v0.11.16, review P1 item 2: the response carries no suggestedAmount
  // at all — the shared room is never a number in a distributor-visible
  // response. The offers are the only numbers, and they are amounts to
  // pay, never the room.
  assert.equal("suggestedAmount" in body, false, "no suggestedAmount in the response");
  assert.deepEqual(body.options, [], "staff cannot probe capacity through offers");
  const blob = JSON.stringify(body);
  assert.doesNotMatch(blob, /50000/, "cap number must not appear");
  assert.doesNotMatch(blob, /30000/, "locked total must not appear");
  assert.doesNotMatch(blob, /20000/, "remaining room must not appear");
});

test("promises GET: no suggestedAmount when the room is larger than the invoice", async () => {
  const cookie = await bossSession();
  const res = await promisesRoute.GET(
    reqWithCookie(`http://localhost/api/promises?invoiceId=${invS}`, cookie)
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    options: { label: string; amount?: number; needsAmount?: boolean }[];
  };
  // Room is 50000, invoice is 8000 — and no suggestion number is
  // returned at all (v0.11.16, review P1 item 2).
  assert.equal("suggestedAmount" in body, false, "no suggestedAmount in the response");
  assert.deepEqual(body.options, []);
});

test("promises POST 201: records a proposal awaiting the retailer, returns options, no suggestedAmount", async () => {
  // v0.24.0 (Promise Lock): staff record a proposal; the commitment is
  // locked only by the retailer's own confirmation.
  const cookie = await bossSession();
  const { res, body } = await postJson(
    promisesRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises",
    cookie,
    { invoiceId: invS, amount: 5000, promisedDate: D(8) }
  );
  assert.equal(res.status, 201);
  assert.equal(body.allowed, true);
  assert.equal(body.state, "awaiting_retailer");
  assert.equal(typeof body.proposalId, "number");
  assert.equal("suggestedAmount" in body, false, "no suggestedAmount in the response");
  assert.deepEqual(body.options, []);
  assert.equal(await db.lockedTotalForShop(shopS, D(8)), 0, "nothing is locked by staff");
  const { decideProposalAsRetailer } = await import("../lib/commitments.ts");
  const confirmed = await decideProposalAsRetailer(shopS, Number(body.proposalId), "confirm", "retailer-link");
  assert.equal(confirmed.status, 201);
  assert.equal(await db.lockedTotalForShop(shopS, D(8)), 5000, "the retailer's confirmation locks it");
  assert.ok(
    (await db.listPromises()).some((p) => p.id === confirmed.promiseId && p.invoice_id === invS && p.amount === 5000)
  );
});
test("promises POST 409: over the shared cap, generic next step, no numbers", async () => {
  const cookie = await boss2Session();
  const { res, body } = await postJson(
    promisesRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises",
    cookie,
    { invoiceId: invB, amount: 25000, promisedDate: D(0) }
  );
  assert.equal(res.status, 409);
  assert.equal(body.error, "Exceeds the retailer's weekly cap");
  assert.equal(body.allowed, false);
  assert.equal("suggestedAmount" in body, false, "no suggestedAmount in the response");
  assert.equal(typeof body.nextStep, "string", "a generic next step is offered");
  assert.doesNotMatch(String(body.nextStep), /\d/, "the next step carries no number");
  assert.deepEqual(body.options, []);
  for (const o of body.options as { label: string }[]) {
    assert.match(o.label, /\(Sample Distributor 2\)$/);
  }
  const blob = JSON.stringify(body);
  assert.doesNotMatch(blob, /50000/, "cap number must not appear");
  assert.doesNotMatch(blob, /30000/, "locked total must not appear");
  assert.doesNotMatch(blob, /20000/, "remaining room must not appear");
  assert.equal(await db.lockedTotalForShop(shopB, D(0)), 30000, "the blocked promise locked nothing");
});

test("promises POST 400: a promise above the outstanding balance is refused", async () => {
  const cookie = await bossSession();
  const { res, body } = await postJson(
    promisesRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises",
    cookie,
    { invoiceId: invS, amount: 99999, promisedDate: D(8) }
  );
  assert.equal(res.status, 400);
  assert.match(String(body.error), /exceeds the outstanding balance/);
  assert.equal(await db.lockedTotalForShop(shopS, D(8)), 5000, "the refused promise locked nothing");
});

test("promises GET: unknown invoice is 404", async () => {
  const cookie = await bossSession();
  const res = await promisesRoute.GET(
    reqWithCookie("http://localhost/api/promises?invoiceId=99999", cookie)
  );
  assert.equal(res.status, 404);
  assert.equal(((await res.json()) as Record<string, unknown>).error, "invoice not found");
});

// --- bKash ----------------------------------------------------------------

test("bKash create without a retailer session is 401 (v0.11.7: the retailer starts it)", async () => {
  const { res, body } = await postJson(
    retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/payments/bkash/create",
    null,
    { invoiceId: invBk1, amount: 15000 }
  );
  assert.equal(res.status, 401);
  assert.match(String(body.error), /retailer link/);
});

test("bKash create without credentials is a clean 503, not a crash", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  process.env.BKASH_SANDBOX = "false"; // live mode still requires env credentials
  try {
    const { res, body } = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invBk1, amount: 15000 }
    );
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

let bkashPaymentId1 = "";
let bkashAttemptId1 = 0;

test("bKash create returns bkashURL and stores the attempt", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  bkashQuery = { status: "Completed", amount: "15000" };
  const restore = await stubBkashFetch();
  try {
    const { res, body } = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invBk1, amount: 15000 }
    );
    assert.equal(res.status, 200);
    assert.match(String(body.bkashURL), /sandbox\.bka\.sh\/checkout\//);
    assert.equal(body.sandbox, true);
    assert.equal(typeof body.attemptId, "number");
    bkashAttemptId1 = body.attemptId as number;
    const attempt = await db.getPaymentAttempt(bkashAttemptId1);
    assert.ok(attempt, "attempt row stored");
    assert.equal(attempt.status, "created");
    assert.ok(attempt.bkash_payment_id?.startsWith("TR-TEST-"), "bKash paymentID stored");
    bkashPaymentId1 = attempt.bkash_payment_id;
    assert.equal(bkashFetchCalls.length, 2, "grant + create, nothing else");
  } finally {
    restore();
  }
});

test("bKash callback with a Completed query records a partial payment and leaves the invoice OPEN (v0.11.1)", async () => {
  bkashQuery = { status: "Completed", amount: "15000" };
  const restore = await stubBkashFetch();
  try {
    const { res, body } = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID: bkashPaymentId1 }
    );
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.settled, false, "a ৳15,000 payment on a ৳20,000 invoice is a success, not a settle");
    assert.equal(body.remaining, 5000);
    assert.equal(body.invoiceStatus, "OPEN");
    assert.equal((await db.getPaymentAttempt(bkashAttemptId1))?.status, "verified");
    assert.equal(
      (await db.listInvoices()).find((i) => i.id === invBk1)?.status,
      "OPEN",
      "a partial payment must not settle the invoice"
    );
    assert.equal(await db.paidTotalForInvoice(invBk1), 15000);
    assert.equal(
      (await db.listPayments()).filter((p) => p.invoice_id === invBk1).length,
      1,
      "exactly one payment recorded"
    );
  } finally {
    restore();
  }
});

test("bKash duplicate callback does not double-settle", async () => {
  const restore = await stubBkashFetch();
  try {
    const { res, body } = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID: bkashPaymentId1 }
    );
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.alreadyVerified, true);
    assert.equal(bkashFetchCalls.length, 0, "already-verified short-circuits before any bKash call");
    assert.equal(await db.paidTotalForInvoice(invBk1), 15000, "no second payment recorded");
    assert.equal(
      (await db.listPayments()).filter((p) => p.invoice_id === invBk1).length,
      1
    );
  } finally {
    restore();
  }
});

test("bKash partial then rest settles: 15000 of 20000 leaves OPEN, the last 5000 settles", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  const invP = await db.createInvoice(shopBk, "INV-BP", 20000, D(8));
  bkashQuery = { status: "Completed", amount: "15000" };
  const restore = await stubBkashFetch();
  try {
    // First installment: 15000 of 20000.
    const first = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invP, amount: 15000 }
    );
    assert.equal(first.res.status, 200);
    const paymentID1 = (await db.getPaymentAttempt(first.body.attemptId as number))?.bkash_payment_id ?? "";
    assert.ok(paymentID1);
    const cb1 = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID: paymentID1 }
    );
    assert.equal(cb1.res.status, 200);
    assert.equal(cb1.body.ok, true);
    assert.equal(cb1.body.settled, false, "first installment records but does not settle");
    assert.equal(cb1.body.remaining, 5000);
    assert.equal(cb1.body.invoiceStatus, "OPEN");
    assert.equal((await db.listInvoices()).find((i) => i.id === invP)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invP), 15000);
    // Second installment: the remaining 5000.
    bkashQuery = { status: "Completed", amount: "5000" };
    const second = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invP, amount: 5000 }
    );
    assert.equal(second.res.status, 200);
    const paymentID2 = (await db.getPaymentAttempt(second.body.attemptId as number))?.bkash_payment_id ?? "";
    assert.ok(paymentID2);
    const cb2 = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID: paymentID2 }
    );
    assert.equal(cb2.res.status, 200);
    assert.equal(cb2.body.ok, true);
    assert.equal(cb2.body.settled, true, "covering the rest settles");
    assert.equal(cb2.body.remaining, 0);
    assert.equal(cb2.body.invoiceStatus, "SETTLED");
    assert.equal((await db.listInvoices()).find((i) => i.id === invP)?.status, "SETTLED");
    assert.equal(await db.paidTotalForInvoice(invP), 20000);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invP).length, 2, "two installments, two rows");
  } finally {
    restore();
  }
});

test("bKash amount above the remaining balance is refused at create and in the atomic settle", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  const invO = await db.createInvoice(shopBk, "INV-BO", 10000, D(8));
  bkashQuery = { status: "Completed", amount: "6000" };
  const restore = await stubBkashFetch();
  try {
    // Partial first: 6000 of 10000 leaves 4000 outstanding.
    const first = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invO, amount: 6000 }
    );
    assert.equal(first.res.status, 200);
    const paymentID1 = (await db.getPaymentAttempt(first.body.attemptId as number))?.bkash_payment_id ?? "";
    const cb1 = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID: paymentID1 }
    );
    assert.equal(cb1.body.settled, false);
    assert.equal(cb1.body.remaining, 4000);
    // The create route refuses 6000 more (only 4000 left).
    const refused = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invO, amount: 6000 }
    );
    assert.equal(refused.res.status, 400);
    assert.match(String(refused.body.error), /exceeds the invoice balance/);
    // The atomic settle refuses it too, even if an attempt is built directly.
    const overAttempt = await db.createPaymentAttempt(invO, 6000);
    await db.updatePaymentAttempt(overAttempt.id, { bkash_payment_id: "TR-BP-OVER", status: "created" });
    const r = await db.settleBkashPaymentAtomic(overAttempt.id, invO, 6000, "TRX-OVER");
    assert.equal(r.settled, false);
    assert.match(String(r.reason), /exceeds the invoice balance/);
    assert.equal(await db.paidTotalForInvoice(invO), 6000, "no second payment recorded");
    assert.equal((await db.listInvoices()).find((i) => i.id === invO)?.status, "OPEN");
  } finally {
    restore();
  }
});

test("bKash duplicate callback on a partial payment records exactly one payment", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  const invD = await db.createInvoice(shopBk, "INV-BD", 20000, D(8));
  bkashQuery = { status: "Completed", amount: "8000" };
  const restore = await stubBkashFetch();
  try {
    const created = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invD, amount: 8000 }
    );
    assert.equal(created.res.status, 200);
    const paymentID = (await db.getPaymentAttempt(created.body.attemptId as number))?.bkash_payment_id ?? "";
    assert.ok(paymentID);
    const first = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID }
    );
    assert.equal(first.res.status, 200);
    assert.equal(first.body.ok, true);
    assert.equal(first.body.settled, false, "8000 of 20000 is a partial success");
    assert.equal(first.body.remaining, 12000);
    const second = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID }
    );
    assert.equal(second.res.status, 200);
    assert.equal(second.body.ok, true);
    assert.equal(second.body.alreadyVerified, true);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invD).length, 1, "one payment row, not two");
    assert.equal(await db.paidTotalForInvoice(invD), 8000);
    assert.equal((await db.listInvoices()).find((i) => i.id === invD)?.status, "OPEN");
  } finally {
    restore();
  }
});

test("bKash callback with a failed query marks the attempt failed and settles nothing", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  bkashQuery = { status: "Completed", amount: "12000" };
  const restore = await stubBkashFetch();
  try {
    const created = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invBk2, amount: 12000 }
    );
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    assert.ok(paymentID);
    bkashQuery = { status: "Failed", amount: "12000" };
    const { res, body } = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID }
    );
    assert.equal(res.status, 200);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /reports the payment as Failed/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(
      (await db.listInvoices()).find((i) => i.id === invBk2)?.status,
      "OPEN",
      "a failed payment settles nothing"
    );
    assert.equal(await db.paidTotalForInvoice(invBk2), 0);
  } finally {
    restore();
  }
});

test("bKash callback with a Completed query for the wrong amount marks failed and settles nothing", async () => {
  const cookie = await retailerCookieForShop(shopBk);
  bkashQuery = { status: "Completed", amount: "12000" };
  const restore = await stubBkashFetch();
  try {
    const created = await postJson(
      retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/retailer/payments/bkash/create",
      cookie,
      { invoiceId: invBk3, amount: 12000 }
    );
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    assert.ok(paymentID);
    bkashQuery = { status: "Completed", amount: "9999" };
    const { res, body } = await postJson(
      bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/bkash/callback",
      null,
      { paymentID }
    );
    assert.equal(res.status, 200);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /expected ৳12,000/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(
      (await db.listInvoices()).find((i) => i.id === invBk3)?.status,
      "OPEN"
    );
    assert.equal(await db.paidTotalForInvoice(invBk3), 0);
  } finally {
    restore();
  }
});

test("bKash callback with a forged paymentID settles nothing; missing paymentID is 400", async () => {
  const forged = await postJson(
    bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/callback",
    null,
    { paymentID: "TR-FAKE-999" }
  );
  assert.equal(forged.res.status, 404);
  assert.equal(forged.body.ok, false);
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invBk2)?.status,
    "OPEN"
  );
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invBk3)?.status,
    "OPEN"
  );
  assert.equal(await db.paidTotalForInvoice(invBk2), 0);
  assert.equal(await db.paidTotalForInvoice(invBk3), 0);
  const missing = await postJson(
    bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/callback",
    null,
    {}
  );
  assert.equal(missing.res.status, 400);
});

// --- receipts -------------------------------------------------------------

test("receipts verify: a real receipt code is valid with its facts", async () => {
  const res = await verifyRoute.GET(
    new Request(`http://localhost/api/receipts/verify?code=${receiptCode}`)
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.valid, true);
  assert.equal(body.code, receiptCode);
  assert.equal(body.amount, 10000);
  assert.equal(body.shop_name, undefined);
  assert.equal(body.invoice_number, undefined);
});

test("receipts verify: an unknown code is 404 valid:false; a missing code is 400", async () => {
  const unknown = await verifyRoute.GET(
    new Request("http://localhost/api/receipts/verify?code=DM-9999")
  );
  assert.equal(unknown.status, 404);
  const unknownBody = (await unknown.json()) as Record<string, unknown>;
  assert.equal(unknownBody.valid, false);
  assert.equal(unknownBody.code, "DM-9999");
  const missing = await verifyRoute.GET(
    new Request("http://localhost/api/receipts/verify")
  );
  assert.equal(missing.status, 400);
});

// --- call outbound guards (route level) -----------------------------------

test("outbound without a staff session is 401", async () => {
  const { res, body } = await postJson(
    outboundRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/call/outbound",
    null,
    { invoiceId: invOk }
  );
  assert.equal(res.status, 401);
  assert.match(String(body.error), /sign in required/);
});

test("outbound refuses a do-not-call shop (403) before any Twilio call", async () => {
  const cookie = await bossSession();
  setTwilioCreds();
  const f = blockFetch();
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: invBlocked }
    );
    assert.equal(res.status, 403);
    assert.match(String(body.error), /No permission/);
    assert.equal(f.count(), 0, "Twilio is never reached for a blocked shop");
  } finally {
    f.restore();
    clearTwilioCreds();
  }
});

test("outbound outside call hours is 409 before any Twilio call", async () => {
  const cookie = await bossSession();
  setTwilioCreds();
  process.env.CALL_HOURS_START = "00:00";
  process.env.CALL_HOURS_END = "00:00"; // empty window: never inside hours
  const f = blockFetch();
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: invOk }
    );
    assert.equal(res.status, 409);
    assert.match(String(body.error), /Outside call hours/);
    assert.equal(f.count(), 0);
  } finally {
    f.restore();
    clearTwilioCreds();
    process.env.CALL_HOURS_START = "00:00";
    process.env.CALL_HOURS_END = "23:59";
  }
});

test("outbound with Twilio unconfigured is a clean 503", async () => {
  const cookie = await bossSession();
  clearTwilioCreds();
  const f = blockFetch();
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: invOk }
    );
    assert.equal(res.status, 503);
    assert.match(String(body.error), /not configured/);
    assert.equal(f.count(), 0);
  } finally {
    f.restore();
  }
});

test("outbound media-stream mode with MEDIA_STREAM_URL unset is a clean 503", async () => {
  const cookie = await bossSession();
  setTwilioCreds();
  delete process.env.MEDIA_STREAM_URL;
  const f = blockFetch();
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: invOk, mode: "media-stream" }
    );
    assert.equal(res.status, 503);
    assert.match(String(body.error), /Live media streaming is not configured/);
    assert.equal(f.count(), 0);
  } finally {
    f.restore();
    clearTwilioCreds();
  }
});

test("outbound media-stream mode places the call through the route with the media-twiml URL", async () => {
  const cookie = await bossSession();
  setTwilioCreds();
  process.env.MEDIA_STREAM_URL = "wss://example.com:8080/media";
  const { calls, restore } = stubTwilioFetch("CA-route-1");
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: invOk, mode: "media-stream" }
    );
    assert.equal(res.status, 200);
    assert.equal(body.sid, "CA-route-1");
    assert.equal(body.mode, "media-stream");
    assert.equal(calls.length, 1);
    const params = decodeURIComponent(calls[0].body);
    assert.match(params, /\/api\/call\/media-twiml\?invoiceId=/);
    assert.doesNotMatch(params, /\/api\/call\/twiml\?/);
    assert.equal((await db.getCallBySid("CA-route-1"))?.invoice_id, invOk);
  } finally {
    restore();
    clearTwilioCreds();
    delete process.env.MEDIA_STREAM_URL;
  }
});

test("outbound Gather mode through the route is unchanged", async () => {
  const cookie = await bossSession();
  setTwilioCreds();
  const { calls, restore } = stubTwilioFetch("CA-route-2");
  // Batch 2, v0.13.0 (audit J-P1-03/J-P1-08): the media-stream route
  // test above already placed a manual call on invOk's shop, which
  // holds the lease and consumed the shop's one-call day — so this
  // test needs a fresh shop instead of reusing invOk.
  const gatherShop = await db.createShop("Route Gather Shop", "01710000031", 50000);
  const gatherInv = await db.createInvoice(gatherShop, "INV-RG", 10000, D(8));
  await db.setPermission(gatherShop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: gatherInv }
    );
    assert.equal(res.status, 200);
    assert.equal(body.sid, "CA-route-2");
    assert.equal(body.mode, undefined);
    assert.equal(calls.length, 1);
    const params = decodeURIComponent(calls[0].body);
    assert.match(params, /\/api\/call\/twiml\?invoiceId=/);
    assert.doesNotMatch(params, /media-twiml/);
  } finally {
    restore();
    clearTwilioCreds();
  }
});
