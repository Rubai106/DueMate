import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("manual_call_safety_0130");

// Batch 2, v0.13.0 (audit J-P1-03 + J-P1-08): manual-call safety.
// A manual call is one tap by staff — it had no lease and no daily
// cap, so two taps could dial the same retailer twice and one tap
// could re-dial the same shop all day. These tests pin the fix
// BEFORE the code exists, so each change is deliberate:
//   (1) an atomic per-invoice lease — second tap gets 409 "already
//       being called", no Twilio call, no call row — released on
//       every terminal outcome (completed / failed / no-answer /
//       busy / canceled), on a failed dial, and by stale cleanup;
//   (2) a manual per-shop/day cap of 1 placed call — a second tap
//       the same day is refused with the count — that does NOT
//       consume the day when the call failed or went unanswered;
//   (3) the auto tick treats a lease-held invoice as skipped, never
//       as a failed call;
//   (4) the call script accepts "I can't pay" and closes with a
//       person handoff instead of re-asking to 8 turns.
//
// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. Nothing here touches
// the shipped database.
// Manual call hours wide open, so the hours gate never masks the
// lease / cap under test.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";

const phone = await import("../lib/phone.ts");
const callLib = await import("../lib/call.ts");
const autoCall = await import("../lib/auto-call.ts");

after(() => teardownTestSchema(schema, db));

// Dates are relative to the real current Dhaka date, so the suite
// stays green on any day it runs — never a hardcoded 2026-12-01.
const todayISO = autoCall.dhakaDate(new Date());
function isoShift(days: number): string {
  const [y, m, d] = todayISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function isoDaysAgo(n: number): string {
  return isoShift(-n);
}

async function mkCallable(number: string, dueISO: string, amount = 10000): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Manual Shop ${number}`, "01710000041", 50000);
  const inv = await db.createInvoice(shop, number, amount, dueISO);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // default-deny: the callable fixture grants explicitly — retailer channel, since v0.19.0 strict consent
  return { shop, inv };
}

function req(): Request {
  return new Request("http://localhost/api/call/outbound", withCsrf( { method: "POST" }));
}

/** Stub Twilio's placeCall: every fetch returns a fresh queued SID.
 *  With `gate`, the dial waits on that promise before answering: the
 *  caller can hold the first dial in flight (lease held) for as long
 *  as it needs, so a second tap is provably concurrent with the held
 *  lease no matter how slow its Postgres round-trips are. Without a
 *  gate the dial answers after a short beat. */
async function stubTwilio(
  gate?: Promise<void>
): Promise<{ fetchCalls: () => number; restore: () => void }> {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const realFetch = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    if (gate) await gate;
    else await new Promise((r) => setTimeout(r, 200));
    return new Response(JSON.stringify({ sid: `CA-manual-${n}`, status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return {
    fetchCalls: () => n,
    restore: () => {
      globalThis.fetch = realFetch;
      delete process.env.TWILIO_ACCOUNT_SID;
      delete process.env.TWILIO_AUTH_TOKEN;
      delete process.env.TWILIO_PHONE_NUMBER;
    },
  };
}

test("J-P1-03: two simultaneous manual taps place exactly one call — the second gets 409 'already being called', no Twilio call, no call row", async () => {
  const t = await mkCallable("INV-M1", isoDaysAgo(2));
  // The first dial is gated: it stays in flight (lease held) until the
  // test releases it, so the second tap is provably concurrent with the
  // held lease. A fixed sleep cannot guarantee this — under a full
  // parallel suite run the second tap's Postgres round-trips can take
  // longer than any reasonable beat, and it then lands after the first
  // call is recorded and hits the daily-cap message instead.
  let releaseDial!: () => void;
  const dialGate = new Promise<void>((resolve) => {
    releaseDial = resolve;
  });
  const tw = await stubTwilio(dialGate);
  try {
    const firstP = phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    // Wait until the first dial is in flight: fetch was called, which
    // happens only after the lease is acquired.
    const deadline = Date.now() + 15000;
    while (tw.fetchCalls() < 1) {
      if (Date.now() > deadline) throw new Error("first dial never started");
      await new Promise((r) => setTimeout(r, 10));
    }
    const second = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    releaseDial();
    const first = await firstP;
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const refused = first.status === 409 ? first : second;
    assert.match(String(refused.body.error ?? ""), /already being called/i);
    assert.equal(tw.fetchCalls(), 1, "Twilio is contacted once, not twice");
    const rows = await db.listCallsForInvoice(t.inv);
    assert.equal(rows.length, 1, "exactly one call row is placed");
  } finally {
    releaseDial();
    tw.restore();
  }
});

test("J-P1-03: the lease releases on every terminal outcome — completed, failed, no-answer, busy, canceled — so a later legitimate call can proceed", async () => {
  for (const status of ["completed", "failed", "no-answer", "busy", "canceled"]) {
    const t = await mkCallable(`INV-M2-${status}`, isoDaysAgo(2));
    const tw = await stubTwilio();
    try {
      const first = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
      assert.equal(first.status, 200, `first call places (${status})`);
      const sid = String(first.body.sid ?? "");
      assert.ok(await phone.applyCallStatusUpdate({ CallSid: sid, CallStatus: status }));
      // The lease itself is free again — checked at the lease level,
      // because a re-dial through requestPhoneCall on the same shop
      // would (correctly) meet the J-P1-08 daily cap instead: a
      // completed/busy/canceled call consumed the shop's day. The
      // re-dial-through-the-route proof lives in the failed /
      // no-answer test below (those do not consume the day) and in
      // the auto-cap test (an auto call after a completed manual one).
      assert.equal(await db.reserveManualCallLease(t.inv), true, `lease released after ${status}`);
      await db.releaseManualCallLease(t.inv);
    } finally {
      tw.restore();
    }
  }
});

test("J-P1-03: a dial that fails at Twilio releases the lease — the retry is not blocked by a call that never happened", async () => {
  const t = await mkCallable("INV-M3", isoDaysAgo(2));
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("Twilio is down");
  }) as typeof fetch;
  try {
    const failed = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(failed.status, 502);
    assert.equal((await db.listCallsForInvoice(t.inv)).length, 0, "no call row for a dial that never happened");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
  const tw = await stubTwilio();
  try {
    const retry = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(retry.status, 200, "the retry places after the failed dial released the lease");
    assert.equal(fetchCalls, 1);
  } finally {
    tw.restore();
  }
});

test("J-P1-03: a stale lease (older than 15 minutes, no status callback ever came) clears itself — a stuck lease never blocks all later calls", async () => {
  const t = await mkCallable("INV-M4", isoDaysAgo(2));
  // Reserve the lease, then age it past the stale threshold by hand.
  assert.equal(await db.reserveManualCallLease(t.inv), true);
  await db.getPool().query("UPDATE manual_call_leases SET created_at = now() - interval '16 minutes' WHERE invoice_id = $1", [t.inv]);
  const tw = await stubTwilio();
  try {
    const retry = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(retry.status, 200, "the stale lease was cleared and the call placed");
  } finally {
    tw.restore();
  }
});

test("J-P1-08: a second manual call to the same shop on the same day is refused with the count — it is a visible decision, not an accident", async () => {
  const t = await mkCallable("INV-M5", isoDaysAgo(2));
  const secondInv = await db.createInvoice(t.shop, "INV-M5b", 8000, isoDaysAgo(2));
  const tw = await stubTwilio();
  try {
    const first = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(first.status, 200);
    const second = await phone.requestPhoneCall(secondInv, req(), undefined, "manual");
    assert.equal(second.status, 409);
    assert.match(String(second.body.error ?? ""), /already had 1 manual call today/i);
    assert.equal(second.body.manualCallsToday, 1);
    assert.equal(tw.fetchCalls(), 1, "the refused second call never reaches Twilio");
    assert.equal((await db.listCallsForInvoice(secondInv)).length, 0, "no call row for the refused call");
  } finally {
    tw.restore();
  }
});

test("J-P1-08: a failed or unanswered manual call does NOT consume the shop's day — a retry after no-answer is allowed", async () => {
  for (const status of ["failed", "no-answer"]) {
    const t = await mkCallable(`INV-M6-${status}`, isoDaysAgo(2));
    const secondInv = await db.createInvoice(t.shop, `INV-M6b-${status}`, 8000, isoDaysAgo(2));
    const tw = await stubTwilio();
    try {
      const first = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
      assert.equal(first.status, 200);
      const sid = String(first.body.sid ?? "");
      assert.ok(await phone.applyCallStatusUpdate({ CallSid: sid, CallStatus: status }));
      const retry = await phone.requestPhoneCall(secondInv, req(), undefined, "manual");
      assert.equal(retry.status, 200, `a ${status} call frees the day for a retry`);
    } finally {
      tw.restore();
    }
  }
});

test("J-P1-08: the manual cap does not block auto calls — the auto path has its own once-per-day rule", async () => {
  const t = await mkCallable("INV-M7", isoDaysAgo(2));
  const tw = await stubTwilio();
  try {
    const manual = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(manual.status, 200);
    const sid = String(manual.body.sid ?? "");
    assert.ok(await phone.applyCallStatusUpdate({ CallSid: sid, CallStatus: "completed" }));
    // The manual call counts for the manual cap — but the auto path
    // must still be able to dial (its own cap is per-invoice).
    const auto = await phone.requestPhoneCall(t.inv, req(), undefined, "auto");
    assert.equal(auto.status, 200, "an auto call is not refused by the manual cap");
  } finally {
    tw.restore();
  }
});

test("J-P1-03: the auto tick treats a lease-held invoice as skipped, never as a failed call", async () => {
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 1 });
  const t = await mkCallable("INV-M8", isoDaysAgo(2));
  const tw = await stubTwilio();
  try {
    // A manual call is in progress on this invoice — the lease is
    // held and no status callback has come back yet.
    const manual = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(manual.status, 200);
    const before = (await db.listCallsForInvoice(t.inv)).length;
    const result = await autoCall.runAutoCallTick(new Date(`${todayISO}T12:00:00+06:00`));
    assert.equal(result.ran, true);
    const attempt = result.attempts.find((a) => a.invoiceId === t.inv);
    assert.ok(attempt, "the tick reports the invoice");
    assert.equal(attempt.status, "skipped", "a lease-held invoice is skipped, not failed");
    assert.match(attempt.outcome ?? "", /already being called/i);
    assert.equal(result.failed, 0, "no failed count for a call that never happened");
    assert.equal((await db.listCallsForInvoice(t.inv)).length, before, "the tick records no call row for the skip");
  } finally {
    tw.restore();
    await db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
  }
});

test("J-P1-08: the call script accepts 'I can't pay' and closes with a person handoff — it does not re-ask", async () => {
  const t = await mkCallable("INV-M9", isoDaysAgo(2));
  const invoice = (await db.listInvoices()).find((i) => i.id === t.inv);
  assert.ok(invoice);
  const shop = (await db.listShops()).find((s) => s.id === t.shop);
  const system = await callLib.buildCallSystem(invoice, shop ?? undefined);
  assert.match(system, /can't pay/i, "the script names the can't-pay case");
  assert.match(system, /a person.*will call/i, "the script hands off to a person");
  assert.match(system, /do not (ask again|press)/i, "the script forbids re-asking after a no");
  assert.match(system, /\[NONE\]/, "the close ends with a NONE marker, never a promise");
});
