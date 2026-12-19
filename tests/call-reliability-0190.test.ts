// Call reliability (v0.19.0, items B5–B7) + the queue-button consent fix.
//
// B5: the 9 Dec audit's headline gap — the Bangla negotiation closed a
// promise on the morning of 9 Dec but failed 3/3 live attempts (the
// model looped, emitted [NONE], and got the weekday wrong). The fix is
// the prompt (dates come from the list, never computed; repeat-back in
// digits; never ask again after a confirmation) AND a deterministic
// lock path in code: repeat-back + unambiguous confirmation closes the
// deal without calling the model at all, so a looping model cannot
// lose an agreement. B6: TTS retries a 429 with backoff and falls
// back cleanly to text — never a fake MP3, never a Twilio <Say>
// fallback (Rubai: no Twilio <Say> fallback; a dead voice means the
// turn continues as text). B7: the marker amount
// must agree with the amounts in the model's own reply, and the
// repeat-back echoes the parsed amount in digits.
import { test, after } from "node:test";
import {mock} from "node:test";
// The transcript fixtures refer to Friday, 11 December. Keep their business clock reproducible.
mock.timers.enable({apis:["Date"],now:new Date("2026-12-11T12:00:00+06:00").getTime()});
after(()=>mock.timers.reset());

import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("call_reliability_0190");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.GROQ_API_KEY = "test-key";

const call = await import("../lib/call.ts");
const ttsAudio = await import("../lib/tts-audio.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.GROQ_API_KEY;
  delete process.env.DUEMATE_GTTS_CLI;
  delete process.env.DUEMATE_TTS_RETRY_DELAY_MS;
  await teardownTestSchema(schema, db);
});

const shop = await db.createShop("Reliability Shop", "01710000091", 50000);
const inv = await db.createInvoice(shop, "INV-RB1", 10000, "2026-12-20");
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" });

// Wednesday 2026-12-09: Friday is 2026-12-11, Monday is 2026-12-14.
const TODAY = "2026-12-09";
const LATEST = "2027-01-03"; // due 2026-12-20 + 14 days
const OUTSTANDING = 10000;

const repeatBack = (amount: string, date: string) =>
  `আপনি কি নিশ্চিত, ${date} ${amount} টাকা দেবেন?`;
const confirmedHistory = (amount = "৫,০০০", date = "শুক্রবার ১১ ডিসেম্বর"): { role: "assistant" | "user"; content: string }[] => [
  { role: "assistant", content: "আসসালামু আলাইকুম, আমি DueMate-এর স্বয়ংক্রিয় সহকারী।" },
  { role: "user", content: "হ্যাঁ, হিসাবটা ঠিক আছে। শুক্রবার পাঁচ হাজার টাকা দিতে পারব।" },
  { role: "assistant", content: repeatBack(amount, date) },
  { role: "user", content: "হ্যাঁ, ঠিক আছে।" },
];

// --- B5: the prompt ---------------------------------------------------------

test("B5: the prompt never lets the model compute a date, repeats the amount in digits, and never asks again after a yes", async () => {
  const gate = await call.canPhoneCall(inv);
  assert.equal(gate.ok, true);
  if (!gate.ok) return;
  const prompt = await call.buildCallSystem(gate.invoice, gate.shop, new Date("2026-12-09T10:00:00+06:00"));
  assert.match(prompt, /Never work out a weekday or a date yourself/);
  assert.match(prompt, /Friday 2026-12-11/, "the list carries the right weekday for the right date, from code");
  assert.match(prompt, /Always include the amount in digits/);
  assert.match(prompt, /পাঁচ হাজার টাকা" is repeated back as ৫,০০০ টাকা/);
  assert.match(prompt, /do NOT ask again/);
  assert.match(prompt, /day and month only — never add a weekday/);
});

// --- B5: the deterministic lock path ----------------------------------------

test("B5: deterministicConfirmation closes on digits + weekday + one yes", () => {
  assert.deepEqual(
    call.deterministicConfirmation(confirmedHistory(), TODAY, LATEST, OUTSTANDING),
    { amount: 5000, date: "2026-12-11" }
  );
});

test("B5: deterministicConfirmation needs digit amount + digit date (v0.23.15)", () => {
  // Day-month digits, amount in words: no longer lockable — the
  // retailer must confirm the amount in digits too.
  assert.equal(
    call.deterministicConfirmation(
      confirmedHistory("পাঁচ হাজার", "২০ ডিসেম্বর"),
      TODAY, LATEST, OUTSTANDING
    ),
    null
  );
  assert.deepEqual(
    call.deterministicConfirmation(
      [
        { role: "user" as const, content: "২০ ডিসেম্বর পাঁচ হাজার টাকা দিতে পারব।" },
        { role: "assistant" as const, content: repeatBack("৫,০০০", "২০ ডিসেম্বর") },
        { role: "user" as const, content: "হ্যাঁ, ঠিক আছে।" },
      ],
      TODAY, LATEST, OUTSTANDING
    ),
    { amount: 5000, date: "2026-12-20" }
  );
  // ISO date in the repeat-back.
  assert.deepEqual(
    call.deterministicConfirmation(
      confirmedHistory("5000", "2026-12-11 তারিখে"),
      TODAY, LATEST, OUTSTANDING
    ),
    { amount: 5000, date: "2026-12-11" }
  );
  // Weekday alone (no day-month digits) never locks (v0.23.15): a
  // weekday is exactly what the model mis-inferred from a garble.
  assert.equal(
    call.deterministicConfirmation(
      confirmedHistory("৫,০০০", "সোমবার"),
      TODAY, LATEST, OUTSTANDING
    ),
    null
  );
});

test("B5: deterministicConfirmation still closes when the retailer repeats the yes while the model loops", () => {
  const history = [
    ...confirmedHistory(),
    { role: "assistant" as const, content: "কবে দিতে পারবেন?" },
    { role: "user" as const, content: "হ্যাঁ, বললাম তো — শুক্রবার দেব।" },
  ];
  assert.deepEqual(
    call.deterministicConfirmation(history, TODAY, LATEST, OUTSTANDING),
    { amount: 5000, date: "2026-12-11" }
  );
});

test("B5: deterministicConfirmation fails closed — changed terms, can't-pay, no, dispute, over-cap, too-late", () => {
  const base = confirmedHistory();
  // The retailer changes the date after confirming.
  assert.equal(
    call.deterministicConfirmation(
      [...base, { role: "assistant" as const, content: "কবে দিতে পারবেন?" }, { role: "user" as const, content: "সোমবার দেব।" }],
      TODAY, LATEST, OUTSTANDING
    ),
    null,
    "a changed date vetoes it"
  );
  // The retailer changes the amount after confirming.
  assert.equal(
    call.deterministicConfirmation(
      [...base.slice(0, 3), { role: "user" as const, content: "হ্যাঁ, ঠিক আছে — তবে তিন হাজার টাকা দেব।" }],
      TODAY, LATEST, OUTSTANDING
    ),
    null,
    "a changed amount vetoes it"
  );
  // Can't-pay after the repeat-back.
  assert.equal(
    call.deterministicConfirmation(
      [...base.slice(0, 3), { role: "user" as const, content: "টাকা দিতে পারব না।" }],
      TODAY, LATEST, OUTSTANDING
    ),
    null,
    "can't-pay vetoes it"
  );
  // No confirmation at all — the retailer asks a question instead.
  assert.equal(
    call.deterministicConfirmation(
      [...base.slice(0, 3), { role: "user" as const, content: "কত টাকা বাকি আছে?" }],
      TODAY, LATEST, OUTSTANDING
    ),
    null,
    "a question is not a confirmation"
  );
  // A "no" standing on its own vetoes it.
  assert.equal(
    call.deterministicConfirmation(
      [...base.slice(0, 3), { role: "user" as const, content: "না, ঠিক আছে না।" }],
      TODAY, LATEST, OUTSTANDING
    ),
    null,
    "a no vetoes it"
  );
  // A dispute raised after the repeat-back.
  assert.equal(
    call.deterministicConfirmation(
      [...base.slice(0, 3), { role: "user" as const, content: "হ্যাঁ, তবে মাল নষ্ট হয়েছে।" }],
      TODAY, LATEST, OUTSTANDING
    ),
    null,
    "a dispute vetoes it"
  );
  // Amount above the outstanding balance.
  assert.equal(
    call.deterministicConfirmation(confirmedHistory("১৫,০০০", "শুক্রবার ১১ ডিসেম্বর"), TODAY, LATEST, OUTSTANDING),
    null,
    "more than the outstanding balance is not a deal"
  );
  // Date past the latest the call can agree (due + 14 days).
  assert.equal(
    call.deterministicConfirmation(confirmedHistory("৫,০০০", "২০ জানুয়ারি"), TODAY, LATEST, OUTSTANDING),
    null,
    "past the latest date is not a deal"
  );
});

test("B5: runCallTurn closes the confirmed deal WITHOUT calling the model — a looping model cannot lose it", async () => {
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("the model must not be called for an already-confirmed deal");
  }) as typeof fetch;
  try {
    const result = await call.runCallTurn(inv, confirmedHistory());
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(fetchCalls, 0, "no Groq call was spent");
    assert.deepEqual(result.action, { type: "PROMISE", date: "2026-12-11", amount: 5000 });
    assert.match(result.reply, /শুক্রবার/);
    assert.match(result.reply, /১১ ডিসেম্বর/);
    assert.match(result.reply, /৫,০০০/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("B5: the full dance with a stubbed model — repeat-back on turn 2, deterministic close on turn 3, at temperature 0.2", async () => {
  const seenBodies: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    seenBodies.push(String(init?.body ?? ""));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন? [NONE]" } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;
  try {
    const turn2 = await call.runCallTurn(inv, [
      { role: "assistant", content: "আসসালামু আলাইকুম, আমি DueMate-এর স্বয়ংক্রিয় সহকারী।" },
      { role: "user", content: "হ্যাঁ, হিসাবটা ঠিক আছে। শুক্রবার পাঁচ হাজার টাকা দিতে পারব।" },
    ]);
    assert.equal(turn2.ok, true);
    if (!turn2.ok) return;
    assert.deepEqual(turn2.action, { type: "NONE" }, "the repeat-back turn marks nothing yet");
    assert.match(turn2.reply, /৫,০০০/, "the repeat-back echoes the amount in digits");
    assert.equal(seenBodies.length, 1);
    assert.equal(JSON.parse(seenBodies[0]).temperature, 0.2, "the call negotiates at temperature 0.2");
    // The retailer confirms — now the model is never consulted.
    const turn3 = await call.runCallTurn(inv, [
      { role: "assistant", content: "আসসালামু আলাইকুম, আমি DueMate-এর স্বয়ংক্রিয় সহকারী।" },
      { role: "user", content: "হ্যাঁ, হিসাবটা ঠিক আছে। শুক্রবার পাঁচ হাজার টাকা দিতে পারব।" },
      { role: "assistant", content: turn2.reply },
      { role: "user", content: "হ্যাঁ, ঠিক আছে।" },
    ]);
    assert.equal(turn3.ok, true);
    if (!turn3.ok) return;
    assert.deepEqual(turn3.action, { type: "PROMISE", date: "2026-12-11", amount: 5000 });
    assert.equal(seenBodies.length, 1, "turn 3 spent no model call");
  } finally {
    globalThis.fetch = realFetch;
  }
});

// --- B7: marker amount validated against the reply --------------------------

test("B7: a marker amount that disagrees with the reply's words is discarded", () => {
  const history = [{ role: "user" as const, content: "হ্যাঁ, ঠিক আছে।" }];
  // Words say 5,000, the marker says 10,000 — the marker loses.
  const bad = call.parseCallAction("পাঁচ হাজার টাকা দেবেন। [PROMISE:2026-12-11:10000]", history);
  assert.deepEqual(bad.action, { type: "NONE" });
  assert.equal(bad.reply, "পাঁচ হাজার টাকা দেবেন।");
  // Digits say 5,000, the marker says 10,000 — the marker loses.
  const badDigits = call.parseCallAction("৫,০০০ টাকা দেবেন। [PROMISE:2026-12-11:10000]", history);
  assert.deepEqual(badDigits.action, { type: "NONE" });
});

test("B7: a marker amount that agrees with the reply is kept — even beside the balance", () => {
  const history = [{ role: "user" as const, content: "হ্যাঁ, ঠিক আছে।" }];
  const good = call.parseCallAction("৫,০০০ টাকা দেবেন। [PROMISE:2026-12-11:5000]", history);
  assert.deepEqual(good.action, { type: "PROMISE", date: "2026-12-11", amount: 5000 });
  // The reply mentions the balance (10,000) AND the agreed 5,000 in
  // words — the marker amount is among the mentioned ones, so it stands.
  const withBalance = call.parseCallAction(
    "বাকি ১০,০০০ টাকা, পাঁচ হাজার টাকা দেবেন। [PROMISE:2026-12-11:5000]",
    history
  );
  assert.deepEqual(withBalance.action, { type: "PROMISE", date: "2026-12-11", amount: 5000 });
  // No amount in the reply at all — the marker stands, as before.
  const bare = call.parseCallAction("ধন্যবাদ। [PROMISE:2026-12-11:5000]", history);
  assert.deepEqual(bare.action, { type: "PROMISE", date: "2026-12-11", amount: 5000 });
});

// --- B6: TTS retry + text-only fallback -------------------------------------

// A stand-in gTTS: fails FAIL_TIMES times with a 429 on stderr, then
// writes a fake MP3. Counts invocations in FAKE_GTTS_COUNT so the test
// can prove the retry count and the cache.
const fakeDir = mkdtempSync(path.join(tmpdir(), "duemate-fake-gtts-"));
const fakeGtts = path.join(fakeDir, "fake-gtts.py");
writeFileSync(
  fakeGtts,
  [
    "import os, sys",
    "count_path = os.environ['FAKE_GTTS_COUNT']",
    "fail_times = int(os.environ.get('FAKE_GTTS_FAIL_TIMES', '0'))",
    "stderr_text = os.environ.get('FAKE_GTTS_STDERR', 'gtts.tts.gTTSError: 429 (Too Many Requests) from TTS API.')",
    "n = int(open(count_path).read() or '0') if os.path.exists(count_path) else 0",
    "n += 1",
    "open(count_path, 'w').write(str(n))",
    "args = sys.argv[1:]",
    "out = args[args.index('-o') + 1]",
    "if n <= fail_times:",
    "    sys.stderr.write(stderr_text)",
    "    sys.exit(1)",
    "open(out, 'wb').write(b'ID3fake-mp3')",
    "",
  ].join("\n")
);
const countFile = path.join(fakeDir, "count.txt");

function fakeCount(): number {
  return existsSync(countFile) ? Number(readFileSync(countFile, "utf8") || "0") : 0;
}

test("B6: a 429 is retried with backoff, the cache still holds, and a dead voice returns null instead of fake audio", async () => {
  process.env.DUEMATE_GTTS_CLI = fakeGtts;
  process.env.DUEMATE_TTS_RETRY_DELAY_MS = "10";
  process.env.FAKE_GTTS_COUNT = countFile;
  process.env.FAKE_GTTS_FAIL_TIMES = "2";
  // The MP3 cache lives in the shared OS temp dir and survives across
  // runs, so each run synthesises its own unique text — a fixed text
  // would hit a previous run's cache and the fake script would never
  // be invoked at all.
  const uniq = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const textOne = `B6 retry test one ${uniq}`;
  const textTwo = `B6 retry test two ${uniq}`;
  try {
    const id = await ttsAudio.synthesizeSpeechFile(textOne);
    assert.match(id, /^[a-f0-9]{16}$/);
    assert.equal(fakeCount(), 3, "two 429s, then success on the third attempt");
    assert.ok(existsSync(ttsAudio.speechFilePath(id) as string), "the MP3 file really exists");
    // Same text again: the cache answers, the script is not run again.
    assert.equal(await ttsAudio.synthesizeSpeechFile(textOne), id);
    assert.equal(fakeCount(), 3, "the cache held — no fourth invocation");
  } finally {
    delete process.env.FAKE_GTTS_FAIL_TIMES;
  }

  // A voice that never comes back: three attempts, then a throw — and
  // the null-returning helper reports it as null. No fake MP3, and no
  // Twilio <Say> fallback is wired anywhere: the turn continues as
  // text (see below).
  process.env.FAKE_GTTS_FAIL_TIMES = "99";
  try {
    await assert.rejects(ttsAudio.synthesizeSpeechFile(textTwo), /429/);
    assert.equal(fakeCount(), 6, "three attempts, then it gives up");
    assert.equal(await ttsAudio.synthesizeSpeechFileOrNull(textTwo), null);
    assert.equal(fakeCount(), 9, "the OrNull path retried the same three times");
    assert.equal(
      existsSync(ttsAudio.speechFilePath(ttsAudio.audioIdForText(textTwo)) as string),
      false,
      "no audio → no fake MP3 file was written"
    );
    // The turn itself never needed the voice: with the model stubbed,
    // the same reply comes back as text while the voice is still dead.
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন? [NONE]" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;
    const turn = await call.runCallTurn(inv, [
      { role: "assistant", content: "আসসালামু আলাইকুম, আমি DueMate-এর স্বয়ংক্রিয় সহকারী।" },
      { role: "user", content: "হ্যাঁ, হিসাবটা ঠিক আছে। শুক্রবার পাঁচ হাজার টাকা দিতে পারব।" },
    ]);
    assert.equal(turn.ok, true, "the turn continues as text with a dead voice");
    if (!turn.ok) return;
    assert.equal(await ttsAudio.synthesizeSpeechFileOrNull(turn.reply), null, "the voice is still dead for this reply");
    assert.match(turn.reply, /৫,০০০/, "the reply text is there — text continues, no audio");
    // And the TwiML route wires no <Say> fallback for a dead voice.
    const twimlRoute = readFileSync(
      path.join(process.cwd(), "app", "api", "call", "twiml", "route.ts"),
      "utf8"
    );
    assert.doesNotMatch(twimlRoute, /synthesizeSpeechFileOrNull/, "the route no longer uses the null-returning helper");
    assert.doesNotMatch(twimlRoute, /Twilio <Say> instead/, "no <Say> fallback wiring in the route");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.FAKE_GTTS_FAIL_TIMES;
  }
});

test("B6: a non-retryable failure fails fast — no pointless retries", async () => {
  process.env.DUEMATE_GTTS_CLI = fakeGtts;
  process.env.DUEMATE_TTS_RETRY_DELAY_MS = "10";
  process.env.FAKE_GTTS_COUNT = countFile;
  process.env.FAKE_GTTS_FAIL_TIMES = "99";
  process.env.FAKE_GTTS_STDERR = "ValueError: text must not be empty";
  const before = fakeCount();
  const failText = `B6 fail fast test ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await assert.rejects(ttsAudio.synthesizeSpeechFile(failText), /ValueError/);
    assert.equal(fakeCount(), before + 1, "one attempt only — a bad invocation is not a 429");
    assert.equal(await ttsAudio.synthesizeSpeechFileOrNull(failText), null);
  } finally {
    delete process.env.FAKE_GTTS_STDERR;
    delete process.env.FAKE_GTTS_FAIL_TIMES;
  }
});

// --- Queue button: the call button follows the recorded-grant rule -----------

test("B5 extra: the queue row's call button greys out on hasCallConsent, not the old boolean", () => {
  // v0.25.0: the queue shows a status, and the Call button lives on the
  // follow-up page. Both follow the recorded-grant rule (consentKind:
  // retailer or attested; demo only on the disposable demo), and the
  // server enforces it again when the outcome is recorded.
  const page = readFileSync(path.join(process.cwd(), "app", "dashboard", "queue", "page.tsx"), "utf8");
  assert.match(page, /const permOk = kind === "retailer" \|\| kind === "attested" \|\| \(kind === "demo" && demo\)/, "the queue status follows the recorded-grant rule");
  assert.doesNotMatch(page, /permissions\.get\(i\.shop_id\)/, "no old boolean permission map");
  const kase = readFileSync(path.join(process.cwd(), "lib", "follow-up-case.ts"), "utf8");
  assert.match(kase, /kind === "retailer" \|\| kind === "attested" \? kind/, "the follow-up page allows a call only on a recorded grant");
  const save = readFileSync(path.join(process.cwd(), "lib", "follow-up.ts"), "utf8");
  assert.match(save, /\(channel==="phone" \|\| channel===null\) && !hasCallConsent\(rec\) && !demoGrant/, "the server refuses a call record without the grant");
});
