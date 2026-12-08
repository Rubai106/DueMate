// v0.17.0, final transformation, audit F-05 + F-06 (+ F-16, the
// stop-phrase false positive) — Bangla stop phrases and number words.
//
// F-05: colloquial/informal refusals count ("আর ফোন কইরেন না",
// "আমাকে আর বিরক্ত করবেন না", "আর ফোন করিস না"), with word-boundary
// and denial handling — "কল করবেন না বলিনি" ("I didn't say 'don't
// call'") must NOT revoke, and "ফোন করবেন নাকি?" (a question) must
// not match either.
// F-06: halves — সাড়ে (×1.5 on the next value's unit), আড়াই (2.5),
// দেড় (1.5). "সাড়ে পাঁচ হাজার" must read 5,500, not 5,000.
//
// Note on the "synthetic eval set": the Phase 1 audit's synthetic
// evaluation lived in its own track evidence, not in the repo —
// there is no eval file to extend. Its durable form is this file:
// the deterministic-gate cases the eval measured, pinned as tests.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-bangla-0170-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const call = await import("../lib/call.ts");

after(() => removeTestDir(dir, db));

test("F-05: colloquial and informal refusals stop the call", () => {
  assert.equal(call.isStopRequest("আর ফোন কইরেন না"), true, "কইরেন is the colloquial 'do'");
  assert.equal(call.isStopRequest("আর ফোন কইরো না"), true, "কইরো is the familiar colloquial form");
  assert.equal(call.isStopRequest("আর কল কইরেন না"), true, "the কল form too");
  assert.equal(call.isStopRequest("আমাকে আর বিরক্ত করবেন না"), true, "don't bother me any more");
  assert.equal(call.isStopRequest("আর বিরক্ত কইরেন না"), true, "বিরক্ত with the colloquial verb");
  assert.equal(call.isStopRequest("আর ফোন করিস না"), true, "informal 'you' form");
  assert.equal(call.isStopRequest("আর কল করিস না"), true, "the কল form too");
  assert.equal(call.isStopRequest("ফোন করিস না, বুঝলেন?"), true);
});

test("F-05: the denial false positive (F-16) must NOT revoke", () => {
  assert.equal(call.isStopRequest("কল করবেন না বলিনি"), false, "quoting a refusal to deny it is not a refusal");
  assert.equal(call.isStopRequest("ফোন করবেন না বলিনি"), false);
  assert.equal(call.isStopRequest("আর ফোন করবেন না বলিনাই"), false, "বলিনাই variant");
  assert.equal(call.isStopRequest("কল করবেন না বলি নি"), false, "বলি নি with a space");
  assert.equal(call.isStopRequest("কল করবেন না বলি নাই"), false, "বলি নাই variant");
  assert.equal(
    call.isStopRequest("কল করবেন না বলিনি, আমি বলেছি পরে ফোন করবেন"),
    false,
    "a denial followed by more talk still counts as a denial, not a refusal"
  );
});

test("F-05: word boundaries — questions and ordinary talk do not match", () => {
  assert.equal(call.isStopRequest("ফোন করবেন নাকি?"), false, "'will you call, or what?' is a question, not a refusal");
  assert.equal(call.isStopRequest("হ্যাঁ, হিসাবটা ঠিক আছে"), false);
  assert.equal(call.isStopRequest("I will pay on Monday"), false);
  assert.equal(call.isStopRequest("আপনি কী করেন?"), false);
});

test("F-05: the old refusals still work (regression pins)", () => {
  assert.equal(call.isStopRequest("আর ফোন করবেন না, ধন্যবাদ"), true);
  assert.equal(call.isStopRequest("আর কল করবেন না"), true);
  assert.equal(call.isStopRequest("আর ফন করেন না"), true, "the Whisper mis-hearing still stops the call");
  assert.equal(call.isStopRequest("Please don't call me again"), true);
  assert.equal(call.isStopRequest("stop calling"), true);
  assert.equal(call.isStopRequest("আর ফোন করবেন না। ধন্যবাদ।"), true, "a real refusal after a denial-free phrase still stops");
});

test("F-06: সাড়ে — 'সাড়ে পাঁচ হাজার' reads 5,500, not 5,000", () => {
  assert.deepEqual(call.wordAmounts("সাড়ে পাঁচ হাজার টাকা"), [5500]);
  assert.deepEqual(call.wordAmounts("সাড়ে পাঁচ হাজার"), [], "no currency marker, no amount — the marker rule holds for halves too");
  assert.deepEqual(call.wordAmounts("সাড়ে তিনশো টাকা"), [350]);
  assert.deepEqual(call.wordAmounts("সাড়ে পাঁচশো টাকা"), [550]);
  assert.deepEqual(call.wordAmounts("সাড়ে একশো টাকা"), [150]);
  assert.deepEqual(call.wordAmounts("সাড়ে দুই লাখ টাকা"), [250000]);
  assert.deepEqual(call.wordAmounts("সাড়ে পাঁচ শত টাকা"), [550]);
  assert.deepEqual(call.wordAmounts("সাড়ে পাঁচ টাকা"), [5.5], "a bare half amount is 5.5 — the gate only ever matches it against a 5.5, so it fails closed elsewhere");
  assert.deepEqual(call.wordAmounts("সাড়ে টাকা"), [], "a lone সাড়ে with no value is not an amount");
});

test("F-06: আড়াই (2.5) and দেড় (1.5)", () => {
  assert.deepEqual(call.wordAmounts("আড়াই হাজার টাকা"), [2500]);
  assert.deepEqual(call.wordAmounts("দেড় হাজার টাকা"), [1500]);
  assert.deepEqual(call.wordAmounts("দেড় লাখ টাকা"), [150000]);
  assert.deepEqual(call.wordAmounts("আড়াই লাখ টাকা"), [250000]);
  assert.deepEqual(call.wordAmounts("আড়াইশো টাকা"), [250]);
  assert.deepEqual(call.wordAmounts("দেড়শো টাকা"), [150]);
  assert.deepEqual(call.wordAmounts("আড়াই টাকা"), [2.5]);
});

test("F-06: ordinary word amounts are unchanged (regression pins)", () => {
  assert.deepEqual(call.wordAmounts("পাঁচ হাজার টাকা"), [5000]);
  assert.deepEqual(call.wordAmounts("দশ হাজার টাকা"), [10000]);
  assert.deepEqual(call.wordAmounts("দুই লাখ বিশ হাজার টাকা"), [220000]);
  assert.deepEqual(call.wordAmounts("তিন হাজার পাঁচশো টাকা"), [3500]);
  assert.deepEqual(call.wordAmounts("five thousand taka"), [5000]);
  assert.deepEqual(call.wordAmounts("তেরো তারিখে পাঁচ হাজার টাকা দেবেন"), [5000], "a date word is still not an amount");
  assert.deepEqual(call.wordAmounts("হাজার টাকা"), [], "a bare scale is still not an amount");
});
