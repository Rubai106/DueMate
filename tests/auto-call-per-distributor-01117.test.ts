import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { removeTestDir } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. Nothing here touches
// the shipped database.
const dir = mkdtempSync(path.join(tmpdir(), "duemate-autocall-perdist-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");
process.env.CALL_HOURS_START = "10:00";
process.env.CALL_HOURS_END = "18:00";
process.env.AUTO_CALL_TICK_SECRET = "test-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;

const db = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");
const autoCall = await import("../lib/auto-call.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const settingsRoute = await import("../app/api/calls/auto/settings/route.ts");

after(() => removeTestDir(dir, db));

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

function mkCallable(number: string, dueISO: string, amount = 10000): { shop: number; inv: number } {
  const shop = db.createShop(`Auto Shop ${number}`, "01710000031", 50000);
  const inv = db.createInvoice(shop, number, amount, dueISO);
  db.setPermission(shop, true); // default-deny: the callable fixture grants explicitly
  return { shop, inv };
}

function mkCallableD2(number: string, dueISO: string, amount = 10000): { shop: number; inv: number } {
  const shop = db.createShop(`Auto Shop ${number}`, "01710000032", 50000, 2);
  const inv = db.createInvoice(shop, number, amount, dueISO);
  db.setPermission(shop, true);
  return { shop, inv };
}

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function sessionFor(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })
  );
  assert.equal(res.status, 200, `fixture login for ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie as string;
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("Cookie", cookie);
  return new Request(url, { ...init, headers });
}

// One admin per distributor, so the settings routes can be exercised as each.
const boss1Id = db.createUser("boss1", auth.hashPassword("boss1pass"), "admin", 1);
db.setUserPassword(boss1Id, auth.hashPassword("boss1pass"), new Date().toISOString());
const boss2Id = db.createUser("boss2", auth.hashPassword("boss2pass"), "admin", 2);
db.setUserPassword(boss2Id, auth.hashPassword("boss2pass"), new Date().toISOString());

test("Settings API: a Distributor 1 admin reads and writes only distributor 1, never distributor 2 (v0.11.17)", async () => {
  db.saveAutoCallSettings({ enabled: true, windowStart: "09:00", windowEnd: "17:00", daysOverdue: 2, maxPerDay: 3 }, 1);
  db.saveAutoCallSettings({ enabled: false, windowStart: "08:00", windowEnd: "12:00", daysOverdue: 5, maxPerDay: 1 }, 2);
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
    assert.equal(db.getAutoCallSettings(1).windowStart, "10:00");
    assert.equal(db.getAutoCallSettings(2).windowStart, "08:00");
    assert.equal(db.getAutoCallSettings(2).daysOverdue, 5);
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
    assert.equal(db.getAutoCallSettings(2).windowStart, "07:00");
    assert.equal(db.getAutoCallSettings(1).windowStart, "10:00");
  } finally {
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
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
  const p1 = mkCallable("INV-P1", isoDaysAgo(2));
  const p2 = mkCallableD2("INV-P2", isoDaysAgo(2));
  db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 5 }, 1);
  db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 5 }, 2);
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
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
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
  const p3 = mkCallable("INV-P3", isoDaysAgo(2));
  const p4 = mkCallableD2("INV-P4", isoDaysAgo(2));
  db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 5 }, 1);
  db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 5, maxPerDay: 5 }, 2);
  try {
    // Two days overdue meets distributor 1 threshold (1) but not distributor 2 threshold (5).
    const sel1 = autoCall.selectAutoCallCandidates(atDhaka("12:00"), db.getAutoCallSettings(1), 1);
    assert.ok(sel1.due.some((d) => d.invoice.number === "INV-P3"));
    const sel2 = autoCall.selectAutoCallCandidates(atDhaka("12:00"), db.getAutoCallSettings(2), 2);
    assert.ok(!sel2.due.some((d) => d.invoice.number === "INV-P4"));
    const d1Run = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 1);
    assert.ok(d1Run.attempts.some((a) => a.invoiceNumber === "INV-P3"));
    const d2Run = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 2);
    assert.ok(!d2Run.attempts.some((a) => a.invoiceNumber === "INV-P4"));
  } finally {
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("Tick: each distributor runs on its own max-per-day (v0.11.17)", async () => {
  const p5 = mkCallable("INV-P5", isoDaysAgo(2));
  const p6 = mkCallableD2("INV-P6", isoDaysAgo(2));
  db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 1 }, 1);
  db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 2 }, 2);
  try {
    const first = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.ok(first.attempts.some((a) => a.invoiceNumber === "INV-P5"));
    assert.ok(first.attempts.some((a) => a.invoiceNumber === "INV-P6"));
    const second = await autoCall.runAutoCallTick(atDhaka("12:00"));
    assert.ok(!second.attempts.some((a) => a.invoiceNumber === "INV-P5"));
    assert.ok(second.attempts.some((a) => a.invoiceNumber === "INV-P6"));
  } finally {
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 1);
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 }, 2);
  }
});

test("Seed: a fresh database gets a default auto-call settings row for each distributor (v0.11.17)", () => {
  const seedDir = mkdtempSync(path.join(tmpdir(), "duemate-perdist-seed-"));
  try {
    symlinkSync(path.join(process.cwd(), "lib"), path.join(seedDir, "lib"), "junction");
    const childEnv: Record<string, string | undefined> = { ...process.env };
    delete childEnv.DUEMATE_SEED_DEMO_STAFF;
    delete childEnv.DATABASE_FILE;
    delete childEnv.DUEMATE_ADMIN_PASSWORD;
    execFileSync("node", [path.join(process.cwd(), "prisma", "seed.mjs")], {
      cwd: seedDir,
      env: childEnv as Record<string, string>,
    });
    const seeded = new DatabaseSync(path.join(seedDir, "data", "duemate.db"));
    try {
      const rows = seeded.prepare("SELECT distributor_id, enabled, window_start, window_end, days_overdue, max_per_day FROM auto_call_settings ORDER BY distributor_id").all() as unknown as {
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
        assert.equal(r.enabled, 0);
        assert.equal(r.window_start, "10:00");
        assert.equal(r.window_end, "18:00");
        assert.equal(r.days_overdue, 1);
        assert.equal(r.max_per_day, 1);
      }
    } finally {
      seeded.close();
    }
  } finally {
    rmSync(seedDir, { recursive: true, force: true });
  }
});
