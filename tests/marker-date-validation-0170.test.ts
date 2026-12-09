// Marker-date validation (v0.17.0, F-14): parseCallAction must never
// return a PROMISE on a date that does not exist. A model can emit
// [PROMISE:2026-13-40] — the shape matches, but there is no 13th
// month or 40th day. That marker is NONE. Only calendar validity is
// checked at parse time; the today-or-later and 90-day bounds stay
// with the lock path (validatePromiseDate), which owns the decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as call from "../lib/call.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("marker_date_validation_0170");

test("an impossible month/day in the marker parses as NONE, not a promise", () => {
  const r = call.parseCallAction("হ্যাঁ, দেবো। [PROMISE:2026-13-40]", []);
  assert.equal(r.action.type, "NONE", "2026-13-40 is not a date");
  assert.ok(!r.reply.includes("[PROMISE"), "the marker text is still stripped from the reply");
  assert.ok(r.reply.includes("হ্যাঁ"), "the spoken words survive");
});

test("an impossible day (30 February) parses as NONE", () => {
  const r = call.parseCallAction("ঠিক আছে। [PROMISE:2026-02-30:5000]", []);
  assert.equal(r.action.type, "NONE", "2026-02-30 is not a date — the digit amount does not rescue it");
});

test("a real date still parses as a promise (control)", () => {
  const r = call.parseCallAction("হ্যাঁ, দেবো। [PROMISE:2026-12-13:5000]", []);
  assert.equal(r.action.type, "PROMISE");
  if (r.action.type === "PROMISE") {
    assert.equal(r.action.date, "2026-12-13");
    assert.equal(r.action.amount, 5000);
  }
});

test("a leap-day date parses as a promise; a non-leap 29 February does not", () => {
  const leap = call.parseCallAction("হ্যাঁ। [PROMISE:2028-02-29]", []);
  assert.equal(leap.action.type, "PROMISE", "2028-02-29 is a real date");
  const nonLeap = call.parseCallAction("হ্যাঁ। [PROMISE:2027-02-29]", []);
  assert.equal(nonLeap.action.type, "NONE", "2027-02-29 is not a real date");
});
