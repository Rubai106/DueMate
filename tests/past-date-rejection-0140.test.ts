// Past-date rejection (Batch 3, v0.14.0 — owner decision 2026-12-03
// 23:44, "whatever is realistic do it"): a promise is a commitment
// to pay on a date, and a date that has already passed is nonsense
// the moment it is created — so the promise date must be today or
// later (Dhaka calendar date), inside the existing bounds (due + 14
// days, today + 90 days). The rule lives in validatePromiseDate,
// the ONE date rule every promise path calls — POST /api/promises,
// lockPromiseAtomic, lockAgreedPromise — so all paths agree. Khata
// imports deliberately opt OUT (isRealCalendarDate): an invoice due
// date is not a promise date, and an overdue invoice is exactly
// what a khata holds.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("past_date_rejection_0140");


const call = await import("../lib/call.ts");
const { validatePromiseDate, addDaysISO } = await import("../lib/rules.ts");
const { isRealCalendarDate } = await import("../lib/importRows.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

// Fixed "today" so the boundaries are exact, not clock-dependent.
const TODAY = "2026-11-30";
const YESTERDAY = "2026-11-29";
const TOMORROW = "2026-12-01";

test("validatePromiseDate: yesterday is refused, today and tomorrow lock", () => {
  const err = validatePromiseDate(YESTERDAY, TODAY);
  assert.ok(err, "a past date must be refused");
  assert.match(err, /today or later/i);
  assert.equal(validatePromiseDate(TODAY, TODAY), null, "today is allowed");
  assert.equal(validatePromiseDate(TOMORROW, TODAY), null, "tomorrow is allowed");
});

test("validatePromiseDate: the existing bounds still hold", () => {
  // Exactly 90 days out is allowed; 91 is refused.
  assert.equal(validatePromiseDate("2027-02-28", TODAY), null, "exactly 90 days out is allowed");
  assert.match(validatePromiseDate("2027-03-01", TODAY) ?? "", /90 days/);
  // Impossible dates still fail as calendar errors, not bound errors.
  assert.match(validatePromiseDate("2026-02-30", TODAY) ?? "", /real calendar date/);
  assert.match(validatePromiseDate("tomorrow", TODAY) ?? "", /yyyy-mm-dd/);
});

test("lockPromiseAtomic refuses a past date and locks today", async () => {
  const shop = await db.createShop("Past Date Shop", "01710000083", 50000);
  const inv = await db.createInvoice(shop, "INV-PD1", 10000, "2026-12-20");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  const yesterday = addDaysISO(dhakaTodayISO(), -1);
  const refused = await db.lockPromiseAtomic(inv, 5000, yesterday);
  assert.equal(refused.ok, false, "the atomic lock must refuse a past date");
  assert.match(refused.error, /today or later/i);
  // Nothing was locked: today still locks afterwards.
  const today = dhakaTodayISO();
  const ok = await db.lockPromiseAtomic(inv, 5000, today);
  assert.equal(ok.ok, true, "a promise dated today must still lock");
  assert.equal((await db.listPromises(1)).filter((p) => p.invoice_id === inv).length, 1);
});

test("lockAgreedPromise refuses a past date", async () => {
  const shop = await db.createShop("Past Date Shop 2", "01710000084", 50000);
  const inv = await db.createInvoice(shop, "INV-PD2", 10000, "2026-12-20");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  const yesterday = addDaysISO(dhakaTodayISO(), -1);
  const result = await call.lockAgreedPromise(inv, yesterday, 5000);
  assert.equal(result.ok, false, "the phone path must refuse a past date too");
  assert.match(result.error, /today or later/i);
});

test("khata imports still accept past due dates (overdue invoices are real)", () => {
  // An invoice due last month is exactly what a khata holds — the
  // import date check must not inherit the promise-date lower bound.
  const yesterday = addDaysISO(dhakaTodayISO(), -1);
  assert.equal(isRealCalendarDate(yesterday), true, "a past due date is a real calendar date");
  assert.equal(isRealCalendarDate("2026-01-15"), true, "a long-past due date is still real");
  assert.equal(isRealCalendarDate("2027-06-01"), true, "a far-future due date is still real");
  assert.equal(isRealCalendarDate("2026-02-30"), false, "an impossible date is still rejected");
});
