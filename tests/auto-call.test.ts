import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Route handlers run under plain node via the next/server stub + @/
// alias (same pattern as tests/calls.test.ts) — needed for the tick /
// settings / recent route tests below; the lib-level tests do not
// need it. All dynamic imports are at the TOP of this file: a
// mid-file top-level await once made the runner fire the after()
// hook early (v0.11.12, test 216) — never again.
register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("auto_call");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. Nothing here touches
// the shipped database.
// Manual call hours wide open (the auto window is the setting under
// test, not CALL_HOURS_*).
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.AUTO_CALL_TICK_SECRET = "test-tick-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;

const auth = await import("../lib/auth.ts");
const autoCall = await import("../lib/auto-call.ts");
const phone = await import("../lib/phone.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const tickRoute = await import("../app/api/calls/auto/tick/route.ts");
const settingsRoute = await import("../app/api/calls/auto/settings/route.ts");
const recentRoute = await import("../app/api/calls/auto/recent/route.ts");

after(() => teardownTestSchema(schema, db));

// Fixture users for the route-auth tests below. Created here (top of file):
// a mid-file top-level await once made the runner fire the after() hook early.
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffId = await db.createUser("sr1", auth.hashPassword("staffpass1"), "staff");
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());

// Dates are relative to the real current Dhaka date, so the suite
// stays green on any day it runs — never a hardcoded 2026-12-01.
// Pure UTC date arithmetic: no dependence on the runtime timezone.
const todayISO = autoCall.dhakaDate(new Date());
function isoShift(days: number): string {
  const [y, m, d] = todayISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function isoDaysAgo(n: number): string {
  return isoShift(-n);
}
function isoDaysAhead(n: number): string {
  return isoShift(n);
}
function atDhaka(hhmm: string): Date {
  return new Date(`${todayISO}T${hhmm}:00+06:00`);
}

async function mkCallable(number: string, dueISO: string, amount = 10000): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Auto Shop ${number}`, "01710000031", 50000);
  const inv = await db.createInvoice(shop, number, amount, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny: the callable fixture grants explicitly — retailer channel, since v0.19.0 strict consent (a staff toggle alone no longer authorises a call)
  return { shop, inv };
}

test("Auto-call settings default to 10:00–18:00, 1 day overdue, 1 per day, DISABLED (v0.11.16: safe default)", async () => {
  assert.deepEqual(await db.getAutoCallSettings(), {
    enabled: false,
    windowStart: "10:00",
    windowEnd: "18:00",
    daysOverdue: 1,
    maxPerDay: 1,
  });
});

test("Auto-call settings save and persist; out-of-range values clamp", async () => {
  const saved = await db.saveAutoCallSettings({ windowStart: "09:30", daysOverdue: 3, maxPerDay: 2 });
  assert.equal(saved.windowStart, "09:30");
  assert.equal(saved.daysOverdue, 3);
  assert.equal(saved.maxPerDay, 2);
  assert.deepEqual(await db.getAutoCallSettings(), saved);
  const clamped = await db.saveAutoCallSettings({ daysOverdue: 99, maxPerDay: 99, windowStart: "25:00" });
  assert.equal(clamped.daysOverdue, 30);
  assert.equal(clamped.maxPerDay, 5);
  assert.equal(clamped.windowStart, "09:30"); // invalid window keeps the old value
  await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
});

test("Auto-call window respects the settings, including overnight", async () => {
  const s = { enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 };
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("10:00"), s), true);
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("12:30"), s), true);
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("09:59"), s), false);
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("18:00"), s), false);
  const overnight = { ...s, windowStart: "22:00", windowEnd: "06:00" };
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("23:00"), overnight), true);
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("05:00"), overnight), true);
  assert.equal(await autoCall.withinAutoCallWindow(atDhaka("12:00"), overnight), false);
});

test("Selection picks overdue invoices and skips the rest with reasons", async () => {
  const due = await mkCallable("INV-A1", isoDaysAgo(2));
  const notYet = await mkCallable("INV-A2", isoDaysAgo(0)); // due today, 0 days overdue
  const future = await mkCallable("INV-A3", isoDaysAhead(3));
  const blocked = await mkCallable("INV-A4", isoDaysAgo(5));
  await db.setPermission(blocked.shop, false); // do-not-call
  const disputed = await mkCallable("INV-A5", isoDaysAgo(5));
  await db.openDispute(disputed.inv, "goods were damaged", "OTHER");
  const settled = await mkCallable("INV-A6", isoDaysAgo(5));
  await db.settleInvoice(settled.inv);

  const sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
  const dueIds = sel.due.map((d) => d.invoice.id);
  assert.ok(dueIds.includes(due.inv), "2 days overdue is due");
  assert.ok(!dueIds.includes(notYet.inv), "due today is not 1 day overdue yet");
  assert.ok(!dueIds.includes(future.inv), "not due yet");
  assert.ok(!dueIds.includes(blocked.shop) && !dueIds.includes(blocked.inv), "do-not-call is skipped");
  assert.ok(!dueIds.includes(disputed.inv), "disputed is skipped");
  assert.ok(!dueIds.includes(settled.inv), "settled is skipped");
  const reasons = new Map(sel.skipped.map((s) => [s.invoice.id, s.reason]));
  assert.match(reasons.get(blocked.inv) ?? "", /No permission/);
  assert.match(reasons.get(disputed.inv) ?? "", /Dispute open/);
  assert.match(reasons.get(settled.inv) ?? "", /settled/);
  assert.match(reasons.get(future.inv) ?? "", /not due yet/);
});

test("An active promise blocks the auto-call; an expired one does not", async () => {
  const promised = await mkCallable("INV-A7", isoDaysAgo(4));
  await db.lockPromiseAtomic(promised.inv, 5000, isoDaysAhead(2)); // LOCKED, date in the future
  const expired = await mkCallable("INV-A8", isoDaysAgo(4));
  await db.lockPromiseAtomic(expired.inv, 5000, isoDaysAgo(1)); // LOCKED, date already passed
  const sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
  const dueIds = sel.due.map((d) => d.invoice.id);
  assert.ok(!dueIds.includes(promised.inv), "active promise blocks");
  assert.ok(dueIds.includes(expired.inv), "expired promise does not block");
  const reason = sel.skipped.find((s) => s.invoice.id === promised.inv)?.reason ?? "";
  assert.match(reason, /active promise/);
});

test("Once-per-day counts auto attempts only, up to maxPerDay", async () => {
  const one = await mkCallable("INV-A9", isoDaysAgo(3));
  await db.recordCall(one.inv, one.shop, "", "failed", { source: "auto", outcome: "no_provider" });
  let sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
  assert.ok(!sel.due.some((d) => d.invoice.id === one.inv), "one auto attempt today is the daily cap");

  const two = await mkCallable("INV-A10", isoDaysAgo(3));
  await db.recordCall(two.inv, two.shop, "CA-manual-1", "completed", { source: "manual" });
  sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
  assert.ok(sel.due.some((d) => d.invoice.id === two.inv), "a manual call does not count toward the auto cap");

  // With maxPerDay 2, one auto attempt still leaves room; two do not.
  await db.saveAutoCallSettings({ maxPerDay: 2 });
  try {
    sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
    assert.ok(sel.due.some((d) => d.invoice.id === two.inv), "1 of 2 auto calls used — still due");
    await db.recordCall(two.inv, two.shop, "", "failed", { source: "auto", outcome: "no_provider" });
    sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
    assert.ok(sel.due.some((d) => d.invoice.id === two.inv), "1 auto + 1 manual — still due under max 2");
    await db.recordCall(two.inv, two.shop, "", "failed", { source: "auto", outcome: "no_provider" });
    sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
    assert.ok(!sel.due.some((d) => d.invoice.id === two.inv), "2 auto attempts today is the cap");
  } finally {
    await db.saveAutoCallSettings({ maxPerDay: 1 });
  }
});

test("Tick does nothing when disabled or outside the window", async () => {
  const autoBefore = (await db.listRecentCalls(50)).filter((c) => c.source === "auto").length;
  await db.saveAutoCallSettings({ enabled: false });
  try {
    const off = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.equal(off.ran, false);
    assert.match(off.reason ?? "", /disabled/);
    assert.equal(off.attempted, 0);
  } finally {
    await db.saveAutoCallSettings({ enabled: true });
  }
  const early = await autoCall.runAutoCallTick(atDhaka("08:00"));
  assert.equal(early.ran, false);
  assert.match(early.reason ?? "", /outside the auto-call window/);
  // Neither tick placed or logged anything.
  assert.equal((await db.listRecentCalls(50)).filter((c) => c.source === "auto").length, autoBefore);
});

test("Tick without a provider logs failed attempts — never a pretend call", async () => {
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called without a provider");
  }) as typeof fetch;
  try {
    const target = await mkCallable("INV-A11", isoDaysAgo(2));
    const result = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.equal(result.ran, true);
    assert.equal(fetchCalls, 0);
    const attempt = result.attempts.find((a) => a.invoiceId === target.inv);
    assert.ok(attempt, "the due invoice was attempted");
    assert.equal(attempt.status, "failed");
    assert.equal(attempt.outcome, "no_provider");
    assert.equal(attempt.sid, "");
    // The failed attempt is in the log, and the once-per-day rule
    // counts it — a second tick the same day does not retry it.
    const rows = await db.listCallsForInvoice(target.inv);
    assert.equal(rows[0]?.status, "failed");
    assert.equal(rows[0]?.outcome, "no_provider");
    assert.equal(rows[0]?.source, "auto");
    const again = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.ok(!again.attempts.some((a) => a.invoiceId === target.inv), "no re-dial the same day");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("Tick with a provider places the call and logs the SID as auto", async () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ sid: "CA-auto-1", status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const target = await mkCallable("INV-A12", isoDaysAgo(2));
    const result = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.equal(result.ran, true);
    const attempt = result.attempts.find((a) => a.invoiceId === target.inv);
    assert.ok(attempt);
    assert.equal(attempt.status, "queued");
    assert.equal(attempt.sid, "CA-auto-1");
    const row = await db.getCallBySid("CA-auto-1");
    assert.equal(row?.invoice_id, target.inv);
    assert.equal(row?.source, "auto");
    assert.equal(row?.status, "queued");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("Tick with a distributor id reports attempted as the tenant-filtered count (v0.11.17)", async () => {
  // Batch 2, v0.13.0 (audit J-P0-04): a staff tick with no provider
  // no longer runs — so this scoping test now configures a provider
  // and injects a stub dial (no network) to reach the dial step. The
  // tenant-filtered attempted count is unchanged.
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const stubDial = async () => ({ status: 200, body: { status: "queued", sid: "CA-tenant-count" } });
  const before = await db.getAutoCallSettings();
  await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
  try {
    // One due invoice per distributor, both callable, neither called yet.
    const d1 = await mkCallable("INV-A16", isoDaysAgo(2));
    const d2Shop = await db.createShop("Auto Shop D2", "01710000032", 50000, 2);
    const d2Inv = await db.createInvoice(d2Shop, "INV-A17", 10000, isoDaysAgo(2));
    await db.setPermission(d2Shop, true, { capturedBy: "retailer", channel: "retailer-phone" });
    const sel = await autoCall.selectAutoCallCandidates(atDhaka("12:00"));
    assert.ok(sel.due.some((d) => d.invoice.id === d1.inv), "the distributor-1 invoice is due");
    assert.ok(sel.due.some((d) => d.invoice.id === d2Inv), "the distributor-2 invoice is due");
    const d1Count = sel.due.filter((d) => (d.shop?.distributor_id ?? 1) === 1).length;
    const result = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 1);
    assert.equal(result.ran, true);
    // attempted is the tenant-filtered count, not the all-distributor total.
    assert.equal(result.attempted, d1Count, "attempted counts only distributor-1 due invoices");
    assert.ok(result.attempted < sel.due.length, "a distributor-2 due invoice is not counted");
    assert.ok(result.attempts.some((a) => a.invoiceId === d1.inv), "the distributor-1 invoice was attempted");
    assert.ok(!result.attempts.some((a) => a.invoiceId === d2Inv), "the distributor-2 invoice was not attempted");
    assert.equal(
      (await db.listCallsForInvoice(d2Inv)).filter((c) => c.source === "auto").length,
      0,
      "no auto call was logged for the distributor-2 invoice"
    );
  } finally {
    await db.saveAutoCallSettings(before);
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("Manual outbound still logs as manual — the auto flag is not leaked", async () => {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ sid: "CA-manual-2", status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const target = await mkCallable("INV-A13", isoDaysAgo(1));
    const req = new Request("http://localhost:3000/api/call/outbound", withCsrf( { method: "POST" }));
    const result = await phone.requestPhoneCall(target.inv, req);
    assert.equal(result.status, 200);
    assert.equal((await db.getCallBySid("CA-manual-2"))?.source, "manual");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

// --- Route auth + settings -----------------------------------------------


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
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

test("Tick route: no token and no session is 401, a bad token is 403, a good token runs", async () => {
  const noAuth = await tickRoute.GET(new Request("http://localhost/api/calls/auto/tick"));
  assert.equal(noAuth.status, 401);
  const bad = await tickRoute.GET(new Request("http://localhost/api/calls/auto/tick?token=wrong"));
  assert.equal(bad.status, 403);
  // Good token, outside the window (real time) or not — the route
  // answers 200 either way; ran:false with a reason is a valid tick.
  const good = await tickRoute.GET(new Request("http://localhost/api/calls/auto/tick?token=test-tick-secret"));
  assert.equal(good.status, 200);
  const body = (await good.json()) as { ran: boolean; tickSecretConfigured: boolean };
  assert.equal(body.tickSecretConfigured, true);
  assert.equal(typeof body.ran, "boolean");
});

test("Tick route: a staff session runs the tick without a token", async () => {
  const cookie = await sessionFor("sr1", "staffpass1");
  const res = await tickRoute.POST(reqWithCookie("http://localhost/api/calls/auto/tick", cookie, { method: "POST" }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { tickSecretConfigured: boolean };
  assert.equal(body.tickSecretConfigured, true);
});

test("Settings route: staff can read, only admin can write, bad values are 400", async () => {
  const staffCookie = await sessionFor("sr1", "staffpass1");
  const read = await settingsRoute.GET(reqWithCookie("http://localhost/api/calls/auto/settings", staffCookie));
  assert.equal(read.status, 200);
  const readBody = (await read.json()) as { settings: { windowStart: string }; role: string };
  assert.equal(readBody.settings.windowStart, "10:00");
  assert.equal(readBody.role, "staff");

  const staffWrite = await settingsRoute.POST(
    reqWithCookie("http://localhost/api/calls/auto/settings", staffCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windowStart: "09:00" }),
    })
  );
  assert.equal(staffWrite.status, 403);

  const bossCookie = await sessionFor("boss", "bosspass1");
  const badWindow = await settingsRoute.POST(
    reqWithCookie("http://localhost/api/calls/auto/settings", bossCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windowStart: "25:00" }),
    })
  );
  assert.equal(badWindow.status, 400);
  const badDays = await settingsRoute.POST(
    reqWithCookie("http://localhost/api/calls/auto/settings", bossCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ daysOverdue: 31 }),
    })
  );
  assert.equal(badDays.status, 400);
  const ok = await settingsRoute.POST(
    reqWithCookie("http://localhost/api/calls/auto/settings", bossCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windowStart: "09:00", daysOverdue: 2 }),
    })
  );
  assert.equal(ok.status, 200);
  const okBody = (await ok.json()) as { settings: { windowStart: string; daysOverdue: number } };
  assert.equal(okBody.settings.windowStart, "09:00");
  assert.equal(okBody.settings.daysOverdue, 2);
  assert.equal((await db.getAutoCallSettings()).windowStart, "09:00");
  // Restore the defaults the other tests assume.
  await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
});

test("Recent endpoint returns the queue, the skips and the latest calls", async () => {
  const target = await mkCallable("INV-A14", isoDaysAgo(2));
  // The ringing call is logged against a DIFFERENT invoice: an auto
  // call logged for the target today would spend its once-per-day
  // cap and drop it out of the live queue.
  const other = await mkCallable("INV-A15", isoDaysAgo(2));
  await db.recordCall(other.inv, other.shop, "CA-recent-1", "ringing", { source: "auto" });
  const cookie = await sessionFor("sr1", "staffpass1");
  const res = await recentRoute.GET(reqWithCookie("http://localhost/api/calls/auto/recent", cookie));
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    settings: { enabled: boolean };
    twilioConfigured: boolean;
    queue: { invoiceId: number }[];
    skipped: { invoiceId: number; reason: string }[];
    recent: { sid: string; source: string; greeting: string | null }[];
  };
  assert.equal(body.settings.enabled, true);
  assert.equal(body.twilioConfigured, false);
  assert.ok(body.queue.some((q) => q.invoiceId === target.inv), "the due invoice is in the live queue");
  assert.ok(body.recent.some((r) => r.sid === "CA-recent-1" && r.source === "auto"));
  const row = body.recent.find((r) => r.sid === "CA-recent-1");
  assert.ok(row?.greeting?.includes("আসসালামু আলাইকুম"), "the live view shows the Bangla line the retailer hears");
});
