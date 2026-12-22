import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readAmount, readDate, amountWords, dateWords, amountFrom } from "../../../lib/ai-call/bangla.mjs";
import { Dialogue, readIntentFrom, readStop, readYesNo } from "../../../lib/ai-call/dialogue.mjs";
const TODAY = "2026-12-22"; // a Tuesday
const bill = { distributor: "করিম ট্রেডার্স", shop: "রহিম স্টোর", number: "১০৪২", balance: 15000, today: TODAY, latestDate: "2027-01-10" };
const at = (step) => { const d = new Dialogue(bill); d.start(); if (step !== "identity") d.hear(["হ্যাঁ"]); return d; };

test("every amount the AI can speak is read back as the same amount", () => {
  for (let v = 100; v <= 99900; v += 100) assert.equal(readAmount(amountWords(v) + " টাকা"), v, amountWords(v));
});
test("every date the AI can speak is read back as the same date", () => {
  for (let i = 1; i < 300; i++) { const d = new Date(Date.parse(TODAY) + i * 864e5).toISOString().slice(0, 10); assert.equal(readDate(dateWords(d).split(", ")[1], TODAY), d); }
});
test("local number and date phrases", () => {
  for (const [s, a, d] of [["আগামী শুক্রবার সাড়ে সাত হাজার", 7500, "2026-12-25"], ["পনেরো হাজার না, পাঁচ হাজার", 5000, null], ["মাসের পাঁচ তারিখ দেড় হাজার", 1500, "2027-01-05"],
    ["সাড়ে ৪০০০", 4500, null], ["৮ হাজার ৫০০ টাকা", 8500, null], ["১২,৫০০ টাকা", 12500, null], ["সাতশো টাকা", 700, null], ["সোমবার না, মঙ্গলবার ছয় হাজার", 6000, "2026-12-29"],
    ["I can pay five thousand on Friday", 5000, "2026-12-25"], ["seven thousand five hundred taka tomorrow", 7500, "2026-12-23"], ["not fifteen thousand, five thousand", 5000, null], ["5 January ten thousand", 10000, "2027-01-05"]])
    assert.deepEqual([readAmount(s), readDate(s, TODAY)], [a, d], s);
});
test("unclear values are never guessed", () => {
  for (const s of ["শাড়ি 7000 টাকা", "আড়ি হাজার টাকা", "দেরি হাজার", "পাঁচ সাত হাজার", "পাঁচ হাজার বা ছয় হাজার", "কিছু টাকা দেব", "দেড় লাখ টাকা", "১৫০০০৯৫০০০ টাকা", ""]) assert.equal(readAmount(s), null, s);
  for (const s of ["সামনের সপ্তাহে", "কাল দিয়েছি", "শুক্রবার বা শনিবার", "তারিখ জানি না", "৩২ তারিখে"]) assert.equal(readDate(s, TODAY), null, s);
});
test("what Chrome really heard: no wrong amount, date or missed opt-out", () => {
  for (const set of ["dev", "new"]) {
    const rows = JSON.parse(fs.readFileSync(new URL(`clips-${set}.json`, import.meta.url), "utf8"));
    const n = { amounts: 0, right: 0, dates: 0, dright: 0, intents: 0, iright: 0 };
    for (const r of rows) {
      const a = amountFrom(r.heard), d = readDate(r.heard[0], TODAY);
      if (r.amount) { n.amounts++; n.right += a === r.amount; }
      if (r.date) { n.dates++; n.dright += d === r.date; }
      assert.ok(a === null || a === r.amount, `amount ${r.said} -> ${r.heard[0]} -> ${a}`);
      assert.ok(d === null || d === r.date, `date ${r.said} -> ${r.heard[0]} -> ${d}`);
      if (["stop", "paid", "dispute", "human", "callback"].includes(r.intent)) { n.intents++; n.iright += readIntentFrom(r.heard) === r.intent; if (r.intent === "stop") assert.ok(r.heard.some(readStop), r.said); }
      else assert.equal(readIntentFrom(r.heard), null, `false intent: ${r.heard[0]}`);
    }
    console.log(set, JSON.stringify(n));
    assert.ok(n.right / n.amounts >= 0.75 && n.dright / n.dates >= 0.9, JSON.stringify(n));
  }
});
test("stop requests in many forms, and near-misses that are not", () => {
  for (const s of ["আমাকে আর ফোন করবেন না", "আর কখনো ফোন দিয়েন না", "আর কল দিবেন না প্লিজ", "ফোন কইরেন না ভাই", "আমার সাথে যোগাযোগ করবেন না", "don't call me again", "Please do not call", "ডোন্ট কল মি এগেইন", "আর ফোন দিবেন না।"]) assert.equal(readStop(s), true, s);
  for (const s of ["এখন ফোন করবেন না, বিকেলে করেন", "শুক্রবার টাকা দেব", "ফোনে কথা বলতে পারি", "টাকা দেব না", "পরে ফোন দেন"]) assert.equal(readStop(s), false, s);
});
test("yes and no", () => {
  for (const s of ["হ্যাঁ ঠিক আছে", "জ্বি একদম ঠিক", "yes", "ঠিক আছে"]) assert.equal(readYesNo(s), true, s);
  for (const s of ["না", "না ভুল বলেছেন", "no"]) assert.equal(readYesNo(s), false, s);
  for (const s of ["না ঠিক আছে", "আচ্ছা দাঁড়ান"]) assert.equal(readYesNo(s), null, s);
});
test("full promise: proposal only after read-back and yes", () => {
  const d = at("collect");
  assert.match(d.hear(["শুক্রবার পাঁচ হাজার টাকা দেব"]).say, /শুক্রবার, পঁচিশ ডিসেম্বর, পাঁচ হাজার টাকা/);
  assert.equal(d.done, null);
  assert.equal(d.hear(["হ্যাঁ ঠিক আছে"]).end, true);
  assert.deepEqual(d.done, { outcome: "proposal", amount: 5000, date: "2026-12-25", needsReview: true, late: false, readBackConfirmed: true });
});
test("amount and day given in separate turns", () => { const d = at("collect"); d.hear(["পাঁচ হাজার টাকা"]); d.hear(["শনিবার"]); d.hear(["জি"]); assert.deepEqual([d.done.amount, d.done.date], [5000, "2026-12-26"]); });
test("a correction during read-back replaces the value and is read back again", () => {
  const d = at("collect"); d.hear(["শুক্রবার পনেরো হাজার টাকা দেব"]);
  assert.match(d.hear(["না পনেরো হাজার না পাঁচ হাজার"]).say, /পাঁচ হাজার টাকা দেবেন/);
  assert.equal(d.done, null); d.hear(["হ্যাঁ"]); assert.equal(d.done.amount, 5000);
});
test("yes with a different amount is a correction, not a yes", () => { const d = at("collect"); d.hear(["শুক্রবার পাঁচ হাজার"]); d.hear(["হ্যাঁ ছয় হাজার"]); assert.equal(d.done, null); d.hear(["হ্যাঁ"]); assert.equal(d.done.amount, 6000); });
test("a plain no forgets both values", () => { const d = at("collect"); d.hear(["শুক্রবার পাঁচ হাজার"]); d.hear(["না"]); assert.deepEqual([d.amount, d.date, d.done], [null, null, null]); });
test("a misheard half is asked again", () => { const d = at("collect"); d.hear(["শুক্রবার শাড়ি 7000 টাকা দেব"]); assert.equal(d.amount, null); assert.equal(d.date, "2026-12-25"); d.hear(["সাড়ে সাত হাজার"]); d.hear(["হ্যাঁ"]); assert.equal(d.done.amount, 7500); });
test("a real miss from a test call: no guess may drop the half", () => {
  for (const h of [["শাড়ি 7000 টাকা", "7000 টাকা"], ["7000 টাকা", "সাড়ে 7000 টাকা"], ["শাড়ি ৭০০০ টাকা", "শারীরিক ৭০০০ টাকা"]]) assert.ok([null, 7500].includes(amountFrom(h)), h.join());
  assert.equal(amountFrom(["দেরি হাজার টাকা", "দেড় হাজার টাকা"]), 1500);
  const d = at("collect"); assert.match(d.hear(["শুক্রবার শাড়ি 7000 টাকা", "শুক্রবার 7000 টাকা"]).say, /সাত হাজার, নাকি সাত হাজার পাঁচশো/);
  assert.match(d.hear(["সাত হাজার পাঁচশো"]).say, /শুক্রবার.*সাত হাজার পাঁচশো টাকা দেবেন/); d.hear(["হ্যাঁ"]); assert.equal(d.done.amount, 7500);
});
test("more than the balance is refused", () => { const d = at("collect"); assert.match(d.hear(["শুক্রবার বিশ হাজার টাকা"]).say, /পনেরো হাজার টাকা/); assert.equal(d.amount, null); });
test("a late date is flagged for the distributor", () => { const d = at("collect"); d.hear(["জানুয়ারির ২০ তারিখে পাঁচ হাজার"]); d.hear(["হ্যাঁ"]); assert.equal(d.done.late, true); });
test("payment claim stays a claim", () => { const d = at("collect"); d.hear(["আমি গত সপ্তাহে ৩০০০ টাকা দিয়ে দিচ্ছি"]); assert.equal(d.done.outcome, "payment_reported"); assert.equal(d.done.amount, 3000); assert.equal(d.done.needsReview, true); });
test("opt-out works at every step, from any guess", () => {
  for (const s of ["identity", "collect"]) { const d = at(s); d.hear(["ডোন্ট কল মি এগেইন"]); assert.equal(d.done.outcome, "contact_declined"); }
  const d = at("collect"); d.hear(["শুক্রবার পাঁচ হাজার"]); d.hear(["আমাকে আর ফোন করবেন", "আমাকে আর ফোন করবেন না"]); assert.equal(d.done.outcome, "contact_declined");
});
test("the bill is never mentioned to the wrong person", () => { const d = new Dialogue(bill); const first = d.start().say, last = d.hear(["না"]).say; assert.equal(d.done.outcome, "wrong_person"); for (const t of [first, last]) assert.doesNotMatch(t, /টাকা|বিল/); });
test("dispute, human, callback", () => { for (const [s, o] of [["বিলটা ভুল আছে", "dispute"], ["একজন মানুষের সাথে কথা বলতে চাই", "human_requested"], ["আমি এখন ব্যস্ত পরে ফোন দেন", "callback_requested"]]) { const d = at("collect"); d.hear([s]); assert.equal(d.done.outcome, o); } });
test("vague answers, silence and hang-up never make a proposal", () => {
  let d = at("collect"); for (let i = 0; i < 3; i++) d.hear(["দেখি হয়তো শুক্রবার পাঁচ হাজার দিতে পারি"]); assert.equal(d.done.outcome, "unclear");
  d = at("collect"); for (let i = 0; i < 3; i++) d.silence(); assert.equal(d.done.outcome, "no_response");
  d = at("collect"); d.hear(["শুক্রবার পাঁচ হাজার"]); d.hangup(); assert.equal(d.done.outcome, "hung_up"); assert.equal(d.done.amount, null);
});
test("conversations always end", () => { const d = at("collect"); let n = 0; while (!d.done && n < 30) { d.hear([n++ % 2 ? "না" : "শুক্রবার পাঁচ হাজার"]); } assert.ok(d.done, "never ended"); });

// --- The station: a fake DueMate and a fake calling engine -------------------
const { startStation, turnsOf, checkSettings } = await import("../src/station.mjs");
const http = await import("node:http");
test("station: settings are checked before anything is called", () => {
  const secret = "s".repeat(32);
  for (const o of [{ url: "http://example.com", secret, target: "phone" }, { url: "x", secret, target: "phone" }, { url: "https://a.example", secret: "short", target: "phone" }, { url: "https://a.example", secret, target: "01711000000" }]) assert.throws(() => checkSettings(o));
  assert.equal(checkSettings({ url: "https://a.example/x", secret, target: "sim" }), "https://a.example/api/ai-calls/station");
});
test("station: sends every guess and silence, and nothing the AI said", () => {
  assert.deepEqual(turnsOf([{ who: "ai", text: "a" }, { who: "retailer", text: "b", alternatives: ["c", "d"] }, { who: "retailer", text: "", silent: true }]), [{ heard: ["b", "c", "d"] }, { silent: true }]);
});
test("station: one claim, one call, honest report, hang-up on request, retried final report", async () => {
  const seen = []; let jobs = [{ id: 7, lease: "L", brief: {} }], failOnce = true;
  const srv = http.createServer(async (q, r) => {
    let b = ""; for await (const d of q) b += d; const m = JSON.parse(b); seen.push(m); assert.equal(q.headers["x-ai-call-secret"], "s".repeat(32));
    if (m.end && failOnce) { failOnce = false; r.writeHead(502); return r.end(); }
    r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify(m.action === "claim" ? { call: jobs.shift() ?? null } : { cancel: m.status === "connected" }));
  });
  await new Promise((k) => srv.listen(0, "127.0.0.1", k));
  const c = { id: "x", status: "Ringing", transcript: [], outcome: null }; let made = 0, done; const ended = new Promise((k) => { done = k; });
  const engine = { schedule: () => { made++; setTimeout(() => { c.status = "Connected"; c.transcript = [{ who: "retailer", text: "জি", alternatives: [] }]; }, 300); return c; }, until: () => ended, cancel: () => { c.status = "Completed"; c.outcome = { outcome: "hung_up" }; done(c); } };
  const s = startStation({ url: `http://127.0.0.1:${srv.address().port}`, secret: "s".repeat(32), engine, pollMs: 50 });
  while (!seen.some((m) => m.end && !failOnce) || seen.filter((m) => m.end).length < 2) await new Promise((k) => setTimeout(k, 50));
  await s.stop(); srv.close();
  assert.equal(made, 1); assert.equal(seen.filter((m) => m.end).at(-1).end, "Cancelled"); assert.deepEqual(seen.filter((m) => m.end).at(-1).turns, [{ heard: ["জি"] }]);
  assert.ok(!seen.some((m) => "outcome" in m), "it never claims a result");
});
test("tens and lakhs: read whole or asked again, never shortened", () => {
  for (const [t, v] of [["একশো পঞ্চাশ টাকা", 150], ["পাঁচ হাজার নয়শো নিরানব্বই টাকা", 5999], ["পাঁচ হাজার পঞ্চাশ টাকা", 5050], ["এক লাখ বিশ হাজার টাকা", 120000], ["1,20,000 টাকা", 120000], ["1 লাখ 20000 টাকা", 120000], ["দুই লাখ পাঁচশো টাকা", 200500], ["5 হাজার 500 টাকা", 5500], ["25 তারিখে পাঁচ হাজার টাকা", 5000],
    ["পাঁচ হাজার টাকা 25 তারিখে", 5000], ["পাঁচ হাজার পঁচিশ তারিখে", 5000], ["সাত হাজার পাঁচশো 28 ডিসেম্বর", 7500], ["পাঁচ হাজার দুই দিন পরে", 5000],
    ["একশো পঞ্চাশ", null], ["পাঁচ হাজার পঁচিশ", null], ["পাঁচ সাত লাখ টাকা", null], ["দেড় লাখ টাকা", null], ["এক লাখ সাড়ে সাত হাজার টাকা", null], ["পাঁচ হাজার সাত হাজার টাকা", null], ["লাখ টাকা", null]]) assert.equal(readAmount(t), v, t);
  for (let v = 100; v < 10_000_000; v += v < 20000 ? 1 : v < 200000 ? 37 : 7919) assert.equal(readAmount(`${amountWords(v)} টাকা`), v, amountWords(v));
});
