// v0.11.18, review P1: concurrent auto-call ticks can place duplicate
// calls. The scheduler checked the daily limit but recorded the call
// only AFTER the outbound dial, so two ticks overlapping in time both
// passed the check and both dialled. The fix reserves the invoice's
// daily slot atomically (reserveAutoCallSlot) BEFORE contacting the
// provider. These tests exercise CONCURRENT ticks (Promise.all, not
// sequential) and prove only one dial happens for the same invoice on
// the same Dhaka date.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("auto_call_concurrency_01118");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (v0.11.12, test 216).
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
// Twilio "configured" so the tick reaches the injected dial stub — the
// stub never touches the network, so no real provider is needed.
process.env.TWILIO_ACCOUNT_SID = "AC-test";
process.env.TWILIO_AUTH_TOKEN = "tok-test";
process.env.TWILIO_PHONE_NUMBER = "+15551234567";

const autoCall = await import("../lib/auto-call.ts");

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
  const shop = await db.createShop(`Conc Shop ${number}`, "01710000041", 50000);
  const inv = await db.createInvoice(shop, number, 10000, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  return { shop, inv };
}
async function enableAuto(maxPerDay = 1): Promise<void> {
  await db.saveAutoCallSettings({ enabled: true, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("Two concurrent ticks place only ONE call for the same invoice", async () => {
  await enableAuto(1);
  const target = await mkCallable("INV-C1", isoDaysAgo(2));
  let dialCalls = 0;
  // A slow dial: while the first tick is still dialling, the second
  // tick starts, selects the same invoice (no call recorded yet) and
  // must find the slot already reserved — not dial again.
  const slowDial = async (invoiceId: number) => {
    dialCalls++;
    await sleep(60);
    return { status: 200, body: { status: "queued", sid: "CA-conc-1" } };
  };
  const [r1, r2] = await Promise.all([
    autoCall.runAutoCallTick(atDhaka("12:00"), slowDial),
    autoCall.runAutoCallTick(atDhaka("12:00"), slowDial),
  ]);
  assert.equal(dialCalls, 1, "the provider was contacted exactly once");
  assert.equal(
    await db.countAutoCallReservations(target.inv, todayISO),
    1,
    "exactly one daily slot is reserved"
  );
  const placed = [r1, r2].filter((r) => r.placed === 1);
  const skipped = [r1, r2].filter((r) =>
    r.attempts.some((a) => a.invoiceId === target.inv && a.status === "skipped")
  );
  assert.equal(placed.length, 1, "exactly one tick placed the call");
  assert.equal(skipped.length, 1, "exactly one tick skipped it as already reserved");
  const skip = [...r1.attempts, ...r2.attempts].find((a) => a.status === "skipped");
  assert.match(skip?.outcome ?? "", /already reserved/);
  // The skipped tick logged no call row: no call was placed, so
  // nothing is recorded as failed either.
  assert.equal((await db.listCallsForInvoice(target.inv)).length, 0, "a stub dial records no call row");
});

test("Sequential ticks with a stub dial: the second tick skips on the reservation, not a second dial", async () => {
  await enableAuto(1);
  const target = await mkCallable("INV-C2", isoDaysAgo(2));
  let dialCalls = 0;
  const stubDial = async () => {
    dialCalls++;
    return { status: 200, body: { status: "queued", sid: "CA-conc-2" } };
  };
  const first = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial);
  assert.equal(first.placed, 1, "first tick places");
  assert.equal(dialCalls, 1);
  const second = await autoCall.runAutoCallTick(atDhaka("12:00"), stubDial);
  assert.equal(dialCalls, 1, "second tick does not dial again");
  assert.ok(
    second.attempts.some((a) => a.invoiceId === target.inv && a.status === "skipped"),
    "second tick reports the invoice as skipped"
  );
});

test("reserveAutoCallSlot honours maxPerDay: 2 slots, then no more", async () => {
  const target = await mkCallable("INV-C3", isoDaysAgo(2));
  assert.equal(await db.reserveAutoCallSlot(target.inv, 2, todayISO), true, "slot 1");
  assert.equal(await db.reserveAutoCallSlot(target.inv, 2, todayISO), true, "slot 2");
  assert.equal(await db.reserveAutoCallSlot(target.inv, 2, todayISO), false, "no third slot under maxPerDay 2");
  assert.equal(await db.countAutoCallReservations(target.inv, todayISO), 2);
  // A different invoice is unaffected, and a different date is a fresh day.
  const other = await mkCallable("INV-C4", isoDaysAgo(2));
  assert.equal(await db.reserveAutoCallSlot(other.inv, 1, todayISO), true);
  assert.equal(await db.reserveAutoCallSlot(target.inv, 1, "2999-01-01"), true, "another date is a fresh day");
});
