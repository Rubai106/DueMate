// J-P0-04 (Batch 2, v0.13.0): "Run now" dry-run / no-provider slot
// protection. (a) a dry-run preview shows exactly what a tick would
// dial and why the rest are skipped, recording nothing; (b) a
// staff-triggered tick with no provider must NOT consume the daily
// slot — a configuration state is not an attempt. The server-worker
// (external ping) path is unchanged: its attempts still count.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("auto_call_dryrun_0130");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
// NO Twilio env vars here on purpose: this file tests the
// no-provider behaviour. twilioConfigured() reads env at call time.

const auth = await import("../lib/auth.ts");
const autoCall = await import("../lib/auto-call.ts");
const tickRoute = await import("../app/api/calls/auto/tick/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const todayISO = autoCall.dhakaDate(new Date());
function isoDaysAgo(n: number): string {
  const [y, m, d] = todayISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
}
function atDhaka(hhmm: string): Date {
  return new Date(`${todayISO}T${hhmm}:00+06:00`);
}
async function enableAuto(maxPerDay = 1): Promise<void> {
  await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay });
}
async function mkCallable(number: string, dueISO: string): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Dry Shop ${number}`, "01710000051", 50000);
  const inv = await db.createInvoice(shop, number, 10000, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  return { shop, inv };
}
async function mkSettled(number: string, dueISO: string): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Dry Shop ${number}`, "01710000052", 50000);
  const inv = await db.createInvoice(shop, number, 10000, dueISO);
  await db.getPool().query("UPDATE invoices SET status = 'SETTLED' WHERE id = $1", [inv]);
  return { shop, inv };
}

const staffId = await db.createUser("staff1", auth.hashPassword("staffpass1"), "staff");
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}
async function staffSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "staff1", password: "staffpass1" }),
    }))
  );
  assert.equal(res.status, 200);
  return cookieOf(res)!;
}

const due1 = await mkCallable("INV-D1", isoDaysAgo(2));
const settled = await mkSettled("INV-D2", isoDaysAgo(2));

test("dry-run preview shows exactly what a tick would dial, recording nothing", async () => {
  await enableAuto(1);
  const preview = await autoCall.previewAutoCallTick(atDhaka("12:00"), 1);
  assert.equal(preview.ran, true, "the tick would run (enabled, in window)");
  assert.ok(preview.due.some((d) => d.invoice.id === due1.inv), "the due invoice is in the preview");
  assert.ok(
    preview.skipped.some((s) => s.invoice.id === settled.inv && /settled/i.test(s.reason)),
    "the settled invoice is skipped with its reason"
  );
  assert.equal((await db.listCallsForInvoice(due1.inv)).length, 0, "no call row was recorded");
  assert.equal(await db.countAutoCallReservations(due1.inv, todayISO), 0, "no daily slot was reserved");
  // A second preview shows the same selection: the dry-run changed nothing.
  const again = await autoCall.previewAutoCallTick(atDhaka("12:00"), 1);
  assert.deepEqual(
    again.due.map((d) => d.invoice.id),
    preview.due.map((d) => d.invoice.id)
  );
  assert.equal((await db.listCallsForInvoice(due1.inv)).length, 0, "still no call row after the second preview");
});

test("dry-run when auto-call is disabled says so and dials nothing", async () => {
  await db.saveAutoCallSettings({ enabled: false });
  try {
    const preview = await autoCall.previewAutoCallTick(atDhaka("12:00"), 1);
    assert.equal(preview.ran, false);
    assert.match(preview.reason ?? "", /disabled/i);
    assert.equal(preview.due.length, 0, "nothing would be dialled");
    assert.equal((await db.listCallsForInvoice(due1.inv)).length, 0, "no call row was recorded");
    assert.equal(await db.countAutoCallReservations(due1.inv, todayISO), 0, "no daily slot was reserved");
  } finally {
    // Re-enable even when the preview throws, so the later tests
    // start from the enabled state instead of inheriting this one.
    await enableAuto(1);
  }
});

test("staff tick with no provider consumes no slot and records no call", async () => {
  let dialCalls = 0;
  const stubDial = async () => {
    dialCalls++;
    return { status: 200, body: { status: "queued", sid: "CA-dry-1" } };
  };
  const first = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 1);
  assert.equal(first.ran, false, "nothing ran without a provider");
  assert.match(first.reason ?? "", /no provider/i);
  assert.equal(first.attempted, 0, "nothing was attempted");
  assert.equal(first.placed, 0);
  assert.equal(first.failed, 0);
  assert.deepEqual(first.attempts, []);
  assert.equal(dialCalls, 0, "the provider was never contacted");
  assert.equal((await db.listCallsForInvoice(due1.inv)).length, 0, "no failed call row was recorded");
  assert.equal(await db.countAutoCallReservations(due1.inv, todayISO), 0, "no daily slot was reserved");
  // A second staff tick finds the day still free: the first one spent nothing.
  const second = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial, 1);
  assert.equal(second.ran, false);
  assert.match(second.reason ?? "", /no provider/i);
  assert.equal((await db.listCallsForInvoice(due1.inv)).length, 0, "still no call row");
  assert.equal(await db.countAutoCallReservations(due1.inv, todayISO), 0, "still no reservation");
  const preview = await autoCall.previewAutoCallTick(atDhaka("12:00"), 1);
  assert.ok(preview.due.some((d) => d.invoice.id === due1.inv), "the invoice is still due — its slot is unspent");
});

test("server-worker tick with no provider still counts (unchanged)", async () => {
  // Own invoice: the staff tick in the previous test may have spent
  // INV-D1's slot on the unfixed code, so this control must not
  // depend on it. Assert on this invoice only, not on the totals.
  const target = await mkCallable("INV-D4", isoDaysAgo(2));
  let dialCalls = 0;
  const stubDial = async () => {
    dialCalls++;
    return { status: 200, body: { status: "queued", sid: "CA-dry-2" } };
  };
  const result = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial);
  assert.equal(result.ran, true, "the worker tick still runs");
  const mine = result.attempts.find((a) => a.invoiceId === target.inv);
  assert.ok(mine, "the worker tick attempted this invoice");
  assert.equal(mine.status, "failed");
  assert.equal(mine.outcome, "no_provider");
  assert.equal(dialCalls, 0, "the provider was never contacted");
  assert.equal((await db.listCallsForInvoice(target.inv)).length, 1, "the worker's attempt is still logged");
  assert.equal(await db.countAutoCallReservations(target.inv, todayISO), 1, "the worker's slot is still reserved");
});

test("GET /api/calls/auto/tick?dryRun=1 previews without recording; POST staff tick with no provider records nothing", async () => {
  const cookie = await staffSession();
  // The route runs on the REAL clock, not the test's atDhaka("12:00"),
  // so widen the window to the whole day — otherwise a late-evening
  // run is out of window and the preview correctly says it would not run.
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 1 });
  const target = await mkCallable("INV-D3", isoDaysAgo(2));
  const dry = await tickRoute.GET(
    new Request("http://localhost/api/calls/auto/tick?dryRun=1", withCsrf( { headers: { cookie } }))
  );
  assert.equal(dry.status, 200);
  const dryBody = (await dry.json()) as { dryRun?: boolean; ran?: boolean; due?: { invoice?: { number?: string } }[] };
  assert.equal(dryBody.dryRun, true, "the response says it is a dry-run");
  assert.equal(dryBody.ran, true);
  assert.ok(dryBody.due?.some((d) => d.invoice?.number === "INV-D3"), "the preview lists the due invoice");
  assert.equal((await db.listCallsForInvoice(target.inv)).length, 0, "the dry-run recorded no call row");
  assert.equal(await db.countAutoCallReservations(target.inv, todayISO), 0, "the dry-run reserved no slot");

  const real = await tickRoute.POST(
    new Request("http://localhost/api/calls/auto/tick", withCsrf( { method: "POST", headers: { cookie } }))
  );
  assert.equal(real.status, 200);
  const realBody = (await real.json()) as { ran?: boolean; reason?: string };
  assert.equal(realBody.ran, false, "the staff tick did not run without a provider");
  assert.match(realBody.reason ?? "", /no provider/i);
  assert.equal((await db.listCallsForInvoice(target.inv)).length, 0, "the staff tick recorded no call row");
  assert.equal(await db.countAutoCallReservations(target.inv, todayISO), 0, "the staff tick reserved no slot");
});
