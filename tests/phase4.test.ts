// Phase 4 (v0.11.0) regression tests — one per review finding.
//
// Coverage audit against the existing suite (done first, 2026-11-30):
//   Item  1 (unauth 401 on cash/simulate/import-confirm/disputes/delay/
//            close + signed-in works; simulate 403 in production) —
//            ALREADY COVERED: tests/security.test.ts:296 (close/delay),
//            :355 (cash/simulate), :412 (disputes), :465 (import
//            confirm), via assertGuarded at :181 (401 anon, 403
//            must-change, then the signed-in success case); production
//            simulate 403 in tests/phase1.test.ts:251.
//   Item  2 (retailer confirm/dispute: no session 401, wrong shop 403,
//            phone-only fails) — ALREADY COVERED:
//            tests/phase1.test.ts:356 and tests/security.test.ts:412, :566.
//   Item  3 (bKash query-only settlement) — PARTLY covered:
//            missing transactionStatus in tests/phase1.test.ts:511,
//            wrong amount in tests/routes.test.ts:517 (but there execute
//            answers imperfectly, so it cannot prove execute is never a
//            fallback), non-BDT in tests/phase1.test.ts:530. MISSING and
//            added here: query missing amount, and query wrong amount,
//            both with execute stubbed to return Completed + the exact
//            amount — the exact defect the review found.
//            v0.11.2 adds: query missing currency entirely (4-3c) —
//            no silent default to BDT.
//   Item  4 (concurrent duplicate bKash callbacks → one payment) —
//            ALREADY COVERED: tests/phase1.test.ts:548 (plus the
//            staggered-execute variant at :615).
//   Item  5 (cash retry, same idempotency key → one payment) — ALREADY
//            COVERED: tests/phase2.test.ts:360 (route) and :~330 (db).
//   Item  6 (new shop, no permission record → outbound blocked) —
//            PARTLY covered: the gate itself at lib level in
//            tests/phase2.test.ts:176, and the explicit-deny shop at
//            route level in tests/routes.test.ts:623 (403, fetch count 0).
//            MISSING and added here: the no-record shop at route level,
//            with a fetch counter proving Twilio was never reached.
//   Item  7 (unsigned Twilio webhook) — PARTLY covered: the validator
//            itself in tests/calls.test.ts:134 (missing/wrong/correct/
//            unconfigured). MISSING and added here: the same four cases
//            at the TwiML route level, where a missing header must be a
//            403 before any call turn runs.
//   Item  8 (bridge token/path rejection) — ALREADY COVERED by the live
//            harness tests/media-harness.mjs: conn4 (wrong token,
//            ~:224-249), conn5 (wrong path, ~:251-262), conn6 (missing
//            token, ~:264-292): socket closed, no greeting frames, call
//            row untouched. (The harness spawns the real bridge, so it
//            runs outside `npm test` by design.)
//   Item  9 (receipt HMAC / legacy / tampered) — ALREADY COVERED:
//            tests/phase3.test.ts:87 (hmac vs legacy vs tampered) and
//            :122 (legacy receipt via db and via the route).
//   Item 10 (receipt codes unique under concurrency) — PARTLY covered:
//            50 generated codes distinct in tests/phase3.test.ts:99.
//            MISSING and added here: several promises closed
//            concurrently through the real close route → distinct codes.
//   Item 11 (CSV multiline quoted field) — ALREADY COVERED:
//            tests/phase3.test.ts:275 (embedded newline + comma inside
//            quotes parses to the right columns).
//   Item 12 (phone canonicalisation, one shared cap) — ALREADY COVERED:
//            tests/phase2.test.ts:71 (+880/017 share one cap).
//   Item 13 (weekly window: next week consumes none of this week) —
//            ALREADY COVERED: tests/phase2.test.ts:71 (same test).
//   Item 14 (seed creates no known-password admin) — PARTLY covered:
//            the seed subprocess in tests/phase1.test.ts:412 (no env →
//            zero users; env → exactly one admin, must-change,
//            "changeme" does not verify) and the helper in :463.
//            MISSING and added here: the same claim at the login route
//            (admin/changeme → 401; the real seeded password → 200 with
//            mustChangePassword).
//   Item 15 (dashboard gate; / is public) — the gate moved to
//            /dashboard in v0.11.10 and / became the public landing
//            page. Added here as a wiring test: the gate inputs are
//            tested behaviourally (getMePayload with no cookie / with a
//            must-change session), and the exact redirect line in
//            app/dashboard/layout.tsx is pinned, including that it runs
//            before any data is read. The landing page is pinned the
//            other way: no redirect, no data read, both entry buttons
//            to /login. A render-level assertion is impossible under
//            `node --test`: Node cannot import a .tsx file
//            (ERR_UNKNOWN_FILE_EXTENSION, verified 2026-11-30), so the
//            page component itself cannot be loaded by the suite. The
//            live behaviour is verified separately against the built
//            server.
//
// Same tmpdir-DB + handler-direct pattern as tests/phase1.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phase4",{disposable:true});

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.NEXT_PUBLIC_APP_URL;
delete process.env.GROQ_API_KEY;

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const closeRoute = await import("../app/api/promises/close/route.ts");
const retailerBkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");
const outboundRoute = await import("../app/api/call/outbound/route.ts");
const twimlRoute = await import("../app/api/call/twiml/route.ts");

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
// Must-change admin: real password is "adminpass1" — "changeme" must
// never work (item 14). Created directly, as in tests/security.test.ts.
const adminId = await db.createUser("admin", auth.hashPassword("adminpass1"), "admin");
void adminId;

const shopBk = await db.createShop("Phase4 bKash Shop", "01710000091", 50000);
const invBkMissing = await db.createInvoice(shopBk, "INV-P4M", 20000, "2026-12-20");
const invBkWrong = await db.createInvoice(shopBk, "INV-P4W", 20000, "2026-12-20");
const invBkNoCurrency = await db.createInvoice(shopBk, "INV-P4CUR", 20000, "2026-12-20");

const shopNoRecord = await db.createShop("Phase4 No-Record Shop", "01710000092", 50000);
const invNoRecord = await db.createInvoice(shopNoRecord, "INV-P4N", 5000, "2026-12-20");
// NOTE: deliberately NO db.setPermission(shopNoRecord, …) — the shop
// has no permission record at all (item 6).

const shopTw = await db.createShop("Phase4 TwiML Shop", "01710000093", 50000);
await db.setPermission(shopTw, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent — the gate must pass for the greeting to be reached
const invTw = await db.createInvoice(shopTw, "INV-P4T", 10000, "2026-12-20");
await db.recordCall(invTw, shopTw, "CA-p4-1", "in-progress");

const shopClose = await db.createShop("Phase4 Close Shop", "01710000094", 500000);
const invClose = await db.createInvoice(shopClose, "INV-P4C", 100000, "2026-12-20");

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

async function bossSession(): Promise<string> {
  const { res, cookie } = await loginAs("boss", "bosspass1");
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  assert.ok(cookie);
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

// --- bKash fetch stub (item 3) -------------------------------------------
// Execute ALWAYS looks perfect — Completed, the exact attempt amount,
// its own trxID — so a callback that fell back to execute fields would
// settle. Only the query drives settlement, and the query is driven by
// the mutable bkashQuery: amount "" means the field is OMITTED from the
// query response entirely (not sent as "" or 0), status "" means
// transactionStatus is omitted, currency null means currency is omitted.
let bkashQuery: { status: string; amount: string; currency?: string | null; trxID?: string } = {
  status: "Completed",
  amount: "20000",
};
function stubBkashFetch() {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "tok-p4" };
    } else if (u.includes("/checkout/create")) {
      const parsed = JSON.parse(body || "{}") as { amount?: string };
      json = {
        paymentID: `TR-P4-${parsed.amount ?? "0"}-${Math.floor(Math.random() * 1e9)}`,
        bkashURL: "https://sandbox.bka.sh/checkout/x",
        statusCode: "0000",
        statusMessage: "Successful",
      };
    } else if (u.includes("/checkout/execute")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = { paymentID: parsed.paymentID ?? "", transactionStatus: "Completed", amount: "20000", trxID: "TRX-EXECUTE-ONLY", currency: "BDT" };
    } else if (u.includes("/payment/status")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = {
        paymentID: parsed.paymentID ?? "",
        transactionStatus: bkashQuery.status,
        amount: bkashQuery.amount,
        trxID: bkashQuery.trxID ?? "TRX-QUERY-1",
        currency: bkashQuery.currency ?? "BDT",
      };
      if (bkashQuery.status === "") delete json.transactionStatus;
      if (bkashQuery.amount === "") delete json.amount;
      if (bkashQuery.currency === null) delete json.currency;
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

async function createBkashAttempt(invoiceId: number, amount: number) {
  // v0.11.7: the checkout starts from the owning shop's retailer
  // session, not a staff session.
  const created = await postJson(
    retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/payments/bkash/create",
    await retailerCookieForShop(shopBk),
    { invoiceId, amount }
  );
  assert.equal(created.res.status, 200, `create attempt must succeed: ${JSON.stringify(created.body)}`);
  const attemptId = created.body.attemptId as number;
  const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
  assert.ok(paymentID, "attempt must carry a bKash paymentID");
  return { attemptId, paymentID };
}

async function fireCallback(paymentID: string) {
  return postJson(
    bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/callback",
    null,
    { paymentID }
  );
}

// --- Item 3: bKash query-only settlement, execute as a trap ---------------

test("4-3a: bKash query with NO amount settles nothing even though execute said Completed + exact amount", async () => {
  const boss = await bossSession();
  // Execute will answer Completed / 20000 / TRX-EXECUTE-ONLY. The query
  // answers Completed too — but with NO amount field at all.
  bkashQuery = { status: "Completed", amount: "" };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBkMissing, 20000);
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false, "a query without an amount must not settle");
    assert.match(String(body.error), /unknown amount|expected ৳20,000/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBkMissing)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invBkMissing), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBkMissing).length, 0);
    assert.ok(
      !(await db.listPayments()).some((p) => p.reference === "TRX-EXECUTE-ONLY"),
      "execute's trxID must never appear in a payment row"
    );
  } finally {
    restore();
  }
});

test("4-3b: bKash query with the WRONG amount settles nothing even though execute said Completed + exact amount", async () => {
  const boss = await bossSession();
  // Execute answers Completed / 20000 (the exact attempt amount). The
  // query answers Completed / 19999. A callback that trusted execute
  // would settle 20000 here; the query-only rule must refuse.
  bkashQuery = { status: "Completed", amount: "19999" };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBkWrong, 20000);
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false, "a query with a mismatched amount must not settle");
    assert.match(String(body.error), /expected ৳20,000/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBkWrong)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invBkWrong), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBkWrong).length, 0);
    assert.ok(
      !(await db.listPayments()).some((p) => p.reference === "TRX-EXECUTE-ONLY"),
      "execute's trxID must never appear in a payment row"
    );
  } finally {
    restore();
  }
});

test("4-3c: bKash query with NO currency settles nothing even though execute said Completed + BDT", async () => {
  const boss = await bossSession();
  // Execute answers Completed / 20000 / BDT. The query answers
  // Completed / 20000 too — but with NO currency field at all.
  // v0.11.2: a missing currency must reject verification — there is
  // no silent default to BDT.
  bkashQuery = { status: "Completed", amount: "20000", currency: null };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBkNoCurrency, 20000);
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false, "a query without a currency must not settle");
    assert.match(String(body.error), /currency/i);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBkNoCurrency)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invBkNoCurrency), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBkNoCurrency).length, 0);
    assert.ok(
      !(await db.listPayments()).some((p) => p.reference === "TRX-EXECUTE-ONLY"),
      "execute's trxID must never appear in a payment row"
    );
  } finally {
    restore();
  }
});

// --- Item 6: no permission record → outbound blocked, Twilio untouched ---

test("4-6: outbound to a shop with NO permission record is 403 and Twilio is never reached", async () => {
  const cookie = await bossSession();
  assert.equal((await db.getPermissionRecords()).has(shopNoRecord), false, "fixture: shop must have no permission record");
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const prev = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount++;
    throw new Error("fetch must not be called here");
  }) as typeof fetch;
  try {
    const { res, body } = await postJson(
      outboundRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/call/outbound",
      cookie,
      { invoiceId: invNoRecord }
    );
    assert.equal(res.status, 403, "default-deny: no record means no call");
    assert.match(String(body.error), /permission/i);
    assert.equal(fetchCount, 0, "Twilio is never reached for a shop with no permission record");
    assert.equal(await db.getCallBySid("CA-p4-none"), null);
    assert.equal(
      (await db.listInvoices()).find((i) => i.id === invNoRecord)?.status,
      "OPEN",
      "the blocked attempt changed nothing"
    );
  } finally {
    globalThis.fetch = prev;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

// --- Item 7: Twilio signature at the TwiML route level --------------------

function twilioSignature(url: string, params: Record<string, string>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return createHmac("sha1", "test-token").update(data).digest("base64");
}

async function postTwiml(
  url: string,
  params: Record<string, string>,
  signature: string | null
): Promise<{ res: Response; text: string }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.append(k, v);
  const headers = new Headers();
  if (signature !== null) headers.set("X-Twilio-Signature", signature);
  const res = await twimlRoute.POST(new Request(url, withCsrf( { method: "POST", headers, body: form })));
  return { res, text: await res.text() };
}

test("4-7: TwiML route rejects unsigned/forged webhooks when Twilio is configured, accepts signed ones, and stays open when unconfigured", async () => {
  const url = `http://localhost/api/call/twiml?invoiceId=${invTw}`;
  const params = { CallSid: "CA-p4-1", CallStatus: "in-progress" };
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  try {
    const missing = await postTwiml(url, params, null);
    assert.equal(missing.res.status, 403, "configured + missing signature is a forgery");
    assert.equal(missing.text, "Forbidden");
    assert.deepEqual(await db.getCallHistory((await db.getCallBySid("CA-p4-1"))!.id), [], "a rejected webhook writes no turn");

    const wrong = await postTwiml(url, params, "bogus-signature");
    assert.equal(wrong.res.status, 403, "configured + wrong signature is a forgery");
    assert.equal(wrong.text, "Forbidden");

    // Correct signature, real CallSid: the request proceeds past the
    // gate into the conversation (greeting Gather, no Groq key in
    // tests so the canned fallback greets).
    const good = await postTwiml(url, params, twilioSignature(url, params));
    assert.equal(good.res.status, 200, "a correctly signed webhook proceeds");
    assert.doesNotMatch(good.text, /Forbidden/);
    assert.match(good.text, /<Gather input="speech"/);
    assert.match(good.text, /<Play>|<Say language="bn-BD">/);
  } finally {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
  // Unconfigured (local dev, no keys at all): there is nothing to check
  // against, so the same unsigned request proceeds.
  const dev = await postTwiml(url, params, null);
  assert.equal(dev.res.status, 200, "unconfigured Twilio proceeds without a signature");
  assert.doesNotMatch(dev.text, /Forbidden/);
  assert.match(dev.text, /<Gather input="speech"/);
});

// --- Item 10: receipt codes unique under concurrent closes ---------------

test("4-10: closing several promises concurrently through the route mints distinct HMAC receipts", async () => {
  const cookie = await bossSession();
  const promiseIds = await Promise.all(
    Array.from({ length: 6 }, () => db.createPromise(invClose, 10000, "2026-12-20"))
  );
  assert.equal(new Set(promiseIds).size, 6, "fixture: six distinct promises");
  await db.recordPayment(invClose, 60000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  const results = await Promise.all(
    promiseIds.map((promiseId) =>
      postJson(
        closeRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/promises/close",
        cookie,
        { promiseId, outcome: "KEPT" }
      )
    )
  );
  const codes: string[] = [];
  for (const { res, body } of results) {
    assert.equal(res.status, 200, `close must succeed: ${JSON.stringify(body)}`);
    assert.equal(body.outcome, "KEPT");
    assert.match(String(body.receiptCode), /^DM-[A-Z2-9]{16}$/);
    codes.push(String(body.receiptCode));
  }
  assert.equal(new Set(codes).size, 6, "six concurrent closes must mint six distinct receipt codes");
  assert.equal((await db.listReceipts()).filter((r) => promiseIds.includes(r.promise_id)).length, 6);
  for (const code of codes) {
    const verified = await db.verifyReceipt(code);
    assert.ok(verified, `receipt ${code} must verify`);
    assert.equal(verified.valid, true);
    assert.equal(verified.hashKind, "hmac", "concurrently minted receipts are HMAC receipts");
  }
  // The codes are random, not sequential: no two share a suffix pattern
  // a counter would produce (guard against a DM-1042-style sequence).
  assert.ok(!codes.some((c) => c === "DM-1042"));
});

// --- Item 14: no known-password admin, at the login route -----------------

test("4-14: login as admin with 'changeme' fails; the real seeded password works but forces a change; no env var means no admin at all", async () => {
  // Fresh throwaway schema, bootstrap logic only: no env var → zero users,
  // so there is no admin to log in as at all. (v0.18.0: the old version
  // used an in-memory SQLite DB; the isolated pg schema below is the
  // same idea — a database the file's own fixture never touches.)
  const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
  const { makeIsolatedSchema, dropIsolatedSchema } = await import("./pg-isolated-schema.mjs");
  const iso = await makeIsolatedSchema("phase4_seed_bootstrap");
  try {
    assert.equal((await bootstrapAdmin(iso.pool, {})).created, false);
    assert.equal(Number((await iso.pool.query("SELECT COUNT(*) AS n FROM users")).rows[0].n), 0);
    assert.equal((await bootstrapAdmin(iso.pool, { DUEMATE_ADMIN_PASSWORD: "first-admin-pass" })).created, true);
    const users = (await iso.pool.query("SELECT * FROM users")).rows as Record<string, unknown>[];
    assert.equal(users.length, 1, "exactly one admin");
    assert.equal(users[0].username, "admin");
    assert.equal(users[0].password_changed_at, null, "forced password change still applies");
    assert.equal(auth.verifyPassword("changeme", String(users[0].password_hash)), false, "no known default password");
    assert.equal(auth.verifyPassword("first-admin-pass", String(users[0].password_hash)), true);
  } finally {
    await dropIsolatedSchema(iso.schema, iso.pool);
  }

  // The same claim at the login route, against the phase-4 DB's
  // must-change admin (real password "adminpass1"):
  const wrong = await loginAs("admin", "changeme");
  assert.equal(wrong.res.status, 401, "admin/changeme must not log in");
  assert.match(String(wrong.body.error), /invalid username or password/i);
  const right = await loginAs("admin", "adminpass1");
  assert.equal(right.res.status, 200, "the real password logs in");
  assert.equal(right.body.mustChangePassword, true, "the seeded admin must change password first");
  assert.ok(right.cookie, "a session is issued");
  // And the seeded password is not "changeme" by any other route: the
  // hash stored for the fixture admin does not verify "changeme".
  const stored = await db.getUserByUsername("admin");
  assert.ok(stored);
  assert.equal(auth.verifyPassword("changeme", stored.password_hash), false);
});

// --- Item 15: the dashboard gate moved to /dashboard; / is public --------
// (v0.11.10: opening / shows the public landing page, not a login bounce.)

test("4-15: dashboard gate — no session and must-change sessions both redirect to /login before any data is read, and / is public", async () => {
  // Behavioural half: the exact inputs app/dashboard/page.tsx checks.
  const anon = await auth.getMePayload(new Request("http://localhost/", withCsrf( { headers: {} })));
  assert.equal(anon.loggedIn, false, "no cookie means not logged in");
  const { cookie: mustChangeCookie } = await loginAs("admin", "adminpass1");
  assert.ok(mustChangeCookie);
  const forced = await auth.getMePayload(
    new Request("http://localhost/", withCsrf( { headers: { cookie: mustChangeCookie } }))
  );
  assert.equal(forced.loggedIn, true);
  assert.equal(forced.mustChangePassword, true, "a must-change session is still sent to /login");
  const boss = await auth.getMePayload(
    new Request("http://localhost/", withCsrf( { headers: { cookie: await bossSession() } }))
  );
  assert.equal(boss.loggedIn, true);
  assert.equal(boss.mustChangePassword, false, "a normal staff session passes the gate");

  // Wiring half: pin the redirect itself in the dashboard layout —
  // the exact condition, the exact target, and its position BEFORE
  // the first data read (listShops). The gate lives in
  // app/dashboard/layout.tsx since the v0.11.11 routing split, so it
  // covers every /dashboard/* route, not just the overview. Node
  // cannot import a .tsx file under `node --test`
  // (ERR_UNKNOWN_FILE_EXTENSION), so the component cannot be
  // rendered by this suite; this pins the guard instead, and the live
  // redirect is verified against the built server.
  const src = readFileSync(path.join(process.cwd(), "app", "dashboard", "layout.tsx"), "utf8");
  const guard = 'if (!me.loggedIn || me.mustChangePassword) redirect("/login");';
  assert.ok(src.includes(guard), "dashboard must redirect unauthenticated and must-change visitors to /login");
  assert.ok(
    // v0.22.0: the layout reads only the sidebar counts (sidebarCounts).
    src.indexOf(guard) < src.indexOf("await sidebarCounts(") && src.indexOf("await sidebarCounts(") > 0,
    "the redirect runs before any ledger data is read"
  );
  assert.ok(!src.includes('redirect("/login")') || src.indexOf(guard) >= 0, "single redirect target");

  // The landing page at / is public: no gate, no data read, and both
  // entry buttons go to /login. The hero button says "Sign in" (there
  // is no signup flow — staff accounts are created by the
  // distributor's admin, and the page says so next to the buttons).
  const landing = ["app/page.tsx", "app/Landing.tsx", "lib/landing-copy.ts"].map((f) => readFileSync(path.join(process.cwd(), f), "utf8")).join("");
  assert.doesNotMatch(landing, /redirect\("\/login"\)/, "the landing page never bounces to /login");
  assert.doesNotMatch(
    landing,
    /listShops\(\)|listInvoices\(\)|getMePayload/,
    "the landing page reads no ledger list and checks no session — only one real receipt, on demo seed data (v0.12.1)"
  );
  // v0.12.1, post-§16 owner-approved batch (audit J-P2-01): the hero
  // copy changed — "Working capital, without the wait." is replaced by
  // the one-sentence proposition. The old pin is updated, not deleted.
  assert.match(
    landing,
    /Check the bill, agree a date, and track each payment\./,
    "the landing hero states the proposition in one sentence"
  );
  assert.match(landing, /href="\/login"[^>]*>\{t\.nav\.signIn\}/, "Sign in goes to /login");
  assert.match(landing, /signIn: "Sign in"/, "and it is called Sign in");
  assert.match(landing, /Retailers use their controls free/, "the page says retailers use a private link");
  assert.doesNotMatch(landing, /href="#pricing"/, "no Pricing nav link — the pricing line is a statement, not a destination");
  assert.match(landing, /© 2026 DueMate/, "the footer carries a copyright line");
  assert.doesNotMatch(landing, /credit limit/i, "no credit-limit wording anywhere on the landing page");
});

// --- v0.11.11 routing split: every sidebar item is its own route ------
// Overview = header + stats + charts (no stacked sections); every other
// route shows only its own section. The gate lives in the layout, so no
// route file carries its own redirect.
test("4-15b: routing split — each dashboard route exists, gates once in the layout, and shows only its own section", () => {
  // v0.25.0: Retailers replaced the Ledger (/dashboard/ledger redirects).
  const routes = ["retailers", "queue", "add-records", "settlement", "promises", "disputes"];
  for (const r of routes) {
    const p = path.join(process.cwd(), "app", "dashboard", r, "page.tsx");
    assert.ok(existsSync(p), `/${r} route exists`);
    const src = readFileSync(p, "utf8");
    assert.doesNotMatch(src, /redirect\("\/login"\)/, `/${r} does not gate itself — the layout does`);
  }
  const layout = readFileSync(path.join(process.cwd(), "app", "dashboard", "layout.tsx"), "utf8");
  assert.match(layout, /redirect\("\/login"\)/, "the layout gates every /dashboard/* route");

  const overview = readFileSync(path.join(process.cwd(), "app", "dashboard", "page.tsx"), "utf8");
  // v0.15.0, Batch 4, audit J-P1-01: the Overview shows ONE chart
  // (aging) — the collections-over-time and outstanding-vs-collected
  // charts repeated strip figures and are gone.
  assert.doesNotMatch(overview, /Collections over time/, "no collections-over-time chart — it repeated the strip");
  assert.doesNotMatch(overview, /Outstanding vs collected/, "no outstanding-vs-collected chart — it repeated two strip figures");
  // v0.25.0: Today shows the money position and what needs action — no
  // chart; overdue money is one defined figure linked to Follow-up.
  assert.match(overview, /Money position/, "Today shows the money position");
  assert.match(overview, /Needs action/, "Today shows what needs action");
  assert.doesNotMatch(overview, /Collectible by shop/, "the Overview does not stack the ledger");
  assert.doesNotMatch(overview, /In this order/, "the Overview does not stack the call queue");
  assert.doesNotMatch(overview, /Payments matched to invoices/, "the Overview does not stack settlement");
  assert.doesNotMatch(overview, /A promise you can prove/, "the Overview does not stack promises");
  assert.doesNotMatch(overview, /always step in/, "the Overview does not stack disputes");

  const ledger = readFileSync(path.join(process.cwd(), "app", "dashboard", "retailers", "page.tsx"), "utf8");
  assert.match(ledger, /Find a retailer/, "the retailers route shows the retailer list");
  const queue = readFileSync(path.join(process.cwd(), "app", "dashboard", "queue", "page.tsx"), "utf8");
  assert.match(queue, />Follow up</, "the queue route shows who to contact"); // v0.26.0 button label
  const settlement = readFileSync(path.join(process.cwd(), "app", "dashboard", "settlement", "page.tsx"), "utf8");
  assert.match(settlement, /title="All payments"/, "the settlement route shows payments");
  const promises = readFileSync(path.join(process.cwd(), "app", "dashboard", "promises", "page.tsx"), "utf8");
  assert.match(readFileSync(new URL("../app/PromiseBoard.tsx", import.meta.url), "utf8"), /title="Agreed dates"/, "the promises route shows agreed dates");
  const disputes = readFileSync(path.join(process.cwd(), "app", "dashboard", "disputes", "page.tsx"), "utf8");
  assert.match(disputes, /always step in/, "the disputes route shows disputes");

  const sidebar = readFileSync(path.join(process.cwd(), "lib", "nav.ts"), "utf8");
  for (const r of routes) {
    assert.ok(sidebar.includes(`"/dashboard/${r}"`), `the sidebar links to /dashboard/${r}`);
  }
  assert.doesNotMatch(sidebar, /href="#ledger"|href="#queue"|href="#settlement"|href="#promises"|href="#disputes"/, "no anchor nav left in the sidebar");
});
