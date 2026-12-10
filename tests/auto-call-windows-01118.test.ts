// v0.11.18, review P2: the per-distributor call window conflicts
// with the global call window. The scheduler used each distributor's
// window, but the outbound call still checked the global
// CALL_HOURS_START / CALL_HOURS_END — so a distributor window of
// 21:00–23:00 was approved by the scheduler at 21:30 and then refused
// at the dial. DECISION: automatic calls follow the distributor's
// window; manual calls follow the global window.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("auto_call_windows_01118");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (v0.11.12, test 216).
// The GLOBAL window under test: the 09:00–20:00 default. Individual
// tests narrow it further and restore it in finally blocks.
process.env.CALL_HOURS_START = "09:00";
process.env.CALL_HOURS_END = "20:00";
process.env.TWILIO_ACCOUNT_SID = "AC-test";
process.env.TWILIO_AUTH_TOKEN = "tok-test";
process.env.TWILIO_PHONE_NUMBER = "+15551234567";

const autoCall = await import("../lib/auto-call.ts");
const phone = await import("../lib/phone.ts");

after(() => teardownTestSchema(schema, db));

const todayISO = autoCall.dhakaDate(new Date());
function isoDaysAgo(n: number): string {
  const [y, m, d] = todayISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}
function atDhaka(hhmm: string): Date {
  return new Date(`${todayISO}T${hhmm}:00+06:00`);
}
async function mkCallable(number: string, dueISO: string): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Win Shop ${number}`, "01710000051", 50000);
  const inv = await db.createInvoice(shop, number, 10000, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  return { shop, inv };
}
function stubFetch(sid: string): void {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ sid, status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
}

test("Auto tick at 21:30 succeeds on a 21:00–23:00 distributor window, past the 20:00 global end", async () => {
  await db.saveAutoCallSettings({ enabled: true, windowStart: "21:00", windowEnd: "23:00", daysOverdue: 1, maxPerDay: 1 });
  const target = await mkCallable("INV-W1", isoDaysAgo(2));
  const realFetch = globalThis.fetch;
  stubFetch("CA-win-1");
  try {
    const result = await autoCall.runAutoCallTick(atDhaka("21:30"));
    assert.equal(result.ran, true, "the scheduler runs inside the distributor window");
    assert.equal(result.placed, 1, "the call is placed, not refused by the global window");
    const attempt = result.attempts.find((a) => a.invoiceId === target.inv);
    assert.ok(attempt);
    assert.equal(attempt.status, "queued");
    assert.equal(attempt.sid, "CA-win-1");
    const row = await db.getCallBySid("CA-win-1");
    assert.equal(row?.invoice_id, target.inv);
    assert.equal(row?.source, "auto");
  } finally {
    globalThis.fetch = realFetch;
    await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
  }
});

test("Auto tick outside the distributor window still does not run", async () => {
  await db.saveAutoCallSettings({ enabled: true, windowStart: "21:00", windowEnd: "23:00", daysOverdue: 1, maxPerDay: 1 });
  try {
    const target = await mkCallable("INV-W2", isoDaysAgo(2));
    const result = await autoCall.runAutoCallTick(atDhaka("19:00"));
    assert.equal(result.ran, false, "19:00 is outside the 21:00–23:00 distributor window");
    assert.match(result.reason ?? "", /outside the auto-call window/);
    assert.equal((await db.listCallsForInvoice(target.inv)).length, 0, "nothing dialled");
  } finally {
    await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
  }
});

test("Manual call outside the global window is still blocked", async () => {
  // An empty window (00:00–00:00) is outside the hours at every time
  // of day, so this does not depend on when the suite runs.
  process.env.CALL_HOURS_START = "00:00";
  process.env.CALL_HOURS_END = "00:00";
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called for a blocked manual call");
  }) as typeof fetch;
  try {
    const target = await mkCallable("INV-W3", isoDaysAgo(1));
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(target.inv, req);
    assert.equal(result.status, 409);
    assert.match(String(result.body.error), /Outside call hours/);
    assert.equal(fetchCalls, 0, "Twilio is never reached");
    assert.equal((await db.listCallsForInvoice(target.inv)).length, 0, "no call row for a refused dial");
  } finally {
    globalThis.fetch = realFetch;
    process.env.CALL_HOURS_START = "09:00";
    process.env.CALL_HOURS_END = "20:00";
  }
});

test("Manual call inside the global window still dials", async () => {
  process.env.CALL_HOURS_START = "00:00";
  process.env.CALL_HOURS_END = "23:59";
  const realFetch = globalThis.fetch;
  stubFetch("CA-win-2");
  try {
    const target = await mkCallable("INV-W4", isoDaysAgo(1));
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(target.inv, req);
    assert.equal(result.status, 200);
    assert.equal(result.body.sid, "CA-win-2");
    assert.equal((await db.getCallBySid("CA-win-2"))?.source, "manual");
  } finally {
    globalThis.fetch = realFetch;
    process.env.CALL_HOURS_START = "09:00";
    process.env.CALL_HOURS_END = "20:00";
  }
});
