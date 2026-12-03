import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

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
const dir = mkdtempSync(path.join(tmpdir(), "duemate-manualcall-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");
// Manual call hours wide open, so the hours gate never masks the
// lease / cap under test.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";

const db = await import("../lib/db.ts");
const phone = await import("../lib/phone.ts");
const callLib = await import("../lib/call.ts");
const autoCall = await import("../lib/auto-call.ts");

after(() => removeTestDir(dir, db));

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

function mkCallable(number: string, dueISO: string, amount = 10000): { shop: number; inv: number } {
  const shop = db.createShop(`Manual Shop ${number}`, "01710000041", 50000);
  const inv = db.createInvoice(shop, number, amount, dueISO);
  db.setPermission(shop, true); // default-deny: the callable fixture grants explicitly
  return { shop, inv };
}

function req(): Request {
  return new Request("http://localhost/api/call/outbound", { method: "POST" });
}

/** Stub Twilio's placeCall: every fetch returns a fresh queued SID. */
function stubTwilio(): { fetchCalls: () => number; restore: () => void } {
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "test-token";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const realFetch = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    // A beat inside the stub, so a concurrent second tap runs while
    // the first dial is still in flight — the lease, not timing,
    // must be what stops it.
    await new Promise((r) => setTimeout(r, 5));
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
  const t = mkCallable("INV-M1", isoDaysAgo(2));
  const tw = stubTwilio();
  try {
    const [first, second] = await Promise.all([
      phone.requestPhoneCall(t.inv, req(), undefined, "manual"),
      phone.requestPhoneCall(t.inv, req(), undefined, "manual"),
    ]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const refused = first.status === 409 ? first : second;
    assert.match(String(refused.body.error ?? ""), /already being called/i);
    assert.equal(tw.fetchCalls(), 1, "Twilio is contacted once, not twice");
    const rows = db.listCallsForInvoice(t.inv);
    assert.equal(rows.length, 1, "exactly one call row is placed");
  } finally {
    tw.restore();
  }
});

test("J-P1-03: the lease releases on every terminal outcome — completed, failed, no-answer, busy, canceled — so a later legitimate call can proceed", async () => {
  for (const status of ["completed", "failed", "no-answer", "busy", "canceled"]) {
    const t = mkCallable(`INV-M2-${status}`, isoDaysAgo(2));
    const tw = stubTwilio();
    try {
      const first = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
      assert.equal(first.status, 200, `first call places (${status})`);
      const sid = String(first.body.sid ?? "");
      assert.ok(phone.applyCallStatusUpdate({ CallSid: sid, CallStatus: status }));
      // The lease itself is free again — checked at the lease level,
      // because a re-dial through requestPhoneCall on the same shop
      // would (correctly) meet the J-P1-08 daily cap instead: a
      // completed/busy/canceled call consumed the shop's day. The
      // re-dial-through-the-route proof lives in the failed /
      // no-answer test below (those do not consume the day) and in
      // the auto-cap test (an auto call after a completed manual one).
      assert.equal(db.reserveManualCallLease(t.inv), true, `lease released after ${status}`);
      db.releaseManualCallLease(t.inv);
    } finally {
      tw.restore();
    }
  }
});

test("J-P1-03: a dial that fails at Twilio releases the lease — the retry is not blocked by a call that never happened", async () => {
  const t = mkCallable("INV-M3", isoDaysAgo(2));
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
    assert.equal(db.listCallsForInvoice(t.inv).length, 0, "no call row for a dial that never happened");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
  const tw = stubTwilio();
  try {
    const retry = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(retry.status, 200, "the retry places after the failed dial released the lease");
    assert.equal(fetchCalls, 1);
  } finally {
    tw.restore();
  }
});

test("J-P1-03: a stale lease (older than 15 minutes, no status callback ever came) clears itself — a stuck lease never blocks all later calls", async () => {
  const t = mkCallable("INV-M4", isoDaysAgo(2));
  // Reserve the lease, then age it past the stale threshold by hand.
  assert.equal(db.reserveManualCallLease(t.inv), true);
  db.getDb()
    .prepare("UPDATE manual_call_leases SET created_at = datetime('now', '-16 minutes') WHERE invoice_id = ?")
    .run(t.inv);
  const tw = stubTwilio();
  try {
    const retry = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(retry.status, 200, "the stale lease was cleared and the call placed");
  } finally {
    tw.restore();
  }
});

test("J-P1-08: a second manual call to the same shop on the same day is refused with the count — it is a visible decision, not an accident", async () => {
  const t = mkCallable("INV-M5", isoDaysAgo(2));
  const secondInv = db.createInvoice(t.shop, "INV-M5b", 8000, isoDaysAgo(2));
  const tw = stubTwilio();
  try {
    const first = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(first.status, 200);
    const second = await phone.requestPhoneCall(secondInv, req(), undefined, "manual");
    assert.equal(second.status, 409);
    assert.match(String(second.body.error ?? ""), /already had 1 manual call today/i);
    assert.equal(second.body.manualCallsToday, 1);
    assert.equal(tw.fetchCalls(), 1, "the refused second call never reaches Twilio");
    assert.equal(db.listCallsForInvoice(secondInv).length, 0, "no call row for the refused call");
  } finally {
    tw.restore();
  }
});

test("J-P1-08: a failed or unanswered manual call does NOT consume the shop's day — a retry after no-answer is allowed", async () => {
  for (const status of ["failed", "no-answer"]) {
    const t = mkCallable(`INV-M6-${status}`, isoDaysAgo(2));
    const secondInv = db.createInvoice(t.shop, `INV-M6b-${status}`, 8000, isoDaysAgo(2));
    const tw = stubTwilio();
    try {
      const first = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
      assert.equal(first.status, 200);
      const sid = String(first.body.sid ?? "");
      assert.ok(phone.applyCallStatusUpdate({ CallSid: sid, CallStatus: status }));
      const retry = await phone.requestPhoneCall(secondInv, req(), undefined, "manual");
      assert.equal(retry.status, 200, `a ${status} call frees the day for a retry`);
    } finally {
      tw.restore();
    }
  }
});

test("J-P1-08: the manual cap does not block auto calls — the auto path has its own once-per-day rule", async () => {
  const t = mkCallable("INV-M7", isoDaysAgo(2));
  const tw = stubTwilio();
  try {
    const manual = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(manual.status, 200);
    const sid = String(manual.body.sid ?? "");
    assert.ok(phone.applyCallStatusUpdate({ CallSid: sid, CallStatus: "completed" }));
    // The manual call counts for the manual cap — but the auto path
    // must still be able to dial (its own cap is per-invoice).
    const auto = await phone.requestPhoneCall(t.inv, req(), undefined, "auto");
    assert.equal(auto.status, 200, "an auto call is not refused by the manual cap");
  } finally {
    tw.restore();
  }
});

test("J-P1-03: the auto tick treats a lease-held invoice as skipped, never as a failed call", async () => {
  db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 1 });
  const t = mkCallable("INV-M8", isoDaysAgo(2));
  const tw = stubTwilio();
  try {
    // A manual call is in progress on this invoice — the lease is
    // held and no status callback has come back yet.
    const manual = await phone.requestPhoneCall(t.inv, req(), undefined, "manual");
    assert.equal(manual.status, 200);
    const before = db.listCallsForInvoice(t.inv).length;
    const result = await autoCall.runAutoCallTick(new Date(`${todayISO}T12:00:00+06:00`));
    assert.equal(result.ran, true);
    const attempt = result.attempts.find((a) => a.invoiceId === t.inv);
    assert.ok(attempt, "the tick reports the invoice");
    assert.equal(attempt.status, "skipped", "a lease-held invoice is skipped, not failed");
    assert.match(attempt.outcome ?? "", /already being called/i);
    assert.equal(result.failed, 0, "no failed count for a call that never happened");
    assert.equal(db.listCallsForInvoice(t.inv).length, before, "the tick records no call row for the skip");
  } finally {
    tw.restore();
    db.saveAutoCallSettings({ enabled: false, windowStart: "10:00", windowEnd: "18:00", daysOverdue: 1, maxPerDay: 1 });
  }
});

test("J-P1-08: the call script accepts 'I can't pay' and closes with a person handoff — it does not re-ask", () => {
  const t = mkCallable("INV-M9", isoDaysAgo(2));
  const invoice = db.listInvoices().find((i) => i.id === t.inv);
  assert.ok(invoice);
  const shop = db.listShops().find((s) => s.id === t.shop);
  const system = callLib.buildCallSystem(invoice, shop ?? undefined);
  assert.match(system, /can't pay/i, "the script names the can't-pay case");
  assert.match(system, /a person.*will call/i, "the script hands off to a person");
  assert.match(system, /do not (ask again|press)/i, "the script forbids re-asking after a no");
  assert.match(system, /\[NONE\]/, "the close ends with a NONE marker, never a promise");
});
