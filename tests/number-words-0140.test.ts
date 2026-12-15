// Bangla number-words in the repeat-back gate (audit J-P1-04,
// Batch 3 item 2).
//
// ASR returns words, not digits, when the retailer speaks a number —
// "পাঁচ হাজার টাকা" — and the model echoes the amount in words when
// it repeats it back. The gate used to match digits only, so a
// correct word-only repeat-back failed closed and the promise could
// never lock. wordAmounts reads number words (হাজার/শত/লাখ +
// thousand/hundred/lakh, plus common compounds); the gate accepts a
// word match only when the turn holds exactly ONE distinct word
// amount, and a word parse never overrides a digit parse.
import { test, after } from "node:test";
import {mock} from "node:test";
// The transcript fixtures refer to Friday, 11 December. Keep their business clock reproducible.
mock.timers.enable({apis:["Date"],now:new Date("2026-12-11T12:00:00+06:00").getTime()});
after(()=>mock.timers.reset());

import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("number_words_0140");


const call = await import("../lib/call.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

test("wordAmounts: Bangla scales and compounds", () => {
  assert.deepEqual(call.wordAmounts("পাঁচ হাজার টাকা"), [5000]);
  assert.deepEqual(call.wordAmounts("দশ হাজার টাকা"), [10000]);
  assert.deepEqual(call.wordAmounts("পঞ্চাশ হাজার টাকা"), [50000]);
  assert.deepEqual(call.wordAmounts("এক লাখ টাকা"), [100000]);
  assert.deepEqual(call.wordAmounts("দুই লাখ বিশ হাজার টাকা"), [220000]);
  assert.deepEqual(call.wordAmounts("পাঁচ শত টাকা"), [500]);
  assert.deepEqual(call.wordAmounts("পাঁচশো টাকা"), [500]);
  assert.deepEqual(call.wordAmounts("তিন হাজার পাঁচশো টাকা"), [3500]);
  assert.deepEqual(call.wordAmounts("এক হাজার টাকা"), [1000]);
  assert.deepEqual(call.wordAmounts("হাজার টাকা"), [], "a bare scale with no multiplier is not an amount");
});

test("wordAmounts: English scales", () => {
  assert.deepEqual(call.wordAmounts("five thousand taka"), [5000]);
  assert.deepEqual(call.wordAmounts("twenty thousand taka"), [20000]);
  assert.deepEqual(call.wordAmounts("one lakh taka"), [100000]);
  assert.deepEqual(call.wordAmounts("five hundred taka"), [500]);
});

test("wordAmounts: digit multiplier, date words, and the marker rule", () => {
  assert.deepEqual(call.wordAmounts("৫ হাজার টাকা"), [5000], "a Bangla digit before a scale works");
  assert.deepEqual(
    call.wordAmounts("তেরো তারিখে পাঁচ হাজার টাকা দেবেন"),
    [5000],
    "a date word (তেরো তারিখে) is not an amount"
  );
  assert.deepEqual(call.wordAmounts("পাঁচ হাজার"), [], "no currency marker, no amount");
  assert.deepEqual(call.wordAmounts("আপনি কী করেন?"), [], "ordinary words are not amounts");
  assert.deepEqual(call.wordAmounts("কয়েক হাজার টাকা"), [], "a vague quantity is not an amount");
  assert.deepEqual(call.wordAmounts("৫,০০০ টাকা"), [], "digit groups stay the digit path's job");
  assert.deepEqual(
    call.wordAmounts("পাঁচ হাজার টাকা আর দশ হাজার টাকা"),
    [5000, 10000],
    "two phrases read as two amounts"
  );
});

test("gate: word/weekday-only repeat-back no longer counts — digits required (v0.23.15)", () => {
  // Superseded rule: the 15 Dec live voice test showed the model
  // inferring a date from garbled speech, so a lock now needs the
  // amount AND day-month in digits in the repeat-back.
  const words = [
    { role: "assistant", content: "আপনি কি নিশ্চিত, শুক্রবার পাঁচ হাজার টাকা দেবেন?" },
    { role: "user", content: "হ্যাঁ, ঠিক আছে" },
  ] as { role: "assistant" | "user"; content: string }[];
  assert.equal(call.hasRepeatBackConfirmation(words, 5000, "2026-12-11"), false, "word amount + weekday alone never locks");
  const digits = [
    { role: "assistant", content: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?" },
    { role: "user", content: "হ্যাঁ, ঠিক আছে" },
  ] as { role: "assistant" | "user"; content: string }[];
  assert.equal(call.hasRepeatBackConfirmation(digits, 5000, "2026-12-11"), true);
  assert.equal(call.hasRepeatBackConfirmation(digits, 10000, "2026-12-11"), false, "the wrong amount still fails");
});

test("gate: a date word in the same turn does not confuse the amount", () => {
  const history = [
    { role: "assistant", content: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?" },
    { role: "user", content: "হ্যাঁ" },
  ] as { role: "assistant" | "user"; content: string }[];
  assert.equal(call.hasRepeatBackConfirmation(history, 5000, "2026-12-11"), true);
});

test("gate: ambiguous word amounts fail closed", () => {
  const twoAmounts = [
    { role: "assistant", content: "আপনি কি নিশ্চিত, পাঁচ হাজার টাকা না দশ হাজার টাকা দেবেন?" },
    { role: "user", content: "হ্যাঁ" },
  ] as { role: "assistant" | "user"; content: string }[];
  assert.equal(call.hasRepeatBackConfirmation(twoAmounts, 5000, "2026-12-11"), false);
  assert.equal(call.hasRepeatBackConfirmation(twoAmounts, 10000, "2026-12-11"), false);
  const vague = [
    { role: "assistant", content: "আপনি কি নিশ্চিত, কয়েক হাজার টাকা দেবেন?" },
    { role: "user", content: "হ্যাঁ" },
  ] as { role: "assistant" | "user"; content: string }[];
  assert.equal(call.hasRepeatBackConfirmation(vague, 5000, "2026-12-11"), false);
});

test("gate: a digit repeat-back locks ৳5,000 through lockAgreedPromise (v0.23.15)", async () => {
  const shop = await db.createShop("Word Shop", "01710000085", 50000);
  const inv = await db.createInvoice(shop, "INV-NW1", 10000, "2026-12-20");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  const history = [
    { role: "assistant", content: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?" },
    { role: "user", content: "হ্যাঁ, ঠিক আছে" },
  ] as { role: "assistant" | "user"; content: string }[];
  const result = await call.lockAgreedPromise(inv, "2026-12-11", 5000, history);
  assert.equal(result.ok, true, "the digit repeat-back locks");
  const promises = (await db.listPromises(1)).filter((p) => p.invoice_id === inv);
  assert.equal(promises.length, 1);
  assert.equal(promises[0].amount, 5000);
});

test("parseCallAction: a word amount fills a marker with no digit amount", () => {
  const withWords = call.parseCallAction("পাঁচ হাজার টাকা দেবেন [PROMISE:2026-12-11]", []);
  assert.equal(withWords.action.type, "PROMISE");
  assert.equal((withWords.action as { amount?: number }).amount, 5000);
  const ambiguous = call.parseCallAction("পাঁচ হাজার টাকা না দশ হাজার টাকা দেবেন [PROMISE:2026-12-11]", []);
  assert.equal((ambiguous.action as { amount?: number }).amount, undefined, "two word amounts leave the amount undefined");
  // v0.19.0, item B7 — changed: a digit amount in the marker no longer
  // wins over words that contradict it. The words say 5,000 and the
  // marker says 7,000 — the marker is discarded, not trusted, because
  // a mis-heard amount in the marker would lock a figure the retailer
  // never agreed. The digit still stands when the words agree with it:
  // the word parse never overrides a digit marker.
  const contradicts = call.parseCallAction("পাঁচ হাজার টাকা দেবেন [PROMISE:2026-12-11:7000]", []);
  assert.deepEqual(contradicts.action, { type: "NONE" }, "a digit amount that contradicts the reply's words is discarded");
  const agrees = call.parseCallAction("সাত হাজার টাকা দেবেন [PROMISE:2026-12-11:7000]", []);
  assert.equal((agrees.action as { amount?: number }).amount, 7000, "a digit amount the words agree with still stands");
});
