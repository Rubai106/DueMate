// Voice hardening (v0.23.15) — regression tests for every garble
// string from the 15 Dec live voice test (gTTS → Whisper → logic):
//
//  - "আর ফোন কর্বেন্না" (stop) read isStop=false; the model saved the
//    refusal instead of revoking permission.
//  - "আমি আগামি শোম্বার বিশ হাজার টাকা দেবো।" (next Monday 21 Dec,
//    20,000) — the model inferred "বুধবার ১৬ ডিসেম্বর" and a lock
//    landed on a date that was never repeat-back confirmed.
//  - শম্বার/পন্ছিশ (over-cap Monday 25,000), একুষ/পোছিশ (21 Dec
//    25,000), একুষ/বিশ (21 Dec 20,000) all read as "clarify".
//  - "হ্যে, তিকাছে, নিশ্জিত" (yes, okay, confirmed) read as no
//    confirmation at all.
//  - Dispute garbles "মাল নাস্ট… বিল্টা ভুল" / "মাল নাশ্টো".
//
// Fixes pinned here: fuzzy stop detection (skeleton + edit distance,
// negation always required), fuzzy weekday/amount/confirm parsing,
// and a lock that NEVER lands on a model-inferred date/amount
// differing from the retailer's own parsed terms — the repeat-back
// must carry amount + day-month digits and be confirmed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./auth-hooks.mjs", import.meta.url);
const call = await import("../lib/call.ts");
const { interpretTurn } = await import("../lib/browser-turns.ts");

// Tuesday 15 Dec 2026 — the live-test date. Next Monday is 21 Dec.
const TODAY = "2026-12-15";
const LATEST = "2027-01-05";
const OUTSTANDING = 50000;

// --- Fuzzy stop -------------------------------------------------------------

test("stop: the live-test garble and its variants revoke", () => {
  for (const text of [
    "আর ফোন কর্বেন্না", // the live-test transcript itself
    "আর ফোন করবেন না।",
    "করবেন না",
    "কর্বেন্না",
    "করেন না",
    "কল করবেন না",
    "আর কল করেন না",
    "ফোন করা বন্ধ",
    "ফোন করা বন্ধ করুন",
    "বন্ধ করুন",
    "আর কল না",
    "আর ফোন না",
    "আমাখে আর কল করেন না, ফোন করা বন্ধো করুন।", // live-test stop2 transcript
  ]) {
    assert.equal(call.isStopRequest(text), true, text);
    assert.equal(interpretTurn(text, TODAY).intent, "stop", text);
  }
});

test("stop: no false positives on promise speech or questions", () => {
  for (const text of [
    "ফোন করুন",
    "আর ফোন করবেন?",
    "ফোন করবেন নাকি?",
    "আমি আগামি শোম্বার বিশ হাজার টাকা দেবো।",
    "সোমবার বিশ হাজার টাকা দেব, পরে ফোন করুন।",
    "আমার ফোন বন্ধ ছিল",
    "কল করবেন না বলিনি",
    "হ্যাঁ, হিসাবটা ঠিক আছে",
    "আপনি কী করেন?",
  ]) {
    assert.equal(call.isStopRequest(text), false, text);
  }
});

// --- Fuzzy weekday / amount parsing ------------------------------------------

test("weekday garbles শোম্বার/শম্বার/সম্বার all read as সোমবার (Mon 21 Dec)", () => {
  for (const day of ["শোম্বার", "শম্বার", "সম্বার", "সোমবার"]) {
    assert.equal(call.agreedDateFromText(`আমি আগামি ${day} বিশ হাজার টাকা দেবো।`, TODAY), "2026-12-21", day);
    assert.equal(call.weekdayFromText(day)?.weekday, 1, day);
  }
});

test("amount garbles পন্ছিশ/পোছিশ = 25, একুষ = 21, বিশ = 20", () => {
  assert.deepEqual(call.wordAmounts("পন্ছিশ হাজার টাকা"), [25000]);
  assert.deepEqual(call.wordAmounts("পোছিশ হাজার টাকা"), [25000]);
  assert.deepEqual(call.wordAmounts("বিশ হাজার টাকা"), [20000]);
  // একুষ ডিসেম্বর is a date (21 Dec), never an amount.
  assert.equal(call.agreedDateFromText("আমি একুষ ডিসেম্বর পোছিশ হাজার টাকা দেবো।", TODAY), "2026-12-21");
  assert.equal(call.agreedAmountFromText("আমি একুষ ডিসেম্বর পোছিশ হাজার টাকা দেবো।"), 25000);
  assert.equal(call.agreedAmountFromText("আমি একুষ ডিসেম্বর বিশ হাজার টাকা দেবো।"), 20000);
});

test("interpretTurn: every live-test proposal parses to its real terms", () => {
  assert.deepEqual(interpretTurn("আমি আগামি শম্বার পন্ছিশ হাজার টাকা দেবো।", TODAY),
    { intent: "proposal", amount: 25000, date: "2026-12-21" });
  assert.deepEqual(interpretTurn("আমি আগামি শোম্বার বিশ হাজার টাকা দেবো।", TODAY),
    { intent: "proposal", amount: 20000, date: "2026-12-21" });
  assert.deepEqual(interpretTurn("আমি একুষ ডিসেম্বর পোছিশ হাজার টাকা দেবো।", TODAY),
    { intent: "proposal", amount: 25000, date: "2026-12-21" });
  assert.deepEqual(interpretTurn("আমি একুষ ডিসেম্বর বিশ হাজার টাকা দেবো।", TODAY),
    { intent: "proposal", amount: 20000, date: "2026-12-21" });
});

test("interpretTurn: dispute garbles read as dispute", () => {
  assert.equal(interpretTurn("মাল নাস্ট এশেছে আর বিল্টা ভুল আছে. আগে জাচাই করুন.", TODAY).intent, "dispute");
  assert.equal(interpretTurn("চালান ভুল আছে, মাল নাশ্টো।", TODAY).intent, "dispute");
});

// --- Fuzzy confirmation -------------------------------------------------------

test("confirm garbles হ্যে/তিকাছে/নিশ্জিত confirm; a না still vetoes", () => {
  assert.equal(call.isConfirmationTurn("হ্যে, তিকাছে, নিশ্জিত"), true);
  assert.equal(call.isConfirmOnlyTurn("হ্যে, তিকাছে, নিশ্জিত"), true);
  assert.equal(interpretTurn("হ্যে, তিকাছে, নিশ্জিত", TODAY).intent, "yes");
  assert.equal(call.isConfirmationTurn("হ্যাঁ, ঠিক আছে, নিশ্চিত।"), true);
  assert.equal(call.isConfirmationTurn("না, ঠিক আছে না"), false);
  assert.equal(call.isConfirmOnlyTurn("হ্যে, তবে সোমবার দেব"), false, "extra terms are not a bare yes");
});

// --- The lock never lands on a model-inferred date ----------------------------

const ACCEPTABLE_USER = { role: "user" as const, content: "আমি আগামি শোম্বার বিশ হাজার টাকা দেবো।" };
const MODEL_INFERRED = { role: "assistant" as const, content: "আপনি ২০,০০০ টাকা বুধবার ১৬ ডিসেম্বর দিতে পারবেন, নিশ্চিত?" };
const GARBLED_YES = { role: "user" as const, content: "হ্যে, তিকাছে, নিশ্জিত" };

test("lock: model-inferred Wed 16 Dec never locks over the retailer's Monday", () => {
  const history = [ACCEPTABLE_USER, MODEL_INFERRED, GARBLED_YES];
  assert.equal(call.deterministicConfirmation(history, TODAY, LATEST, OUTSTANDING), null);
  assert.equal(call.hasRepeatBackConfirmation(history, 20000, "2026-12-16"), false,
    "the inferred date was never the retailer's proposal");
  assert.equal(call.hasRepeatBackConfirmation(history, 20000, "2026-12-21"), false,
    "and Monday was never repeat-back confirmed either — clarify, don't lock");
});

test("lock: digit repeat-back of the retailer's own terms + garbled yes locks Mon 21 Dec", () => {
  const history = [
    ACCEPTABLE_USER,
    { role: "assistant" as const, content: call.repeatBackReply(20000, "2026-12-21") },
    GARBLED_YES,
  ];
  assert.match(history[1].content, /সোমবার ২১ ডিসেম্বর ২০,০০০ টাকা/);
  assert.deepEqual(call.deterministicConfirmation(history, TODAY, LATEST, OUTSTANDING),
    { amount: 20000, date: "2026-12-21" });
  assert.equal(call.hasRepeatBackConfirmation(history, 20000, "2026-12-21"), true);
});

test("lock: repeat-back must carry amount + date digits (Bangla or Latin)", () => {
  const weekdayOnly = [
    ACCEPTABLE_USER,
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, সোমবার ২০,০০০ টাকা দেবেন?" },
    GARBLED_YES,
  ];
  assert.equal(call.deterministicConfirmation(weekdayOnly, TODAY, LATEST, OUTSTANDING), null,
    "weekday-only repeat-back never locks");
  const wordAmount = [
    ACCEPTABLE_USER,
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, সোমবার ২১ ডিসেম্বর বিশ হাজার টাকা দেবেন?" },
    GARBLED_YES,
  ];
  assert.equal(call.deterministicConfirmation(wordAmount, TODAY, LATEST, OUTSTANDING), null,
    "word-amount repeat-back never locks");
  const latin = [
    ACCEPTABLE_USER,
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, 21 December 20000 টাকা দেবেন?" },
    GARBLED_YES,
  ];
  assert.deepEqual(call.deterministicConfirmation(latin, TODAY, LATEST, OUTSTANDING),
    { amount: 20000, date: "2026-12-21" }, "Latin digits count");
});

test("lock: a changed amount/date after the repeat-back still vetoes", () => {
  const base = [
    ACCEPTABLE_USER,
    { role: "assistant" as const, content: call.repeatBackReply(20000, "2026-12-21") },
  ];
  assert.equal(call.deterministicConfirmation(
    [...base, { role: "user" as const, content: "হ্যাঁ, তবে পন্ছিশ হাজার টাকা দেব।" }],
    TODAY, LATEST, OUTSTANDING), null, "garbled changed amount vetoes");
  assert.equal(call.deterministicConfirmation(
    [...base, { role: "user" as const, content: "না, বুধবার দেব।" }],
    TODAY, LATEST, OUTSTANDING), null, "a no + changed date vetoes");
});
