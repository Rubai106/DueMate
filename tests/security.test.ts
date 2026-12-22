// Security regression tests (v0.10.1): the audit fixes, proved at the
// route level. Fix 1 — every state-changing route answers 401 without a
// staff session, 403 for a session that still must change its password,
// and works with a valid staff session; the public routes (receipt
// verify, call audio, Twilio webhooks) stay public. The retailer
// confirm/dispute routes are NOT public-anonymous: since v0.11.0
// (Phase 1 item 1b) they require a retailer session opened by a signed
// one-time link, and check the session's shop owns the invoice — phone
// numbers are never a credential. Fix 2's four signature cases live in
// tests/calls.test.ts.
// Fix 3 (login lockout) lives in tests/auth.test.ts. Fix 4 (Secure
// cookie in production) and Fix 5 (media-twiml stream token) are here.
// Same tmpdir-DB pattern as tests/routes.test.ts: handlers called
// directly with Request objects, no network, no server.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
// Fixture dates relative to Dhaka today + 7 days, not hardcoded:
// promise fixtures written against 2026-12-20 expired the next day
// (past promised dates are refused). Offsets preserve relationships.
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const BASE = addDaysISO(dhakaTodayISO(), 7);
const D = (offset: number) => addDaysISO(BASE, offset);


register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("security",{disposable:true});

process.env.MEDIA_STREAM_URL = "wss://example.com:8080/media";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.NEXT_PUBLIC_APP_URL;
delete process.env.GROQ_API_KEY;

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
process.env.RETAILER_LINK_SECRET = "test-only-retailer-link-secret";
const shopsRoute = await import("../app/api/shops/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const closeRoute = await import("../app/api/promises/close/route.ts");
const delayRoute = await import("../app/api/promises/delay/route.ts");
const cashRoute = await import("../app/api/payments/cash/route.ts");
const simulateRoute = await import("../app/api/payments/simulate/route.ts");
const disputesRoute = await import("../app/api/disputes/route.ts");
const retailerDisputeRoute = await import("../app/api/retailer/dispute/route.ts");
const retailerConfirmRoute = await import("../app/api/retailer/confirm/route.ts");
const importOcrRoute = await import("../app/api/import/ocr/route.ts");
const importConfirmRoute = await import("../app/api/import/confirm/route.ts");
const respondRoute = await import("../app/api/call/respond/route.ts");
const asrRoute = await import("../app/api/call/asr/route.ts");
const ttsRoute = await import("../app/api/call/tts/route.ts");
const audioRoute = await import("../app/api/call/audio/route.ts");
const verifyRoute = await import("../app/api/receipts/verify/route.ts");
const mediaTwimlRoute = await import("../app/api/call/media-twiml/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  delete process.env.MEDIA_STREAM_URL;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

// "admin" is still on changeme (the forced-change fixture); "boss" is a
// second admin whose password is already changed.
const adminId = await db.createUser("admin", auth.hashPassword("changeme"), "admin");
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
void adminId;

const shopA = await db.createShop("Security Shop A", "01710000001", 50000);
await db.setPermission(shopA, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny (Phase 2 item 2d): the callable fixture grants explicitly — retailer channel, since v0.19.0 strict consent
const shopB = await db.createShop("Security Shop B", "01710000002", 50000);
const invP1 = await db.createInvoice(shopA, "INV-S1", 10000, D(0));
const invP3 = await db.createInvoice(shopA, "INV-S3", 10000, D(0));
const invC1 = await db.createInvoice(shopA, "INV-S4", 10000, D(0));
const invS1 = await db.createInvoice(shopA, "INV-S5", 5000, D(0));
const invD1 = await db.createInvoice(shopA, "INV-S6", 10000, D(0));
const invD2 = await db.createInvoice(shopB, "INV-S7", 10000, D(0));
const invD3 = await db.createInvoice(shopB, "INV-S8", 10000, D(0));
const invR1 = await db.createInvoice(shopB, "INV-S9", 10000, D(0));
const invCall = await db.createInvoice(shopA, "INV-S10", 10000, D(0));
const promiseP1 = await db.createPromise(invP1, 4000, D(0));
const promiseP3 = await db.createPromise(invP3, 3000, D(0));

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
  assert.ok(cookie, "fixture login must set a session cookie");
  return cookie;
}

async function mustChangeSession(): Promise<string> {
  const { res, body, cookie } = await loginAs("admin", "changeme");
  assert.equal(res.status, 200, "fixture login as admin must succeed");
  assert.equal(body.mustChangePassword, true);
  assert.ok(cookie);
  return cookie;
}

/** A retailer session cookie for a shop, via the real link flow:
 *  mint a signed link, consume it (single-use), open the session. */
async function retailerSessionCookie(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId, "link must consume for its shop");
  const sessionToken = await retailerLinks.createRetailerSessionToken(shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
}

async function postJsonRaw(
  handler: (req: Request, ...args: never[]) => Promise<Response>,
  url: string,
  cookie: string | null,
  body: Record<string, unknown>
): Promise<Response> {
  // Like postJson but returns the Response unread — postJson already
  // consumes the body, so it cannot feed assertGuarded.
  return handler(
    reqWithCookie(url, cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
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

async function postForm(
  handler: (req: Request, ...args: never[]) => Promise<Response>,
  url: string,
  cookie: string | null,
  fields: Record<string, string>
): Promise<{ res: Response; text: string }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await handler(reqWithCookie(url, cookie, { method: "POST", body: form }));
  return { res, text: await res.text() };
}

/** 401 without a session, 403 for a must-change session. Used by every
 *  guarded-route test before its success case. */
async function assertGuarded(
  call: (cookie: string | null) => Promise<Response>,
  mustChangeCookie: string
): Promise<void> {
  const anon = await call(null);
  assert.equal(anon.status, 401, "no session must be 401");
  assert.match(
    ((await anon.json()) as Record<string, unknown>).error as string,
    /sign in required/
  );
  const forced = await call(mustChangeCookie);
  assert.equal(forced.status, 403, "must-change session must be 403");
  assert.match(
    ((await forced.json()) as Record<string, unknown>).error as string,
    /password change required/
  );
}

// --- Fix 1: shops + invoices ----------------------------------------------

test("shops GET/POST: 401 anon, 403 must-change, works with a staff session", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) => shopsRoute.GET(reqWithCookie("http://localhost/api/shops", c)),
    mustChange
  );
  const list = await shopsRoute.GET(reqWithCookie("http://localhost/api/shops", boss));
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(await list.json()));
  await assertGuarded(
    (c) =>
      postJsonRaw(
        shopsRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/shops",
        c,
        { name: "Guard Shop", phone: "01710000009", weeklyCap: 50000 }
      ),
    mustChange
  );
  const created = await postJson(
    shopsRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/shops",
    boss,
    { name: "Guard Shop", phone: "01710000009", weeklyCap: 50000 }
  );
  assert.equal(created.res.status, 201);
  assert.equal(typeof created.body.id, "number");
});

test("invoices GET/POST: 401 anon, 403 must-change, works with a staff session", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) => invoicesRoute.GET(reqWithCookie("http://localhost/api/invoices", c)),
    mustChange
  );
  const list = await invoicesRoute.GET(reqWithCookie("http://localhost/api/invoices", boss));
  assert.equal(list.status, 200);
  await assertGuarded(
    (c) =>
      postJsonRaw(
        invoicesRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/invoices",
        c,
        { shopId: shopA, number: "INV-S11", amount: 7000, dueDate: D(0) }
      ),
    mustChange
  );
  const created = await postJson(
    invoicesRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/invoices",
    boss,
    { shopId: shopA, number: "INV-S11", amount: 7000, dueDate: D(0) }
  );
  assert.equal(created.res.status, 201);
  assert.equal(typeof created.body.id, "number");
});

// --- Fix 1: promises -------------------------------------------------------

test("promises GET/POST: 401 anon, 403 must-change, works with a staff session", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) =>
      promisesRoute.GET(
        reqWithCookie(`http://localhost/api/promises?invoiceId=${invP1}`, c)
      ),
    mustChange
  );
  const offers = await promisesRoute.GET(
    reqWithCookie(`http://localhost/api/promises?invoiceId=${invP1}`, boss)
  );
  assert.equal(offers.status, 200);
  await assertGuarded(
    (c) =>
      postJsonRaw(
        promisesRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/promises",
        c,
        { invoiceId: invC1, amount: 2000, promisedDate: D(0) }
      ),
    mustChange
  );
  // The lock goes on invC1, not invP1: invP1 already holds the
  // fixture's LOCKED promise, and one active promise per invoice
  // (v0.11.16, review P1 item 3) would refuse a second lock with 409.
  const locked = await postJson(
    promisesRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises",
    boss,
    { invoiceId: invC1, amount: 2000, promisedDate: D(0) }
  );
  assert.equal(locked.res.status, 201);
  assert.equal(locked.body.allowed, true);
});

test("promises close/delay: 401 anon, 403 must-change, work with a staff session", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) =>
      postJsonRaw(
        closeRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/promises/close",
        c,
        { promiseId: promiseP1, outcome: "KEPT" }
      ),
    mustChange
  );
  await db.recordPayment(invP1, 4000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  const closed = await postJson(
    closeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/close",
    boss,
    { promiseId: promiseP1, outcome: "KEPT" }
  );
  assert.equal(closed.res.status, 200);
  assert.equal(closed.body.outcome, "KEPT");
  assert.match(String(closed.body.receiptCode), /^DM-[A-Z2-9]{16}$/); // random code (v0.11.0, Phase 3 item 3a)
  // Delay is DERIVED from a delivery record (v0.11.0, Phase 2 item 2e):
  // the delivery for promiseP3 was agreed for 2026-12-20 and actually
  // arrived 2026-12-22 — 2 days late — so the promised date 2026-12-20
  // shifts by 2 days under the default rule (1 per late day, max 7).
  const deliveryP3 = await db.recordDelivery(promiseP3, D(2), "20 cartons soap", 1000, "note", D(0));
  await assertGuarded(
    (c) =>
      postJsonRaw(
        delayRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/promises/delay",
        c,
        { promiseId: promiseP3, deliveryId: deliveryP3 }
      ),
    mustChange
  );
  // The old caller-supplied `days` parameter is removed: 400, even
  // with a staff session.
  const daysRejected = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    boss,
    { promiseId: promiseP3, days: 2 }
  );
  assert.equal(daysRejected.res.status, 400);
  const delayed = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    boss,
    { promiseId: promiseP3, deliveryId: deliveryP3 }
  );
  assert.equal(delayed.res.status, 200);
  assert.equal(delayed.body.daysLate, 2);
  assert.equal(delayed.body.effectiveDate, D(2));
});

// --- Fix 1: payments -------------------------------------------------------

test("payments cash/simulate: 401 anon, 403 must-change, work with a staff session", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) =>
      postJsonRaw(
        cashRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/payments/cash",
        c,
        { invoiceId: invC1, amount: 4000, authorizer: "boss" }
      ),
    mustChange
  );
  const cash = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    boss,
    { invoiceId: invC1, amount: 4000 }
  );
  assert.equal(cash.res.status, 200);
  assert.equal(cash.body.outcome, "pending", "v0.11.7: recording alone settles nothing — the owner confirms");
  // The recorder is the session user, not a client-supplied name:
  // no authorizer was sent, and the response names the staff account.
  assert.equal(cash.body.recordedBy, "boss");
  assert.equal(await db.paidTotalForInvoice(invC1), 0, "an unconfirmed record counts for nothing");
  assert.equal((await db.listInvoices()).find((i) => i.id === invC1)?.status, "OPEN");
  const forged = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    boss,
    { invoiceId: invC1, amount: 1000, authorizer: "mallory" }
  );
  assert.equal(forged.res.status, 200);
  assert.equal(forged.body.recordedBy, "boss", "a client-supplied authorizer is ignored");
  assert.equal(await db.paidTotalForInvoice(invC1), 0);
  await assertGuarded(
    (c) =>
      postJsonRaw(
        simulateRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/payments/simulate",
        c,
        { invoiceId: invS1 }
      ),
    mustChange
  );
  const sim = await postJson(
    simulateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/simulate",
    boss,
    { invoiceId: invS1 }
  );
  assert.equal(sim.res.status, 200);
  assert.equal(sim.body.outcome, "simulated_match");
  assert.equal((await db.listInvoices()).find((i) => i.id === invS1)?.status, "OPEN");
});

// --- Fix 1: disputes (staff) + retailer dispute (public, phone-checked) ---

test("disputes POST is staff-only; retailer dispute needs a retailer session for the owning shop", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) =>
      postJsonRaw(
        disputesRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/disputes",
        c,
        { invoiceId: invD1, category: "WRONG_CHARGE", reason: "staff report" }
      ),
    mustChange
  );
  const staffDispute = await postJson(
    disputesRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/disputes",
    boss,
    { invoiceId: invD1, category: "WRONG_CHARGE", reason: "staff report" }
  );
  assert.equal(staffDispute.res.status, 201);
  assert.equal((await db.listInvoices()).find((i) => i.id === invD1)?.status, "DISPUTED");

  // The retailer path needs a signed-link session for the shop that
  // owns the invoice — no session is 401, another shop's session is
  // 403, and a phone number in the body changes nothing.
  const noSession = await postJson(
    retailerDisputeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/dispute",
    null,
    { invoiceId: invD2, phone: "01710000002", category: "RETURN", reason: "phone only" }
  );
  assert.equal(noSession.res.status, 401, "phone-only access is 401, not a dispute");
  const wrongShop = await postJson(
    retailerDisputeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/dispute",
    await retailerSessionCookie(shopA),
    { invoiceId: invD2, category: "RETURN", reason: "not my shop" }
  );
  assert.equal(wrongShop.res.status, 404, "another shop's invoice is indistinguishable from missing");
  const retailerDispute = await postJson(
    retailerDisputeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/dispute",
    await retailerSessionCookie(shopB),
    // v0.26.0: a retailer dispute needs the explicit review-and-confirm fields.
    { invoiceId: invD2, category: "RETURN", reason: "goods returned", scope: "whole", confirmed: true }
  );
  assert.equal(retailerDispute.res.status, 201);
  assert.equal((await db.listInvoices()).find((i) => i.id === invD2)?.status, "DISPUTED");
  // invD3 is untouched: neither the no-session nor the wrong-shop attempt froze it.
  assert.equal((await db.listInvoices()).find((i) => i.id === invD3)?.status, "OPEN");
});

// --- Fix 1: import ----------------------------------------------------------

test("import ocr/confirm: 401 anon, 403 must-change, work with a staff session", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) => importOcrRoute.POST(reqWithCookie("http://localhost/api/import/ocr", c, { method: "POST", body: new FormData() })).then((r) => r),
    mustChange
  );
  // With a session but no file the route answers 400 (validation runs
  // before any OCR work) — the guard passed; tesseract is never reached.
  const noFile = await importOcrRoute.POST(
    reqWithCookie("http://localhost/api/import/ocr", boss, { method: "POST", body: new FormData() })
  );
  assert.equal(noFile.status, 400);
  await assertGuarded(
    (c) =>
      postJsonRaw(
        importConfirmRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/import/confirm",
        c,
        { rows: [{ shopName: "Security Import Shop", number: "INV-S12", amount: 6000, dueDate: D(0) }] }
      ),
    mustChange
  );
  const confirmed = await postJson(
    importConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/import/confirm",
    boss,
    { rows: [{ shopName: "Security Import Shop", number: "INV-S12", amount: 6000, dueDate: D(0) }] }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.created, 1);
  assert.ok((await db.listInvoices()).some((i) => i.number === "INV-S12"));
});

// --- Fix 1: browser live-call routes ----------------------------------------

test("call respond/asr/tts: 401 anon, 403 must-change; audio stays public by design", async () => {
  const mustChange = await mustChangeSession();
  const boss = await bossSession();
  await assertGuarded(
    (c) =>
      postJsonRaw(
        respondRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/call/respond",
        c,
        { invoiceId: invCall, history: [] }
      ),
    mustChange
  );
  // With a session the brain runs (no Groq key here, so an error status)
  // — the point is the guard passed: not 401, not 403.
  const answered = await postJson(
    respondRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/call/respond",
    boss,
    { invoiceId: invCall, history: [] }
  );
  assert.ok(answered.res.status !== 401 && answered.res.status !== 403, `respond with session must pass the guard, got ${answered.res.status}`);

  await assertGuarded(
    (c) => asrRoute.POST(reqWithCookie("http://localhost/api/call/asr", c, { method: "POST", body: new FormData() })).then((r) => r),
    mustChange
  );
  const asrNoFile = await asrRoute.POST(
    reqWithCookie("http://localhost/api/call/asr", boss, { method: "POST", body: new FormData() })
  );
  assert.equal(asrNoFile.status, 400);

  await assertGuarded(
    (c) =>
      postJsonRaw(
        ttsRoute.POST as (req: Request) => Promise<Response>,
        "http://localhost/api/call/tts",
        c,
        { text: "hello" }
      ),
    mustChange
  );
  // The TTS route answers MP3 bytes when gTTS works and a JSON error
  // when it does not — either way the point is the guard passed, so
  // read the raw response and never parse it as JSON (parsing the MP3
  // as JSON threw when the voice was available).
  const ttsRes = await ttsRoute.POST(
    reqWithCookie("http://localhost/api/call/tts", boss, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    })
  );
  assert.ok(ttsRes.status !== 401 && ttsRes.status !== 403, `tts with session must pass the guard, got ${ttsRes.status}`);

  // /api/call/audio is DELIBERATELY public: Twilio <Play> fetches it with
  // no session cookie. An unknown id is 404, never 401.
  const audio = await audioRoute.GET(
    new Request("http://localhost/api/call/audio?id=0000000000000000")
  );
  assert.equal(audio.status, 404);
});

// --- Public routes stay public ----------------------------------------------

test("receipt verify stays public; retailer confirm needs a retailer session for the owning shop", async () => {
  const unknown = await verifyRoute.GET(
    new Request("http://localhost/api/receipts/verify?code=DM-9999")
  );
  assert.equal(unknown.status, 404);
  assert.equal(((await unknown.json()) as Record<string, unknown>).valid, false);
  const noSession = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    null,
    { invoiceId: invR1, phone: "01710000002", amount: 1000, note: "ok" }
  );
  assert.equal(noSession.res.status, 401, "phone-only access is 401");
  const wrongShop = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    await retailerSessionCookie(shopA),
    { invoiceId: invR1,balanceVersion:1, amount: 10000, note: "ok" }
  );
  assert.equal(wrongShop.res.status, 404, "another shop's invoice is indistinguishable from missing");
  const confirmed = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    await retailerSessionCookie(shopB),
    { invoiceId: invR1,balanceVersion:1, amount: 10000, note: "ok" }
  );
  assert.equal(confirmed.res.status, 201);
  assert.match(String(confirmed.body.message), /balance confirmed/i);
});

// --- Fix 4: Secure cookie in production --------------------------------------

test("session cookie carries Secure in production, not in development", async () => {
  const prev = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const prod = await loginAs("boss", "bosspass1");
    assert.equal(prod.res.status, 200);
    assert.match(prod.res.headers.get("set-cookie") ?? "", /; Secure/);
    assert.match(prod.res.headers.get("set-cookie") ?? "", /HttpOnly/);
    delete process.env.NODE_ENV;
    const dev = await loginAs("boss", "bosspass1");
    assert.equal(dev.res.status, 200);
    assert.doesNotMatch(dev.res.headers.get("set-cookie") ?? "", /; Secure/);
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
  }
});

// --- Fix 5: media-twiml stream token ------------------------------------------

test("media-twiml emits the call's stream token to Twilio, and none without a call", async () => {
  const callId = await db.recordCall(invCall, shopA, "CA-sec-1", "in-progress");
  assert.ok(callId > 0);
  const token = (await db.getCallBySid("CA-sec-1"))?.stream_token ?? "";
  assert.match(token, /^[a-f0-9]{64}$/, "minted token is 64 hex chars");
  const { res, text } = await postForm(
    mediaTwimlRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/call/media-twiml",
    null,
    { CallSid: "CA-sec-1", CallStatus: "in-progress" }
  );
  assert.equal(res.status, 200);
  assert.match(text, /<Stream url="wss:\/\/example\.com:8080\/media">/);
  assert.ok(text.includes(`<Parameter name="streamToken" value="${token}"/>`), "TwiML carries the stored token");

  const unknown = await postForm(
    mediaTwimlRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/call/media-twiml",
    null,
    { CallSid: "CA-no-such-call", CallStatus: "in-progress" }
  );
  assert.equal(unknown.res.status, 200);
  assert.doesNotMatch(unknown.text, /streamToken/, "unknown CallSid gets no token");
  const get = await mediaTwimlRoute.GET(new Request("http://localhost/api/call/media-twiml"));
  assert.equal(get.status, 200);
  assert.doesNotMatch(await get.text(), /streamToken/, "GET (no CallSid) gets no token");
});
