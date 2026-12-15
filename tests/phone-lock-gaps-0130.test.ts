// Phone-path lock gaps E1–E3 (audit J-P0-07, Batch 2 item 1).
//
// E1 — the media-bridge path calls lockAgreedPromise WITHOUT the call
// transcript, so the repeat-back check is skipped there (the TwiML
// Gather loop passes the full transcript). E2 — the due + 14 days and
// 90-day date bounds are prompt-only: lockAgreedPromise /
// lockPromiseAtomic never validate the date. E3 — a marker amount
// above the outstanding is silently clamped to a different figure
// (Math.min) instead of being rejected.
//
// These tests pin the CURRENT behaviour first: the E1/E2/E3 tests
// FAIL on the unfixed code (that is the point — each change is
// deliberate) and pass after the fix. The past-date test was updated
// in Batch 3 (v0.14.0): it used to pin the DELIBERATE decision to
// keep allowing past dates; the owner decided 2026-12-03 23:44
// ("whatever is realistic do it") that past dates are rejected, so
// it now pins the rejection.
import { test, after } from "node:test";
import {mock} from "node:test";
// The transcript fixtures refer to Friday, 11 December. Keep their business clock reproducible.
mock.timers.enable({apis:["Date"],now:new Date("2026-12-11T12:00:00+06:00").getTime()});
after(()=>mock.timers.reset());

import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phone_lock_gaps_0130");

// No GROQ_API_KEY here: lockAgreedPromise / lockPromiseAtomic never
// call Groq (the key is only read at call time inside lib/groq.ts).

const call = await import("../lib/call.ts");
const { addDaysISO } = await import("../lib/rules.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const shop = await db.createShop("Lock Gap Shop", "01710000072", 50000);
// Invoice due 2026-12-20, so due + 14 days = 2027-01-03. Today is
// 2026-12-03 (Dhaka), so today + 90 days = 2027-03-03.
const inv = await db.createInvoice(shop, "INV-LG1", 10000, "2026-12-20");
const invFar = await db.createInvoice(shop, "INV-LG2", 10000, "2026-12-20");
const invOver = await db.createInvoice(shop, "INV-LG3", 10000, "2026-12-20");
const invPast = await db.createInvoice(shop, "INV-LG4", 10000, "2026-12-20");
const invCtl = await db.createInvoice(shop, "INV-LG5", 10000, "2026-12-20");
const invAtomic = await db.createInvoice(shop, "INV-LG7", 10000, "2026-12-20");
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
// INV-LG3: ৳3,000 matched, so the outstanding is ৳7,000.
await db.recordPayment(invOver, 3000, "CASH", "lockgaps", true);

// 2026-12-11 is a Friday (শুক্রবার). Confirmed repeat-back for
// ৳5,000 on that date, in the prompt's own example shape.
const CONFIRMED_5000_1211: { role: "assistant" | "user"; content: string }[] = [
  { role: "assistant", content: "আসসালামু আলাইকুম, আমি DueMate থেকে বলছি।" },
  { role: "user", content: "হ্যাঁ, হিসাবটা ঠিক আছে। শুক্রবার দিতে পারব।" },
  { role: "assistant", content: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?" },
  { role: "user", content: "হ্যাঁ, ঠিক আছে।" },
];
const NO_REPEAT_BACK: { role: "assistant" | "user"; content: string }[] = [
  { role: "user", content: "শুক্রবার ৫,০০০ টাকা দেব।" },
];

test("E1: the media bridge passes the call transcript to lockAgreedPromise", () => {
  const src = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "media-bridge.mjs"),
    "utf8"
  );
  assert.match(
    src,
    /lockAgreedPromise\(this\.invoiceId, turn\.action\.date, turn\.action\.amount, history\)/,
    "media-bridge must pass history (already in hand) so a marker without repeat-back cannot lock there"
  );
});

test("E1: lockAgreedPromise with a transcript that has no repeat-back refuses", async () => {
  const result = await call.lockAgreedPromise(invCtl, "2026-12-11", 5000, NO_REPEAT_BACK);
  assert.equal(result.ok, false);
  assert.match(result.error, /not confirmed/i);
});

test("E2: a phone-path date beyond due + 14 days is refused server-side", async () => {
  // 2027-01-10 is beyond due + 14 (2027-01-03) but inside the 90-day
  // bound, so only the due + 14 rule can refuse it.
  const result = await call.lockAgreedPromise(inv, "2027-01-10", 5000);
  assert.equal(result.ok, false, "a marker 21 days after due must not lock");
  assert.match(result.error, /14 days/i);
  // Nothing was locked: the same invoice still accepts an in-bounds date.
  const ok = await call.lockAgreedPromise(inv, "2026-12-11", 5000, CONFIRMED_5000_1211);
  assert.equal(ok.ok, true);
});

test("E2: a phone-path date beyond today + 90 days is refused server-side", async () => {
  const result = await call.lockAgreedPromise(invFar, "2027-04-15", 5000);
  assert.equal(result.ok, false, "a marker beyond the 90-day bound must not lock");
  assert.match(result.error, /90 days/i);
});

test("E2: lockPromiseAtomic itself refuses a date beyond today + 90 days", async () => {
  // Own invoice: the previous test's (currently locking) attempt on
  // invFar must not make this test a duplicate conflict instead.
  const result = await db.lockPromiseAtomic(invAtomic, 5000, "2027-04-15");
  assert.equal(result.ok, false, "the atomic lock must enforce the 90-day bound too");
  assert.match(result.error, /90 days/i);
});

test("E3: a marker amount above the outstanding is rejected, never silently clamped", async () => {
  // Outstanding on INV-LG3 is ৳7,000 (৳10,000 − ৳3,000 matched).
  const result = await call.lockAgreedPromise(invOver, "2026-12-11", 9000);
  assert.equal(result.ok, false, "৳9,000 against ৳7,000 outstanding must not lock");
  assert.match(result.error, /more than the outstanding balance/i);
  // Nothing was locked: the correct amount still locks afterwards.
  const ok = await call.lockAgreedPromise(invOver, "2026-12-11", 7000);
  assert.equal(ok.ok, true, "the correct ৳7,000 must still lock after the rejected attempt");
});

test("E3: an amount exactly equal to the outstanding still locks", async () => {
  const invEq = await db.createInvoice(shop, "INV-LG6", 8000, "2026-12-20");
  const result = await call.lockAgreedPromise(invEq, "2026-12-11", 8000);
  assert.equal(result.ok, true);
});

// Past dates: REJECTED (Batch 3, v0.14.0 — owner decision
// 2026-12-03 23:44, "whatever is realistic do it"). The old test
// pinned the DELIBERATE decision to keep allowing past dates while
// the owner had not decided; he has now decided — a promise for a
// date that has already passed cannot be kept, so it cannot be
// locked. This test now pins the rejection, in all three promise
// paths (the rule lives in validatePromiseDate, which POST
// /api/promises, lockPromiseAtomic and lockAgreedPromise all call).
test("past dates are refused (owner decision 2026-12-03: a promise for a date that has already passed cannot be kept)", async () => {
  const yesterday = addDaysISO(dhakaTodayISO(), -1);
  const result = await call.lockAgreedPromise(invPast, yesterday, 5000);
  assert.equal(result.ok, false, `a past date (${yesterday}) must not lock`);
  assert.match(result.error, /today or later/i);
  // Nothing was locked: today still locks afterwards.
  const today = dhakaTodayISO();
  const ok = await call.lockAgreedPromise(invPast, today, 5000);
  assert.equal(ok.ok, true, "a promise dated today must still lock");
});
