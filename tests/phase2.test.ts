import {grantSharedCapacity} from "./test-helpers.ts";
// Phase 2 (v0.11.0, P1) regression tests. Same tmpdir-DB pattern as
// tests/routes.test.ts: route handlers called directly with Request
// objects, no network, no server.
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
const { schema, db } = await setupTestSchema("phase2");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.NEXT_PUBLIC_APP_URL;
delete process.env.GROQ_API_KEY;

const auth = await import("../lib/auth.ts");
const phones = await import("../lib/phones.ts");
const rules = await import("../lib/rules.ts");
const call = await import("../lib/call.ts");
const twimlRoute = await import("../app/api/call/twiml/route.ts");
const delayRoute = await import("../app/api/promises/delay/route.ts");
const confirmRoute = await import("../app/api/deliveries/confirm/route.ts");
const cashRoute = await import("../app/api/payments/cash/route.ts");
const cashConfirmRoute = await import("../app/api/payments/cash/confirm/route.ts");
const permissionsRoute = await import("../app/api/permissions/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

// Fixture shop/invoices for the TwiML tests below. Created here (top of file):
// a mid-file top-level await once made the runner fire the after() hook early.
const shopT = await db.createShop("Twiml Shop", "01710000021", 50000);
await db.setPermission(shopT, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
const invT1 = await db.createInvoice(shopT, "INV-TW1", 10000, D(8));
const invT2 = await db.createInvoice(shopT, "INV-TW2", 10000, D(8));
await db.recordCall(invT1, shopT, "CA-p2-1", "in-progress");
await db.recordCall(invT2, shopT, "CA-p2-2", "in-progress");

// --- 2a: phone canonicalisation ------------------------------------------

test("2a: +880, 880 and 017 spellings canonicalise to the same value", () => {
  assert.equal(phones.canonicaliseBDPhone("+8801710000001"), "01710000001");
  assert.equal(phones.canonicaliseBDPhone("8801710000001"), "01710000001");
  assert.equal(phones.canonicaliseBDPhone("01710000001"), "01710000001");
  assert.equal(phones.canonicaliseBDPhone("+88017 1000-0001"), "01710000001");
  assert.equal(phones.canonicaliseBDPhone("0171 000 0001"), "01710000001");
});

test("2a: invalid numbers pass through unchanged, never crash", () => {
  assert.equal(phones.canonicaliseBDPhone("12345"), "12345");
  assert.equal(phones.canonicaliseBDPhone("not a phone"), "not a phone");
  assert.equal(phones.canonicaliseBDPhone(""), "");
  assert.equal(phones.canonicaliseBDPhone("+442071234567"), "+442071234567");
});

test("2a: createShop stores the canonical phone", async () => {
  const id = await db.createShop("Canon Shop", "+8801710000099", 50000);
  assert.equal((await db.listShops()).find((s) => s.id === id)?.phone, "01710000099");
  const empty = await db.createShop("No Phone Shop", "", 50000);
  assert.equal((await db.listShops()).find((s) => s.id === empty)?.phone, "");
});

test("2a: ISO week keys — Mon-Sun, Thursday decides the year", () => {
  assert.equal(rules.isoWeekKey("2026-12-07"), "2026-W50"); // Monday
  assert.equal(rules.isoWeekKey("2026-12-12"), "2026-W50"); // Saturday, same week
  assert.equal(rules.isoWeekKey("2026-12-13"), "2026-W50"); // Sunday, still same week
  assert.equal(rules.isoWeekKey("2026-12-14"), "2026-W51"); // next Monday, next week
  assert.equal(rules.isoWeekKey("2025-12-29"), "2026-W01"); // Monday belongs to next year's week 1
  assert.equal(rules.sameIsoWeek("2026-12-07", "2026-12-13"), true);
  assert.equal(rules.sameIsoWeek("2026-12-13", "2026-12-14"), false);
});

test("2a: +880 and 017 shops share one cap; a next-week promise consumes none of this week's cap", async () => {
  // v0.11.0, Phase 3 item 3e: getDb() already ensures distributors 1
  // and 2 exist, so these inserts must tolerate them (OR IGNORE) —
  // the test only needs the ids to exist, not the names.
  await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["D1"]);
  await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT DO NOTHING", ["D2"]);
  // Same retailer under two spellings, two distributors.
  const shopA = await db.createShop("Weekly A", "+8801710000101", 50000);
  const shopB = await db.createShop("Weekly B", "01710000101", 50000);
await grantSharedCapacity(shopA,shopB);
  assert.equal((await db.listShops()).find((s) => s.id === shopA)?.phone, "01710000101");
  const invA = await db.createInvoice(shopA, "INV-W1", 30000, D(0));
  await db.createPromise(invA, 30000, D(0)); // week 2026-W50
  // The +880 spelling sees the 017 lock: one retailer, one cap.
  assert.equal(await db.lockedTotalForShop(shopB, D(0)), 30000);
  // Next week's window (2026-W51) is untouched by this week's lock.
  assert.equal(await db.lockedTotalForShop(shopB, D(2)), 0);
  assert.equal(await db.lockedTotalForShop(shopB, D(8)), 0);
  // ...so a promise for next week locks even though this week is full.
  const invB = await db.createInvoice(shopB, "INV-W2", 30000, D(8));
  const lock = await db.lockPromiseAtomic(invB, 30000, D(2));
  assert.equal(lock.ok, true);
  // But the same amount in the SAME week is still blocked.
  const invC = await db.createInvoice(shopB, "INV-W3", 30000, D(0));
  const blocked = await db.lockPromiseAtomic(invC, 25000, D(0));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, "Exceeds the retailer's weekly cap");
  assert.equal((await db.listPromises()).filter((p) => p.invoice_id === invC).length, 0);
});

test("2a: shops with an empty phone never share a cap", async () => {
  const s1 = await db.createShop("Empty 1", "", 50000);
  const s2 = await db.createShop("Empty 2", "", 50000);
  const i1 = await db.createInvoice(s1, "INV-E1", 10000, D(0));
  await db.createPromise(i1, 10000, D(0));
  assert.equal(await db.lockedTotalForShop(s1, D(0)), 10000);
  assert.equal(await db.lockedTotalForShop(s2, D(0)), 0);
});

// --- 2b: TwiML CallSid ----------------------------------------------------


test("2b: TwiML without a CallSid hangs up and touches nothing", async () => {
  const res = await twimlRoute.POST(
    new Request(`http://localhost/api/call/twiml?invoiceId=${invT1}`, withCsrf( {
      method: "POST",
      body: (() => {
        const f = new FormData();
        f.append("CallStatus", "in-progress");
        return f;
      })(),
    }))
  );
  const text = await res.text();
  assert.match(text, /<Hangup\/>/);
  assert.doesNotMatch(text, /<Gather/);
  assert.deepEqual(await db.getCallHistory((await db.getCallBySid("CA-p2-1"))!.id), []);
});

test("2b: TwiML with a CallSid from a different invoice hangs up and touches neither call", async () => {
  const form = new FormData();
  form.append("CallSid", "CA-p2-2");
  form.append("CallStatus", "in-progress");
  const res = await twimlRoute.POST(
    new Request(`http://localhost/api/call/twiml?invoiceId=${invT1}`, withCsrf( { method: "POST", body: form }))
  );
  const text = await res.text();
  assert.match(text, /<Hangup\/>/);
  assert.doesNotMatch(text, /<Gather/);
  assert.deepEqual(await db.getCallHistory((await db.getCallBySid("CA-p2-2"))!.id), []);
  assert.deepEqual(await db.getCallHistory((await db.getCallBySid("CA-p2-1"))!.id), []);
});

test("2b: TwiML with the right CallSid greets (no Groq key: canned fallback, still a conversation)", async () => {
  const form = new FormData();
  form.append("CallSid", "CA-p2-1");
  form.append("CallStatus", "in-progress");
  const res = await twimlRoute.POST(
    new Request(`http://localhost/api/call/twiml?invoiceId=${invT1}`, withCsrf( { method: "POST", body: form }))
  );
  const text = await res.text();
  assert.match(text, /<Gather input="speech"/);
  // The Gather block itself ends with a no-input <Hangup/> fallback —
  // that is normal TwiML, not the polite-hangup rejection: the rejection
  // doc has NO <Gather> at all.
  assert.doesNotMatch(text, /দুঃখিত, সমস্যা হয়েছে\.<\/Say><Hangup\/>/);
  // The greeting itself is served as <Play> audio when gTTS works and
  // as <Say> text when it does not — either way a greeting is served,
  // so assert the shape, not the literal words (the words are covered
  // by the greetingFallback unit test in tests/calls.test.ts).
  assert.match(text, /<Play>|<Say language="bn-BD">/);
  // No Groq key: the canned Bangla greeting is spoken, not the model's
  // reply — and, like the TwiML route by design, a fallback greeting is
  // not stored in history (the bridge mirrors this exactly).
  assert.deepEqual(await db.getCallHistory((await db.getCallBySid("CA-p2-1"))!.id), []);
});

// --- 2d: default-deny calls ------------------------------------------------

test("2d: a shop with no permission record is NOT callable (403)", async () => {
  const shop = await db.createShop("No Record Shop", "01710000031", 50000);
  const inv = await db.createInvoice(shop, "INV-NR1", 5000, D(8));
  const gate = await call.canPhoneCall(inv);
  assert.equal(gate.ok, false);
  assert.equal((gate as { status: number }).status, 403);
});

test("2d: an explicit grant is callable; an explicit false is not; provenance is recorded", async () => {
  const shop = await db.createShop("Grant Shop", "01710000032", 50000);
  const inv = await db.createInvoice(shop, "INV-G1", 5000, D(8));
  assert.equal((await call.canPhoneCall(inv)).ok, false, "no record yet: blocked");
  // v0.19.0 strict consent: a staff-toggle grant alone does NOT
  // authorise a call — the retailer themself must grant. Only the
  // retailer-channel grant below makes the shop callable.
  await db.setPermission(shop, true, { capturedBy: "boss", scope: "ai-calls" });
  assert.equal((await call.canPhoneCall(inv)).ok, false, "staff toggle alone: still blocked");
  await db.setPermission(shop, true, { capturedBy: "boss", channel: "retailer-in-person", scope: "ai-calls" });
  assert.equal((await call.canPhoneCall(inv)).ok, true);
  const rec = (await db.getPermissionRecords()).get(shop)!;
  assert.equal(rec.calls_allowed, 1);
  assert.equal(rec.captured_by, "boss");
  assert.equal(rec.scope, "ai-calls");
  assert.ok(rec.captured_at, "grant time recorded");
  assert.equal(rec.consent_version, "1", "the recorded grant carries a consent version");
  assert.ok(rec.consent_granted_at, "the recorded grant carries a timestamp");
  await db.setPermission(shop, false, { capturedBy: "retailer" });
  assert.equal((await call.canPhoneCall(inv)).ok, false);
  assert.equal((await db.getPermissionRecords()).get(shop)?.captured_by, "retailer");
});

// --- staff session helpers (same pattern as tests/security.test.ts) --------

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  if (!await db.getUserByUsername("boss2")) {
    const bossId = await db.createUser("boss2", auth.hashPassword("bosspass1"), "admin");
    await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
  }
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss2", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "phase2 fixture login must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

async function postJson(
  handler: (req: Request) => Promise<Response>,
  url: string,
  cookie: string,
  body: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const res = await handler(
    reqWithCookie(url, cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
    })
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

// --- 2e: delivery-derived delay --------------------------------------------

test("2e: delay is derived from the delivery record — 3 days late shifts 3 days", async () => {
  const cookie = await bossSession();
  const shop = await db.createShop("Delay Shop", "01710000041", 50000);
  const inv = await db.createInvoice(shop, "INV-D1", 10000, D(8));
  const prom = await db.createPromise(inv, 10000, D(8));
  // Agreed 2026-12-18, actually delivered 2026-12-21: 3 days late.
  const delivery = await db.recordDelivery(prom, D(9), "10 cartons", 1000, "note", D(6));
  const { res, body } = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId: prom, deliveryId: delivery }
  );
  assert.equal(res.status, 200);
  assert.equal(body.daysLate, 3);
  assert.equal(body.effectiveDate, D(11));
  assert.equal(body.deliveryDate, D(9));
  assert.equal(body.expectedDeliveryDate, D(6));
});

test("2e: early delivery is 0 late days, never negative; days param is 400; delivery of another promise is 400", async () => {
  const cookie = await bossSession();
  const shop = await db.createShop("Delay Shop 2", "01710000042", 50000);
  const inv = await db.createInvoice(shop, "INV-D2", 10000, D(8));
  const prom = await db.createPromise(inv, 10000, D(8));
  const early = await db.recordDelivery(prom, D(4), "5 cartons", 500, "note", D(6));
  const ok = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId: prom, deliveryId: early }
  );
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.daysLate, 0);
  assert.equal(ok.body.effectiveDate, D(8));

  const noAgreed = await db.recordDelivery(prom, D(9), "5 cartons", 500, "note");
  const missing = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId: prom, deliveryId: noAgreed }
  );
  assert.equal(missing.res.status, 400);
  assert.match(String(missing.body.error), /no agreed delivery date/);

  const days = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId: prom, days: 2 }
  );
  assert.equal(days.res.status, 400);

  const otherProm = await db.createPromise(inv, 1000, D(8));
  const wrong = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId: otherProm, deliveryId: early }
  );
  assert.equal(wrong.res.status, 400);
});

test("2e: deliveries/confirm accepts the agreed date and returns the delivery id", async () => {
  const cookie = await bossSession();
  const shop = await db.createShop("Delay Shop 3", "01710000043", 50000);
  const inv = await db.createInvoice(shop, "INV-D3", 10000, D(8));
  const prom = await db.createPromise(inv, 10000, D(8));
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    { promiseId: prom, deliveryDate: _today, expectedDeliveryDate: addDaysISO(_today, -3), products: "10 cartons", price: 1000, evidence: "note" }
  );
  assert.equal(res.status, 201);
  assert.equal(typeof body.id, "number");
  assert.equal((await db.getDeliveryById(body.id as number))?.expected_delivery_date, addDaysISO(_today, -3));
});

// --- 2f: cash idempotency ---------------------------------------------------

test("2f: same idempotency key twice at the db layer → one payment, same id (v0.11.7: records are pending until the owner confirms)", async () => {
  const shop = await db.createShop("Cash Shop", "01710000051", 50000);
  const inv = await db.createInvoice(shop, "INV-C1", 10000, D(8));
  const first = await db.recordCashPaymentAtomic(inv, 4000, "CASH", "CASH · recorded by boss2", "key-2f-1");
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.duplicate, false);
  assert.equal(first.outcome, "pending", "a fresh record is pending, not an installment");
  assert.equal(await db.paidTotalForInvoice(inv), 0, "pending cash counts for nothing");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "OPEN");
  const second = await db.recordCashPaymentAtomic(inv, 4000, "CASH", "CASH · recorded by boss2", "key-2f-1");
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.duplicate, true);
  assert.equal(second.paymentId, first.paymentId);
  assert.equal(second.outcome, "pending");
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === inv).length, 1);
  // A different key is a second payment — also pending.
  const third = await db.recordCashPaymentAtomic(inv, 6000, "CASH", "CASH · recorded by boss2", "key-2f-2");
  assert.equal(third.ok, true);
  if (!third.ok) return;
  assert.equal(third.duplicate, false);
  assert.equal(third.outcome, "pending");
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === inv).length, 2);
  assert.equal(await db.paidTotalForInvoice(inv), 0, "two pending records still count for nothing");
  // The same key for a different amount is a conflict, not a match.
  const conflict = await db.recordCashPaymentAtomic(inv, 9999, "CASH", "CASH · recorded by boss2", "key-2f-1");
  assert.equal(conflict.ok, false);
  // The owner confirms both: 4000 is an installment, 6000 settles.
  const c1 = await db.confirmCashPaymentAtomic(first.paymentId);
  assert.equal(c1.ok, true);
  if (!c1.ok) return;
  assert.equal(c1.outcome, "installment");
  assert.equal(c1.settled, false);
  assert.equal(await db.paidTotalForInvoice(inv), 4000);
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "OPEN");
  const c2 = await db.confirmCashPaymentAtomic(third.paymentId);
  assert.equal(c2.ok, true);
  if (!c2.ok) return;
  assert.equal(c2.outcome, "settled");
  assert.equal(c2.settled, true);
  assert.equal(await db.paidTotalForInvoice(inv), 10000);
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "SETTLED");
  // A duplicate re-record of the now-confirmed first payment reports
  // the confirmed outcome instead of "pending".
  const after = await db.recordCashPaymentAtomic(inv, 4000, "CASH", "CASH · recorded by boss2", "key-2f-1");
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.equal(after.duplicate, true);
  assert.equal(after.paymentId, first.paymentId);
  assert.equal(after.outcome, "installment", "confirmed duplicate reports its confirmed outcome");
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === inv).length, 2, "still two rows");
});

test("2f: cash route — retry with the same key returns the original; missing key is generated and returned", async () => {
  const cookie = await bossSession();
  const shop = await db.createShop("Cash Shop 2", "01710000052", 50000);
  const inv = await db.createInvoice(shop, "INV-C2", 10000, D(8));
  // No key supplied: the server generates one and returns it.
  const first = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    cookie,
    { invoiceId: inv, amount: 10000 }
  );
  assert.equal(first.res.status, 200);
  assert.equal(first.body.outcome, "pending", "v0.11.7: the record is pending until the owner confirms");
  assert.ok(typeof first.body.idempotencyKey === "string" && (first.body.idempotencyKey as string).length > 0);
  assert.equal(first.res.headers.get("idempotency-key"), first.body.idempotencyKey);
  assert.equal(await db.paidTotalForInvoice(inv), 0, "pending cash counts for nothing");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "OPEN");
  // Retry with the generated key, header form: the original result,
  // no second row — even though the record is still pending.
  const retry = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    cookie,
    { invoiceId: inv, amount: 10000 },
    { "Idempotency-Key": first.body.idempotencyKey as string }
  );
  assert.equal(retry.res.status, 200);
  assert.equal(retry.body.paymentId, first.body.paymentId);
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.outcome, "pending");
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === inv).length, 1);
  // The owner confirms it: now it counts, and the invoice settles.
  const confirmed = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    cookie,
    { paymentId: first.body.paymentId }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.outcome, "settled");
  assert.equal(confirmed.body.settled, true);
  assert.equal(await db.paidTotalForInvoice(inv), 10000);
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "SETTLED");
  // A retry of the same key after confirmation returns the original
  // payment with its confirmed outcome — still no second row.
  const retryAfter = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    cookie,
    { invoiceId: inv, amount: 10000 },
    { "Idempotency-Key": first.body.idempotencyKey as string }
  );
  assert.equal(retryAfter.res.status, 200);
  assert.equal(retryAfter.body.paymentId, first.body.paymentId);
  assert.equal(retryAfter.body.duplicate, true);
  assert.equal(retryAfter.body.outcome, "settled");
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === inv).length, 1);
  // Body-field key also works, and a different key is a second payment
  // on a fresh invoice.
  const inv2 = await db.createInvoice(shop, "INV-C3", 5000, D(8));
  const a = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    cookie,
    { invoiceId: inv2, amount: 2000, idempotencyKey: "key-2f-body" }
  );
  assert.equal(a.res.status, 200);
  const b = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    cookie,
    { invoiceId: inv2, amount: 2000, idempotencyKey: "key-2f-body" }
  );
  assert.equal(b.body.paymentId, a.body.paymentId);
  assert.equal((await db.listPayments()).filter((p) => p.invoice_id === inv2).length, 1);
});

// --- 2d: permissions route records the staff user ---------------------------

test("2d: permissions route records who granted it", async () => {
  const cookie = await bossSession();
  const shop = await db.createShop("Perm Route Shop", "01710000061", 50000);
  const { res, body } = await postJson(
    permissionsRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/permissions",
    cookie,
    { shopId: shop, allowed: true }
  );
  assert.equal(res.status, 200);
  assert.equal(body.allowed, true);
  assert.equal((await db.getPermissionRecords()).get(shop)?.captured_by, "boss2");
});
