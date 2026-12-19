import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Route handlers run under plain node via the next/server stub + @/
// alias (same pattern as tests/phase2.test.ts) — needed for the
// resolve-route tests below; the lib-level tests do not need it.
register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("calls");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded — hence dynamic imports
// throughout this file. Nothing here touches the shipped database.
// Call-hours window wide open for the route tests (real time in Dhaka
// may be outside 09:00–20:00 when the suite runs).
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
// These tests call lib/phone directly, not the session-guarded route,
// so no login is needed here.
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;

const twilio = await import("../lib/twilio.ts");
const call = await import("../lib/call.ts");
const auth = await import("../lib/auth.ts");
const ttsAudio = await import("../lib/tts-audio.ts");
const phone = await import("../lib/phone.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const resolveRoute = await import("../app/api/disputes/resolve/route.ts");

after(() => teardownTestSchema(schema, db));

// Fixture boss user for the dispute-resolve route tests below. Created here
// (top of file): a mid-file top-level await once made the runner fire after() early.
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

// Seed two shops on the throwaway DB: one callable, one do-not-call.
const shopOk = await db.createShop("Test Shop", "01710000001", 50000);
const invOk = await db.createInvoice(shopOk, "INV-T1", 10000, "2026-12-20");
await db.setPermission(shopOk, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny (Phase 2 item 2d): the callable fixture grants explicitly — a retailer-channel grant, since v0.19.0 strict consent (a staff toggle alone no longer authorises a call)
const shopBlocked = await db.createShop("Blocked Shop", "01710000002", 50000);
const invBlocked = await db.createInvoice(shopBlocked, "INV-T2", 5000, "2026-12-20");
await db.setPermission(shopBlocked, false);
const shopSettled = await db.createShop("Settled Shop", "01710000003", 50000);
const invSettled = await db.createInvoice(shopSettled, "INV-T3", 5000, "2026-12-20");
await db.settleInvoice(invSettled);

test("TwiML greeting plays audio and gathers speech", () => {
  const xml = twilio.buildGreetingTwiml(
    "https://example.com/api/call/audio?id=abcdef0123456789",
    "আসসালামু আলাইকুম",
    "https://example.com/api/call/twiml?invoiceId=1&turn=1"
  );
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Response>'));
  assert.match(xml, /<Play>https:\/\/example\.com\/api\/call\/audio\?id=abcdef0123456789<\/Play>/);
  assert.match(xml, /<Gather input="speech" language="bn-BD"/);
  // The action URL's & must be XML-escaped, or Twilio rejects the document.
  assert.match(xml, /action="https:\/\/example\.com\/api\/call\/twiml\?invoiceId=1&amp;turn=1"/);
  assert.ok(!xml.includes("invoiceId=1&turn"));
});

test("TwiML turn and closing fall back to <Say> without audio", () => {
  const turn = twilio.buildTurnTwiml(null, "কবে দিতে পারবেন?", "https://example.com/api/call/twiml?invoiceId=1");
  assert.match(turn, /<Say language="bn-BD">কবে দিতে পারবেন\?<\/Say>/);
  assert.match(turn, /<Gather input="speech"/);
  assert.doesNotMatch(turn, /<Play>/);
  const closing = twilio.buildClosingTwiml(null, "ধন্যবাদ।");
  assert.match(closing, /<Say language="bn-BD">ধন্যবাদ।<\/Say>/);
  assert.match(closing, /<Hangup\/>/);
});

test("Bangladeshi numbers normalise to E.164", () => {
  assert.equal(twilio.toE164BD("01710000001"), "+8801710000001");
  assert.equal(twilio.toE164BD("8801710000001"), "+8801710000001");
  assert.equal(twilio.toE164BD("+8801710000001"), "+8801710000001");
  assert.equal(twilio.toE164BD("0171 000-0001"), "+8801710000001");
  assert.equal(twilio.toE164BD("12345"), null);
  assert.equal(twilio.toE164BD(""), null);
});

test("Stop phrases are detected in Bangla and English", () => {
  assert.equal(call.isStopRequest("আর ফোন করবেন না, ধন্যবাদ"), true);
  assert.equal(call.isStopRequest("আর কল করবেন না"), true);
  assert.equal(call.isStopRequest("Please don't call me again"), true);
  assert.equal(call.isStopRequest("stop calling"), true);
  assert.equal(call.isStopRequest("হ্যাঁ, হিসাবটা ঠিক আছে"), false);
  assert.equal(call.isStopRequest("I will pay on Monday"), false);
});

test("Call hours default to 09:00–20:00 Dhaka", () => {
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  assert.equal(call.withinCallHours(new Date("2026-11-29T10:00:00+06:00")), true);
  assert.equal(call.withinCallHours(new Date("2026-11-29T08:59:00+06:00")), false);
  assert.equal(call.withinCallHours(new Date("2026-11-29T20:00:00+06:00")), false);
  assert.equal(call.withinCallHours(new Date("2026-11-29T22:30:00+06:00")), false);
  process.env.CALL_HOURS_START = "00:00";
  process.env.CALL_HOURS_END = "23:59";
});

test("Marker parsing strips the marker and keeps the retailer's words", () => {
  const history = [{ role: "user" as const, content: "মাল নষ্ট হয়েছে" }];
  const dispute = call.parseCallAction("দুঃখিত, একজন মানুষ দেখবে। [DISPUTE]", history);
  assert.equal(dispute.action.type, "DISPUTE");
  assert.equal((dispute.action as { detail?: string }).detail, "মাল নষ্ট হয়েছে");
  assert.equal(dispute.reply, "দুঃখিত, একজন মানুষ দেখবে।");
  const promise = call.parseCallAction("ধন্যবাদ। [PROMISE:2026-12-10:5000]", history);
  assert.deepEqual(promise.action, { type: "PROMISE", date: "2026-12-10", amount: 5000 });
  const none = call.parseCallAction("কবে দিতে পারবেন? [NONE]", history);
  assert.deepEqual(none.action, { type: "NONE" });
});

test("Audio ids are stable content hashes and paths cannot be walked", () => {
  const id = ttsAudio.audioIdForText("আসসালামু আলাইকুম");
  assert.match(id, /^[a-f0-9]{16}$/);
  assert.equal(ttsAudio.audioIdForText("আসসালামু আলাইকুম"), id);
  assert.notEqual(ttsAudio.audioIdForText("অন্য কথা"), id);
  assert.ok((ttsAudio.speechFilePath(id) ?? "").endsWith(`${id}.mp3`));
  assert.equal(ttsAudio.speechFilePath("../etc/passwd"), null);
  assert.equal(ttsAudio.speechFilePath(""), null);
});

test("Call log records, updates and replays history", async () => {
  // Batch 2, v0.13.0 (audit J-P1-08): this test records a call
  // directly in the log, and a recorded manual row counts toward the
  // shop's one-call day — so it uses its own throwaway shop instead
  // of invOk, or the outbound test below would be refused the cap
  // for a call this test placed. It only tests the call-log
  // functions, so the fixture change weakens nothing.
  const logShop = await db.createShop("Call Log Shop", "01710000009", 50000);
  const logInv = await db.createInvoice(logShop, "INV-LOG", 5000, "2026-12-20");
  const id = await db.recordCall(logInv, logShop, "CA-test-1", "queued");
  assert.equal((await db.getCallBySid("CA-test-1"))?.invoice_id, logInv);
  await db.updateCallStatus("CA-test-1", "in-progress");
  assert.equal((await db.getCallBySid("CA-test-1"))?.status, "in-progress");
  await db.appendCallTurn(id, "assistant", "আসসালামু আলাইকুম");
  await db.appendCallTurn(id, "user", "হ্যাঁ, ঠিক আছে");
  assert.deepEqual(await db.getCallHistory(id), [
    { role: "assistant", content: "আসসালামু আলাইকুম" },
    { role: "user", content: "হ্যাঁ, ঠিক আছে" },
  ]);
  await db.setCallOutcome(id, "promise_locked");
  const rows = await db.listCallsForInvoice(logInv);
  assert.equal(rows[0].outcome, "promise_locked");
  assert.equal(await db.getCallBySid("CA-nope"), null);
});

test("Twilio webhook signatures validate (HMAC-SHA1)", () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const url = "https://example.com/api/call/status";
  const params = { CallSid: "CA1", CallStatus: "completed" };
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  const expected = createHmac("sha1", "test-token").update(data).digest("base64");
  try {
    assert.equal(twilio.validateTwilioSignature(url, params, expected), true);
    assert.equal(twilio.validateTwilioSignature(url, params, "bogus"), false);
    // Configured + missing header is a forgery, not local testing (v0.10.1,
    // security fix 2): Twilio always sends the header, so its absence
    // while keys are set must fail.
    assert.equal(twilio.validateTwilioSignature(url, params, null), false);
  } finally {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
  // Unconfigured (no keys at all): nothing to check against — allowed,
  // local development only.
  assert.equal(twilio.validateTwilioSignature(url, params, null), true);
  assert.equal(twilio.validateTwilioSignature(url, params, "anything"), true);
});

test("Outbound refuses a do-not-call shop before any Twilio call", async () => {
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called for a blocked shop");
  }) as typeof fetch;
  try {
    // The route is a thin wrapper around this function (same gates, same
    // order); route modules themselves cannot run under plain node
    // because they import next/server and the @/ alias, so the live
    // smoke test covers the HTTP layer and this covers the logic.
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(invBlocked, req);
    assert.equal(result.status, 403);
    assert.equal(fetchCalls, 0);
    assert.match(String(result.body.error), /No permission/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Outbound without Twilio credentials answers a clean 503", async () => {
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called without credentials");
  }) as typeof fetch;
  try {
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(invOk, req);
    assert.equal(result.status, 503);
    assert.equal(fetchCalls, 0);
    assert.match(String(result.body.error), /not configured/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Outbound places a call through Twilio and logs it", async () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const calls: { url: string; body: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: URLSearchParams }) => {
    calls.push({ url, body: init.body.toString() });
    return new Response(JSON.stringify({ sid: "CA-placed-1", status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(invOk, req);
    assert.equal(result.status, 200);
    assert.equal(result.body.sid, "CA-placed-1");
    assert.equal(result.body.to, "+8801710000001");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.twilio\.com\/2010-04-01\/Accounts\/AC-test\/Calls\.json/);
    assert.match(calls[0].body, /To=%2B8801710000001/);
    const row = await db.getCallBySid("CA-placed-1");
    assert.equal(row?.invoice_id, invOk);
    assert.equal(row?.status, "queued");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("Status callback only writes the call log — never an invoice", async () => {
  const applied = await phone.applyCallStatusUpdate({
    CallSid: "CA-placed-1",
    CallStatus: "completed",
    CallDuration: "95",
  });
  assert.equal(applied, true);
  const row = await db.getCallBySid("CA-placed-1");
  assert.equal(row?.status, "completed");
  assert.equal(row?.duration, 95);
  // The invoice is untouched: still OPEN, no promise locked by the callback.
  const inv = (await db.listInvoices()).find((i) => i.id === invOk);
  assert.equal(inv?.status, "OPEN");
  assert.equal((await db.listPromises()).filter((p) => p.invoice_id === invOk).length, 0);
  // Unknown SID: no crash, no row, returns false.
  assert.equal(await phone.applyCallStatusUpdate({ CallSid: "CA-nope", CallStatus: "completed" }), false);
});

test("Greeting fallback composes into valid TwiML without Groq or gTTS", async () => {
  // When the model cannot be reached, the TwiML handler falls back to a
  // canned Bangla greeting (spoken via <Say> when gTTS is also
  // unavailable). The HTTP layer of /api/call/twiml is covered by the
  // live smoke test; this covers the content it serves.
  const gate = await call.canPhoneCall(invOk);
  assert.equal(gate.ok, true);
  if (!gate.ok) return;
  const greeting = await call.greetingFallback(gate.invoice, gate.shop);
  assert.match(greeting, /আসসালামু আলাইকুম/);
  assert.doesNotMatch(greeting, /INV-T1/, "no invoice identifier leaves for speech synthesis");
  assert.match(greeting, /10,000/);
  const xml = twilio.buildGreetingTwiml(null, greeting, "https://example.com/api/call/twiml?invoiceId=1");
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Response>'));
  assert.match(xml, /<Gather input="speech" language="bn-BD"/);
  assert.match(xml, /আসসালামু আলাইকুম/);
});

// --- Dispute resolve with a "what we agreed" note --------------------------
// (smooth dispute flow, 2026-12-01: resolving records the agreement and
// reopens the invoice; the Dispute-First Gate is untouched — payment-ask
// calls stay blocked while a dispute is open.)


function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie as string;
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

async function disputedFixture(number: string): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Dispute Shop ${number}`, "01710000021", 50000);
  const inv = await db.createInvoice(shop, number, 8000, "2026-12-20");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // permission granted via a retailer channel, so the dispute is the only blocker (v0.19.0 strict consent: a staff toggle alone no longer authorises a call)
  await db.openDispute(inv, "goods were damaged", "OTHER");
  return { shop, inv };
}

test("Dispute resolve with a note persists it and reopens the invoice", async () => {
  const { inv } = await disputedFixture("INV-D1");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "DISPUTED");
  await db.resolveDispute(inv, "2 cartons damaged — deduct ৳400");
  assert.equal(await db.getResolutionNote(inv), "2 cartons damaged — deduct ৳400");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "OPEN");
  // The gate lifts with the invoice: payment-ask calls are allowed again.
  assert.equal((await call.canPhoneCall(inv)).ok, true);
});

test("Dispute resolve trims the note and caps it at 500 chars", async () => {
  const { inv } = await disputedFixture("INV-D2");
  await db.resolveDispute(inv, "  padded note  ");
  assert.equal(await db.getResolutionNote(inv), "padded note");
  const { inv: invLong } = await disputedFixture("INV-D3");
  await db.resolveDispute(invLong, "x".repeat(600));
  assert.equal((await db.getResolutionNote(invLong))?.length, 500);
});

test("Dispute resolve without a note still works and stores nothing", async () => {
  const { inv } = await disputedFixture("INV-D4");
  await db.resolveDispute(inv);
  assert.equal(await db.getResolutionNote(inv), null);
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "OPEN");
  // Whitespace-only is the same as no note.
  const { inv: invBlank } = await disputedFixture("INV-D5");
  await db.resolveDispute(invBlank, "   ");
  assert.equal(await db.getResolutionNote(invBlank), null);
  assert.equal((await db.listInvoices()).find((i) => i.id === invBlank)?.status, "OPEN");
});

test("Resolve route requires an outcome and reason; the decision note is stored", async () => {
  const cookie = await bossSession();
  const { inv } = await disputedFixture("INV-D6");
  const res = await resolveRoute.POST(
    reqWithCookie("http://localhost/api/disputes/resolve", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: inv, outcome: "partly_upheld", note: "2 cartons damaged — deduct ৳400" }),
    })
  );
  assert.equal(res.status, 200);
  assert.match(await db.getResolutionNote(inv), /2 cartons damaged — deduct ৳400$/);
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.status, "OPEN");

  // A non-string note is no reason at all — the decision is refused
  // and the dispute stays open (no outcome/reason bypass).
  const { inv: invNum } = await disputedFixture("INV-D7");
  const resNum = await resolveRoute.POST(
    reqWithCookie("http://localhost/api/disputes/resolve", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invNum, outcome: "upheld", note: 123 }),
    })
  );
  assert.equal(resNum.status, 400);
  assert.equal(await db.getResolutionNote(invNum), null);
  assert.equal((await db.listInvoices()).find((i) => i.id === invNum)?.status, "DISPUTED");
});

test("Resolve route still 409s on a non-disputed invoice and 404s on an unknown one", async () => {
  const cookie = await bossSession();
  // OPEN, never disputed.
  const resOpen = await resolveRoute.POST(
    reqWithCookie("http://localhost/api/disputes/resolve", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invOk }),
    })
  );
  assert.equal(resOpen.status, 409);
  assert.match((await resOpen.json()).error, /no open dispute/);
  // Already resolved once: a second resolve is a 409, not a silent no-op.
  const { inv } = await disputedFixture("INV-D8");
  const first = await resolveRoute.POST(
    reqWithCookie("http://localhost/api/disputes/resolve", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: inv, outcome: "not_upheld", note: "Checked the delivery note — balance stands" }),
    })
  );
  assert.equal(first.status, 200);
  const second = await resolveRoute.POST(
    reqWithCookie("http://localhost/api/disputes/resolve", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: inv }),
    })
  );
  assert.equal(second.status, 409);
  // Unknown invoice.
  const resMissing = await resolveRoute.POST(
    reqWithCookie("http://localhost/api/disputes/resolve", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: 999999 }),
    })
  );
  assert.equal(resMissing.status, 404);
});

test("Dispute-First Gate still blocks payment-ask calls while disputed", async () => {
  const { inv } = await disputedFixture("INV-D9");
  // The shared gate itself: not-ok, 409, "Dispute open".
  const gate = await call.canPhoneCall(inv);
  assert.equal(gate.ok, false);
  if (gate.ok) return;
  assert.equal(gate.status, 409);
  assert.match(gate.error, /Dispute open/);
  // The outbound path runs the same gate first — Twilio is never reached.
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called for a disputed invoice");
  }) as typeof fetch;
  try {
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(inv, req);
    assert.equal(result.status, 409);
    assert.match(String(result.body.error), /Dispute open/);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
  // After a human resolves it, the gate lifts — the call path is open again.
  await db.resolveDispute(inv, "agreed to deduct ৳400");
  assert.equal((await call.canPhoneCall(inv)).ok, true);
});
