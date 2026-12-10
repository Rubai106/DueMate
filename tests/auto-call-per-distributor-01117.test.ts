import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("auto_call_per_distributor_01117");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. Nothing here touches
// the shipped database.
process.env.CALL_HOURS_START = "10:00";
process.env.CALL_HOURS_END = "18:00";
process.env.AUTO_CALL_TICK_SECRET = "test-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;

const auth = await import("../lib/auth.ts");
const autoCall = await import("../lib/auto-call.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const settingsRoute = await import("../app/api/calls/auto/settings/route.ts");

after(() => teardownTestSchema(schema, db));

// Dates are relative to the real current Dhaka date, so the suite
// stays green on any day it runs - never a hardcoded 2026-12-01.
// Pure UTC date arithmetic: no dependence on the runtime timezone.
const todayISO = autoCall.dhakaDate(new Date());
function isoShift(days: number): string {
  const [y, m, d] = todayISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function isoDaysAgo(n: number): string {
  return isoShift(-n);
}
function atDhaka(hhmm: string): Date {
  return new Date(`${todayISO}T${hhmm}:00+06:00`);
}

async function mkCallable(number: string, dueISO: string, amount = 10000): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Auto Shop ${number}`, "01710000031", 50000);
  const inv = await db.createInvoice(shop, number, amount, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny: the callable fixture grants explicitly — retailer channel, since v0.19.0 strict consent
  return { shop, inv };
}

async function mkCallableD2(number: string, dueISO: string, amount = 10000): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Auto Shop ${number}`, "01710000032", 50000, 2);
  const inv = await db.createInvoice(shop, number, amount, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  return { shop, inv };
}

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function sessionFor(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  assert.equal(res.status, 200, `fixture login for ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie as string;
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("Cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

// One admin per distributor, so the settings routes can be exercised as each.
const boss1Id = await db.createUser("boss1", auth.hashPassword("boss1pass"), "admin", 1);
await db.setUserPassword(boss1Id, auth.hashPassword("boss1pass"), new Date().toISOString());
const boss2Id = await db.createUser("boss2", auth.hashPassword("boss2pass"), "admin", 2);
await db.setUserPassword(boss2Id, auth.hashPassword("boss2pass"), new Date().toISOString());

test("Settings API: a Distributor 1 admin reads and writes only distributor 1, never distributor 2 (v0.11.17)", async () => {
  await db.saveAutoCallSettings({ enabled: true, windowStart: "09:00", windowEnd: "17:00", daysOverdue: 2, maxPerDay: 3 }, 1);
  await db.saveAutoCallSettings({ enabled: false, windowStart: "08:00", windowEnd: "12:00", daysOverdue: 5, maxPerDay: 1 }, 2);
  try {
    const boss1Cookie = await sessionFor("boss1", "boss1pass");
    const read1 = await settingsRoute.GET(reqWithCookie("http://localhost/api/calls/auto/settings", boss1Cookie));
    assert.equal(read1.status, 200);
    const body1 = (await read1.json()) as { settings: { windowStart: string; daysOverdue: number }; role: string };
    assert.equal(body1.settings.windowStart, "09:00");
    assert.equal(body1.settings.daysOverdue, 2);
    assert.equal(body1.role, "admin");
    const write1 = await settingsRoute.POST(
      reqWithCookie("http://localhost/api/calls/auto/settings", boss1Cookie, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ windowStart: "10:00" }),
      })
    );
    assert.equal(write1.status, 200);
    // Distributor 1 changed, distributor 2 untouched.
    assert.equal((await db.getAutoCallSettings(1)).windowStart, "10:00");
    assert.equal((await db.getAutoCallSettings(2)).windowStart, "08:00");
    assert.equal((await db.getAutoCallSettings(2)).daysOverdue, 5);
    const boss2Cookie = await sessionFor("boss2", "boss2pass");
    const read2 = await settingsRoute.GET(reqWithCookie("http://localhost/api/calls/auto/settings", boss2Cookie));
    assert.equal(read2.status, 200);
    const body2 = (await read2.json()) as { settings: { windowStart: string } };
    assert.equal(body2.settings.windowStart, "08:00");
    const write2 = await settingsRoute.POST(
      reqWithCookie("http://localhost/api/calls/auto/settings", boss2Cookie, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ windowStart: "07:00" }),
      })
    );
    assert.equal(write2.status, 200);
    // Distributor 2 changed, distributor 1 untouched.
    assert.equal((await db.getAutoCallSettings(2)).windowStart, "07:00");
    assert.equal((await db.getAutoCallSettings(1)).windowStart, "10:00");
  } finally {
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
  }
});

test("Tick: each distributor runs on its own window (v0.11.17)", async () => {
  // Batch 2, v0.13.0 (audit J-P0-04): a staff tick with no provider
  // no longer runs — so this scoping test now configures a provider
  // and injects a stub dial (no network) to reach the dial step. The
  // window assertions are unchanged.
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const stubDial = async () => ({ status: 200, body: { status: "queued", sid: "CA-perdist-1" } });
  const p1 = await mkCallable("INV-P1", isoDaysAgo(2));
  const p2 = await mkCallableD2("INV-P2", isoDaysAgo(2));
  await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 5 }, 1);
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 5 }, 2);
  try {
    // 08:00 Dhaka is outside distributor 1 window but inside distributor 2 window.
    const d1Early = await autoCall.runAutoCallTick(atDhaka("08:00"), stubDial, 1);
    assert.equal(d1Early.ran, false);
    assert.match(d1Early.reason ?? "", /outside the auto-call window/);
    const d2Early = await autoCall.runAutoCallTick(atDhaka("08:00"), stubDial, 2);
    assert.equal(d2Early.ran, true);
    assert.ok(d2Early.attempts.some((a) => a.invoiceNumber === "INV-P2"));
    assert.ok(!d2Early.attempts.some((a) => a.invoiceNumber === "INV-P1"));
    const globalEarly = await autoCall.runAutoCallTick(atDhaka("08:00"), stubDial);
    assert.equal(globalEarly.ran, true);
    assert.ok(globalEarly.attempts.some((a) => a.invoiceNumber === "INV-P2"));
    assert.ok(!globalEarly.attempts.some((a) => a.invoiceNumber === "INV-P1"));
    // 12:00 Dhaka is inside both windows.
    const d1Noon = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 1);
    assert.equal(d1Noon.ran, true);
    assert.ok(d1Noon.attempts.some((a) => a.invoiceNumber === "INV-P1"));
  } finally {
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("Tick: each distributor runs on its own days-overdue (v0.11.17)", async () => {
  // Batch 2, v0.13.0 (audit J-P0-04): provider + stub dial, as above.
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const stubDial = async () => ({ status: 200, body: { status: "queued", sid: "CA-perdist-2" } });
  const p3 = await mkCallable("INV-P3", isoDaysAgo(2));
  const p4 = await mkCallableD2("INV-P4", isoDaysAgo(2));
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 5 }, 1);
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 5, maxPerDay: 5 }, 2);
  try {
    // Two days overdue meets distributor 1 threshold (1) but not distributor 2 threshold (5).
    const sel1 = await autoCall.selectAutoCallCandidates(atDhaka("12:00"), await db.getAutoCallSettings(1), 1);
    assert.ok(sel1.due.some((d) => d.invoice.number === "INV-P3"));
    const sel2 = await autoCall.selectAutoCallCandidates(atDhaka("12:00"), await db.getAutoCallSettings(2), 2);
    assert.ok(!sel2.due.some((d) => d.invoice.number === "INV-P4"));
    const d1Run = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 1);
    assert.ok(d1Run.attempts.some((a) => a.invoiceNumber === "INV-P3"));
    const d2Run = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 2);
    assert.ok(!d2Run.attempts.some((a) => a.invoiceNumber === "INV-P4"));
  } finally {
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("Tick: each distributor runs on its own max-per-day (v0.11.17)", async () => {
  const p5 = await mkCallable("INV-P5", isoDaysAgo(2));
  const p6 = await mkCallableD2("INV-P6", isoDaysAgo(2));
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 1 }, 1);
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 2 }, 2);
  try {
    const first = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.ok(first.attempts.some((a) => a.invoiceNumber === "INV-P5"));
    assert.ok(first.attempts.some((a) => a.invoiceNumber === "INV-P6"));
    const second = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.ok(!second.attempts.some((a) => a.invoiceNumber === "INV-P5"));
    assert.ok(second.attempts.some((a) => a.invoiceNumber === "INV-P6"));
  } finally {
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
  }
});

test("Seed: a fresh database gets a default auto-call settings row for each distributor (v0.11.17)", async () => {
  // v0.18.0: the old version ran the real seed script against a
  // throwaway SQLite file. The seed now writes Postgres and has no
  // schema switch, so it is never run from a test. What the seed
  // relied on is migration 0002 (the distributor-1 row, column
  // defaults) plus startup maintenance (one row per other distributor,
  // copied from distributor 1) — recreated here from the same starting
  // state, then asserted. This is the last test in the file, so
  // resetting the rows cannot disturb the tests above it.
  await db.getPool().query("DELETE FROM auto_call_settings");
  await db.getPool().query("INSERT INTO auto_call_settings (distributor_id) VALUES (1)");
  await db.ensurePerDistributorAutoCallSettings();
  const rows = (
    await db.getPool().query(
      "SELECT distributor_id, enabled, window_start, window_end, days_overdue, max_per_day FROM auto_call_settings ORDER BY distributor_id"
    )
  ).rows as unknown as {
    distributor_id: number;
    enabled: number;
    window_start: string;
    window_end: string;
    days_overdue: number;
    max_per_day: number;
  }[];
  assert.deepEqual(
    rows.map((r) => r.distributor_id),
    [1, 2]
  );
  for (const r of rows) {
    assert.equal(Number(r.enabled), 0, "disabled by default");
    assert.equal(r.window_start, "10:00");
    assert.equal(r.window_end, "18:00");
    assert.equal(r.days_overdue, 1);
    assert.equal(r.max_per_day, 1);
  }
});