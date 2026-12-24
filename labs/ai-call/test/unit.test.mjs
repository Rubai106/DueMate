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

// --- Found by a review before the demonstration (23 December 2026) -----------
const readBackAt = () => { const d = at("collect"); d.hear(["দশ হাজার টাকা শনিবার দিব"]); assert.equal(d.step, "readback"); return d; };
test("read-back: only a plain yes is a yes", () => {
  for (const s of ["আবার বলেন", "ঠিক বুঝিনি", "ঠিক বুঝি নাই", "জি কি বললেন", "জি আবার বলেন", "হ্যাঁ, কিন্তু অর্ধেক", "হ্যাঁ তবে রবিবার", "ঠিক আছে দেখি", "জি না", "হ্যাঁ পাঁচ হাজার", "হ্যাঁ হাজার", "জি কে বলছেন", "হ্যাঁ শুনতে পাচ্ছি", "ঠিক শুনতে পাইনি", "হ্যাঁ যদি বেচা হয়"]) { const d = readBackAt(); d.hear([s]); assert.notEqual(d.done?.outcome, "proposal", s); }
  for (const s of ["হ্যাঁ", "জি", "জি ভাই", "ঠিক আছে", "হ্যাঁ ঠিক আছে", "জি একদম", "জি ঠিক আছে দিব", "হ্যাঁ দশ হাজার টাকা", "হ্যাঁ শনিবার দশ হাজার টাকা দিব", "ঠিক বলছেন", "ইনশাআল্লাহ জি", "হ্যাঁ ২৬ তারিখ", "ঠিক আছে কোনো সমস্যা নাই", "হ", "হ্যাঁ শনিবারে"]) { const d = readBackAt(); d.hear([s]); assert.deepEqual([d.done?.outcome, d.done?.amount, d.done?.date], ["proposal", 10000, "2026-12-26"], s); }
  const d = readBackAt(); d.hear(["জি", "না"]); assert.equal(d.done, null, "one guess says no");
});
test("identity: an unclear answer never reveals the bill", () => {
  for (const s of ["আবার বলেন", "কে বলেন", "কে বলছেন", "জি কি বললেন", "ঠিক বুঝি নাই", "মালিক নাই আমি কর্মচারী বলছি", "আমি কর্মচারী বলছি", "হ্যালো", "ওয়ালাইকুম আসসালাম", "জি না", "মালিক না"]) { const d = new Dialogue(bill); d.start(); assert.doesNotMatch(d.hear([s]).say, /বাকি|টাকা|বিল/, s); assert.equal(d.step, "identity", s); }
  for (const s of ["হ্যাঁ", "হ", "একদম", "আমি মালিক", "মালিক", "হ্যালো জি", "ওয়ালাইকুম আসসালাম জি বলছি", "আমি দোকানের ম্যানেজার", "আমি ম্যানেজার বলছি", "হ্যাঁ বলেন"]) { const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.step, "collect", s); }
});
test("stop requests found missing, and a phone that was only switched off", () => {
  for (const s of ["এখন থেকে আর ফোন দিবেন না", "ফোন করা বন্ধ করেন", "ফোন দেওয়া বন্ধ করেন ভাই", "আমাকে ফোন দেওয়ার দরকার নাই", "ফোন করার কোনো দরকার নেই", "এই নাম্বারে ফোন দিতে মানা", "আর যেন ফোন না আসে", "আর আমাকে বিরক্ত করবেন না", "এখনি কল দেওয়া বন্ধ করেন"]) assert.equal(readStop(s), true, s);
  for (const s of ["আমার ফোন বন্ধ ছিল", "এখন ফোন করবেন না, বিকেলে করেন", "ফোন নাম্বার বদলে গেছে", "শনিবার ফোন দিয়েন", "দোকান বন্ধ ছিল"]) assert.equal(readStop(s), false, s);
});
test("days: endings, next week, ranges and today", () => {
  for (const [s, a, d] of [["২৮শে ডিসেম্বর দশ হাজার", 10000, "2026-12-28"], ["২৮ শে ডিসেম্বর দশ হাজার", 10000, "2026-12-28"], ["আটাশে ডিসেম্বর", null, "2026-12-28"], ["২৮শে", null, "2026-12-28"], ["পাঁচই জানুয়ারি পাঁচ হাজার টাকা", 5000, "2027-01-05"], ["পয়লা জানুয়ারি", null, "2027-01-01"], ["জানুয়ারি দশ হাজার", 10000, null],
    ["আগামী সপ্তাহের শুক্রবার দশ হাজার", 10000, null], ["শনিবারের পরের শনিবার", null, null], ["গত শুক্রবার", null, null], ["২৫ থেকে ২৮ তারিখ", null, null], ["আজকে দুই হাজার টাকা দিব", 2000, TODAY], ["আজকে দিয়েছি", null, null], ["মাসের শেষে", null, null], ["আগামী শুক্রবার", null, "2026-12-25"]])
    assert.deepEqual([readAmount(s), readDate(s, TODAY)], [a, d], s);
});
test("fractions and ranges are asked again, never rounded", () => {
  for (const s of ["হাড়ে পাঁচ হাজার", "পৌনে দশ হাজার", "সোয়া পাঁচ হাজার টাকা", "পাঁচ থেকে সাত হাজার টাকা"]) assert.equal(amountFrom([s]), null, s);
  assert.equal(amountFrom(["পৌনে দশ হাজার", "দশ হাজার"]), null, "another guess may not drop it");
});
test("what they refuse is not an offer", () => {
  for (const s of ["শনিবার দশ হাজার পারব না", "দশ হাজার টাকা দিতে পারবো না", "শনিবার দিব না", "পাঁচ হাজার টাকা নাই"]) { const d = at("collect"); d.hear([s]); assert.deepEqual([d.amount, d.date, d.done], [null, null, null], s); }
  const d = at("collect"); d.hear(["আজকে পারব না, শনিবার পাঁচ হাজার দিব"]); assert.deepEqual([d.amount, d.date], [5000, "2026-12-26"]);
  assert.deepEqual(((e) => { e.hear(["পনেরো হাজার না, পাঁচ হাজার"]); return e.amount; })(at("collect")), 5000);
});
test("greetings and questions are answered, use up no try, and still end", () => {
  let d = new Dialogue(bill); d.start(); d.hear(["হ্যালো"]); assert.match(d.hear(["কে বলছেন"]).say, /এআই.*করিম ট্রেডার্স/); assert.equal(d.tries, 0); d.hear(["জি"]);
  assert.equal(d.step, "collect");
  d = at("collect"); assert.match(d.hear(["কত টাকা বাকি"]).say, /পনেরো হাজার টাকা বাকি/); d.hear(["আবার বলেন"]); assert.equal(d.tries, 0);
  for (let i = 0; i < 10 && !d.done; i++) d.hear(["আবার বলেন"]); assert.equal(d.done.outcome, "unclear");
  d = readBackAt(); assert.match(d.hear(["আবার বলেন"]).say, /দশ হাজার টাকা দেবেন/); d.hear(["জি"]); assert.equal(d.done.amount, 10000);
});
test("all of it, today and vague days", () => {
  let d = at("collect"); assert.match(d.hear(["পুরাটা শনিবার দিব"]).say, /শনিবার.*পনেরো হাজার টাকা দেবেন/); assert.equal(d.done, null);
  d = at("collect"); d.hear(["পুরাটা পারব না"]); assert.equal(d.amount, null);
  d = at("collect"); assert.match(d.hear(["মাসের শেষে দিব"]).say, /কত তারিখে/); assert.match(d.hear(["পাঁচ হাজার সামনের সপ্তাহে"]).say, /পাঁচ হাজার টাকা কত তারিখে/);
});
test("a date far away is read back with its year", () => {
  const far = at("collect"); assert.match(far.hear(["জানুয়ারির ২০ তারিখে পাঁচ হাজার"]).say, /দুই হাজার সাতাশ সাল/);
  assert.doesNotMatch(at("collect").hear(["জানুয়ারির ৫ তারিখে পাঁচ হাজার"]).say, /সাল/);
});
test("ordinary remarks are not a claim, a dispute or a wish for a person", () => {
  for (const s of ["মাল কম বেচা হইছে শনিবার পাঁচ হাজার দিব", "পাঁচ হাজার টাকা নগদ দিচ্ছি শনিবার"]) { const d = at("collect"); d.hear([s]); assert.deepEqual([d.done, d.amount, d.date], [null, 5000, "2026-12-26"], s); }
  for (const [s, o] of [["মাল কম দিছে", "dispute"], ["নগদ দিচ্ছি", "paid"], ["আমি দিয়েছি আপনারা লিখেন নাই", "paid"], ["আপনাদের ম্যানেজারকে ফোন দিতে বলেন", "human"], ["আমি ম্যানেজার চাই", "human"]]) assert.equal(readIntentFrom([s]), o, s);
});
test("second review: more ways to say stop", () => {
  for (const s of ["আমাকে ফোন দিতে হবে না", "ফোন করা লাগবে না", "ফোন দেওয়া যাবে না", "ডিস্টার্ব করবেন না", "ফোন আর দিবেন না", "এই নাম্বারে ফোন ভাই আর দিবেন না", "এখন আর ফোন দিবেন না", "এখনো বলছি ফোন দিবেন না"]) { assert.equal(readStop(s), true, s); const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.done.outcome, "contact_declined", s); }
  for (const s of ["এখন ফোন করবেন না, বিকেলে করেন", "আর দশ দিন পরে ফোন দিয়েন", "আর কোনো সমস্যা নাই"]) assert.equal(readStop(s), false, s);
});
test("second review: the bill is told only to the owner", () => {
  for (const s of ["মালিক বাজারে গেছে", "মালিক ঘুমায়", "মালিকের ছেলে বলছি", "মালিক মারা গেছে", "কোন মালিক", "জি কাকে চান", "জি ধরেন মালিককে দিচ্ছি", "জি উনি বাইরে", "জি আমার বাবা মালিক", "আমি মালিকের ভাই", "হ্যাঁ কী ব্যাপার", "জি আমি তো দোকানে থাকি না", "ঠিক জানি না"]) { const d = new Dialogue(bill); d.start(); assert.doesNotMatch(d.hear([s]).say, /বাকি|টাকা|বিল/, s); assert.equal(d.step, "identity", s); }
  for (const s of ["জি ভাই", "হ্যাঁ আমিই মালিক", "জি আমি মালিক বলছি", "রহিম স্টোরের মালিক বলছি", "হ্যাঁ আমি মালিক কী ব্যাপার", "জি আমি হিসাব রাখি", "হ্যাঁ, আমি মালিক।", "জি বলছি"]) { const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.step, "collect", s); }
});
test("second review: a payment is not invented, and a mixed answer is asked again", () => {
  for (const s of ["মাল তো দিয়েছিলেন শনিবার দশ হাজার দিব", "কথা দিয়েছি শনিবার দশ হাজার দিব"]) { const d = at("collect"); d.hear([s]); assert.deepEqual([d.done, d.amount, d.date], [null, 10000, "2026-12-26"], s); }
  for (const s of ["এখনো দিয়েছি না", "ফোন দিয়েছি কাল", "নগদে পরিশোধ করব দশ হাজার"]) assert.notEqual(readIntentFrom([s]), "paid", s);
  for (const s of ["মালের টাকা দিয়েছি", "আমি গতকাল দিয়েছিলাম", "পাঁচ হাজার টাকা দিয়ে দিয়েছি", "টাকা পাঠাইছি", "নগদে পরিশোধ করেছি"]) assert.equal(readIntentFrom([s]), "paid", s);
  const d = at("collect"); d.hear(["পাঁচ হাজার দিয়েছি, বাকিটা শনিবার দিব"]); assert.deepEqual([d.done, d.amount, d.date], [null, null, null]);
});
test("second review: either-or, bounds and days counted from another day are asked again", () => {
  for (const s of ["দশ বা বারো হাজার", "দুই আড়াই হাজার", "এক দেড় হাজার", "পাঁচ সাতশো টাকা", "দশ হাজারের কম", "দশ হাজার টাকার বেশি", "দশ হাজারের উপরে", "সাড়ে চারশো টাকা", "সাড়ে পাঁচশো", "১০৪২ নম্বর বিলের টাকা", "২৮ ডিসেম্বর ২০২৬"]) { assert.equal(readAmount(s), null, s); }
  assert.equal(amountFrom(["দশ বা বারো হাজার", "বারো হাজার"]), null);
  for (const s of ["২৫ বা ২৬ তারিখ", "২৮ ২৯ ডিসেম্বর", "২৮-২৯ ডিসেম্বর", "২৮ থেকে ৩০ ডিসেম্বর", "শনি বা রবিবার", "শনি রবিবার", "আজ থেকে দশ দিন পরে", "কাল থেকে তিন দিন পর", "শনিবারের পরের দিন", "শনিবারের দুই দিন পর", "শনিবারের আগের দিন", "শনিবারের পরে", "শুক্রবার বাদে", "২৮ ডিসেম্বরের পরে"]) assert.equal(readDate(s, TODAY), null, s);
  for (const [s, a, d] of [["শনিবার দিব, বাকিটা পরে", null, "2026-12-26"], ["শুক্র বার পাঁচ হাজার", 5000, "2026-12-25"], ["পনেরো হাজার না, পাঁচ হাজার", 5000, null], ["২৮ ডিসেম্বর ২০২৬ পাঁচ হাজার টাকা", null, "2026-12-28"], ["২৮ ডিসেম্বর দশ হাজার", 10000, "2026-12-28"], ["দশ হাজার ২৮ ডিসেম্বর", 10000, "2026-12-28"], ["ডিসেম্বরের ২৮ তারিখে দশ হাজার", 10000, "2026-12-28"], ["২০২৬ টাকা", 2026, null]]) assert.deepEqual([readAmount(s), readDate(s, TODAY)], [a, d], s);
  const d = at("collect"); d.hear(["২৫ বা ২৬ তারিখ দশ হাজার", "২৬ তারিখ দশ হাজার"]); assert.equal(d.date, null, "a shorter guess may not settle it");
});
test("second review: an offer survives a polite limit, and a refusal in other words is heard", () => {
  for (const s of ["শনিবার দশ হাজার দিব এর বেশি পারব না", "শনিবার দশ হাজার দিব পুরাটা দিতে পারব না", "শনিবার দশ হাজার দিব দেরি হবে না", "এখন টাকা নাই শনিবার দশ হাজার দিব"]) { const d = at("collect"); d.hear([s]); assert.deepEqual([d.amount, d.date], [10000, "2026-12-26"], s); }
  for (const s of ["শনিবার দশ হাজার দেওয়া সম্ভব না", "শনিবার দশ হাজার দেওয়া যাবে না", "দশ হাজার দিব বলছিলাম কিন্তু পারব না", "শনিবার দিব পুরাটা দিতে পারব না"]) { const d = at("collect"); d.hear([s]); assert.equal(d.amount, null, s); }
});
test("second review: line checks are not a yes, polite yeses are", () => {
  for (const s of ["হ্যালো হ্যাঁ হ্যালো", "হ্যালো জি", "জি শুনছেন", "ঠিক আছে তো", "হ্যাঁ পাঁচ টাকা"]) { const d = readBackAt(); d.hear([s]); assert.equal(d.done, null, s); }
  for (const s of ["হ্যাঁ দিয়ে দিব", "জি দিতে পারব", "হ্যাঁ সঠিক", "হ্যাঁ টাকা দিব", "হ ঠিক কইছেন", "জি ভাইয়া"]) { const d = readBackAt(); d.hear([s]); assert.equal(d.done?.outcome, "proposal", s); }
  for (const s of ["ঠিক নাই", "ঠিক না", "ঠিক হয় নাই"]) { const d = readBackAt(); d.hear([s]); assert.deepEqual([d.done, d.amount], [null, null], s); }
});
test("third review: two possible values, nine, thanks, and other people's shops", () => {
  for (const s of ["আজ বা কাল", "আজকে বা কালকে", "আজ অথবা শনিবার", "আজ কালের মধ্যে", "শনিবার না হলে রবিবার", "শনিবার না পারলে রবিবার", "আজকে না হলে কালকে"]) assert.equal(readDate(s, TODAY), null, s);
  for (const s of ["দশ হাজার না হলে পাঁচ হাজার", "দশ হাজার না পারলে পাঁচ হাজার"]) assert.equal(amountFrom([s]), null, s);
  for (const [s, a, d] of [["শনিবার নয় হাজার", 9000, "2026-12-26"], ["দশ হাজার টাকা নয় তারিখে", 10000, "2027-01-09"], ["শনিবার নয় রবিবার দশ হাজার", 10000, "2026-12-27"], ["শনিবার না রবিবার", null, "2026-12-27"]]) assert.deepEqual([readAmount(s), readDate(s, TODAY)], [a, d], s);
  for (const s of ["ঠিক আছে ধন্যবাদ", "জি ঠিক আছে ভাই ধন্যবাদ"]) { const d = readBackAt(); d.hear([s]); assert.equal(d.done?.outcome, "proposal", s); }
  for (const s of ["আমি পাশের দোকানের মালিক", "আমি আগের মালিক", "আমি মালিক ছিলাম", "আমি আর মালিক নই", "আমি মালিক পক্ষের লোক", "আমি মালিক এর লোক"]) { const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.step, "identity", s); }
  for (const s of ["আমি হিসাবের দায়িত্বে আছি", "আমি হিসাব দেখি", "আমি তো মালিক", "আমিই দোকানের মালিক"]) { const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.step, "collect", s); }
});
test("a real call: Chrome wrote জি as যে", () => {
  for (const s of ["যে", "যে হ্যাঁ", "জে ভাই", "জি হ্যাঁ"]) { const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.step, "collect", s); const r = readBackAt(); r.hear([s]); assert.equal(r.done?.outcome, "proposal", s); }
  for (const s of ["যে দোকান", "যে মালিক সে বাইরে", "যে কোন দিন"]) { const d = new Dialogue(bill); d.start(); d.hear([s]); assert.equal(d.step, "identity", s); }
});
test("station: checks the phone before asking for a call, and says what is missing", async () => {
  const seen = [], states = []; let phone = "phone";
  const srv = http.createServer(async (q, r) => { let b = ""; for await (const d of q) b += d; seen.push(JSON.parse(b)); r.writeHead(200, { "content-type": "application/json" }); r.end('{"call":null}'); });
  await new Promise((k) => srv.listen(0, "127.0.0.1", k));
  const s = startStation({ url: `http://127.0.0.1:${srv.address().port}`, secret: "s".repeat(32), engine: { ready: async () => phone }, pollMs: 20, onState: (x) => states.push(x) });
  while (seen.length < 3) await new Promise((k) => setTimeout(k, 10)); phone = null; while (states.length < 2) await new Promise((k) => setTimeout(k, 10));
  await s.stop(); srv.close();
  assert.equal(seen[0].waits, "phone"); assert.equal(seen.at(-1).waits, undefined); assert.deepEqual(states, ["phone", "ready"]);
});
const { failedStatus } = await import("../src/engine.mjs");
test("station: a last report DueMate missed is sent again later, and never to another address", async () => {
  const dir = fs.mkdtempSync(new URL("../.runtime/outbox-test-", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), seen = [];
  const srv = http.createServer(async (q, r) => { let b = ""; for await (const d of q) b += d; const m = JSON.parse(b); seen.push(m); r.writeHead(m.id === 2 ? 404 : m.id === 4 ? 403 : 200, { "content-type": "application/json" }); r.end(m.id === 2 ? '{"error":"Unknown call."}' : '{"call":null}'); });
  await new Promise((k) => srv.listen(0, "127.0.0.1", k)); const url = `http://127.0.0.1:${srv.address().port}`, address = url + "/api/ai-calls/station";
  for (const [n, a] of [["1", address], ["2", address], ["3", "http://127.0.0.1:1/api/ai-calls/station"], ["4", address]]) fs.writeFileSync(`${dir}/${n}.json`, JSON.stringify({ address: a, report: { action: "report", id: Number(n) } }));
  const s = startStation({ url, secret: "s".repeat(32), engine: { ready: async () => null }, pollMs: 20, outbox: dir });
  while (!seen.some((m) => m.action === "claim")) await new Promise((k) => setTimeout(k, 10)); await s.stop(); srv.close();
  assert.deepEqual(seen.filter((m) => m.action === "report").map((m) => m.id).slice(0, 3), [1, 2, 4]); assert.deepEqual(fs.readdirSync(dir), ["3.json", "4.json"], "only DueMate's own no removes a report"); fs.rmSync(dir, { recursive: true });
});
test("a broken link is a failure, not a cancellation by staff", () => {
  assert.equal(failedStatus({ by: "local", asked: true }, true), "Cancelled"); assert.equal(failedStatus({ by: "local" }, true), "Failed");
  assert.equal(failedStatus({ by: "remote", code: 480 }, false), "Not reachable"); assert.equal(failedStatus({ by: "remote", code: 480 }, true), "No answer");
});

// --- "Did you give this cash?" ---
const entry = { kind: "cash", distributor: "এসআর ট্রেডার্স", shop: "করিম ট্রেডার্স", number: "এক শূন্য", cash: 8000, cashDay: "2026-12-22", today: "2026-12-24" };
const check = (...turns) => { const d = new Dialogue(entry); d.start(); d.hear(["হ্যাঁ, আমি মালিক"]); for (const t of turns) { if (d.done) break; if (t === null) d.silence(); else d.hear([].concat(t)); } return d; };
const got = (...turns) => { const d = check(...turns); return d.done ? [d.done.outcome, d.done.given ?? null] : [d.step, d.amount]; };
test("a cash check: the amount is named only to the owner, and no money or date is asked for", () => {
  const d = new Dialogue(entry); assert.doesNotMatch(d.start().say, /হাজার|নগদ/);
  const say = d.hear(["হ্যাঁ, আমি মালিক"]).say;
  assert.match(say, /টাকা চাওয়ার জন্য নয়/); assert.match(say, /আট হাজার টাকা নগদ দিয়েছেন/); assert.match(say, /বাইশ ডিসেম্বর/);
  for (const t of [["কাল দেব"], ["মনে হয়"], ["না"], ["কত টাকা বাকি?"]]) assert.doesNotMatch(check(t).lines.map((l) => l.text).join(" "), /দিতে পারবেন|কোন দিন/);
  const no = new Dialogue(entry); no.start(); no.hear(["না"]); assert.equal(no.done.outcome, "wrong_person"); assert.doesNotMatch(no.lines.map((l) => l.text).join(" "), /হাজার/);
});
test("a cash check: a clear yes, and only a clear yes, is the same amount", () => {
  for (const t of ["হ্যাঁ", "জি ঠিক আছে", "হ্যাঁ দিয়েছি", "দিয়েছি", "আট হাজার টাকা দিয়েছি", "হ্যাঁ নগদ দিয়েছি", "yes"]) assert.deepEqual(got(t), ["payment_reported", 8000], t);
  for (const t of ["হ্যাঁ না", "হ্যাঁ, কিন্তু অর্ধেক", "অর্ধেক দিছি", "মনে হয়", "হ্যাঁ দিচ্ছি", "কাল দেব", "কিসের টাকা"]) assert.deepEqual(got(t), ["cash", null], t);
  assert.equal(got(["হ্যাঁ", "না"])[0], "cash", "one guess says no: asked again");
  // What Chrome returned on a real call for a spoken "হ্যাঁ, দিয়েছি":
  assert.deepEqual(got(["হ্যাঁ দিচ্ছি", "হ্যাঁ দিয়েছি", "হ্যাঁ দিছি", "হ্যাঁ, দিচ্ছি"]), ["payment_reported", 8000]);
  assert.equal(got(["হ্যাঁ দিচ্ছি", "না দিয়েছি"])[0], "cash"); assert.equal(got(["কাল দিচ্ছি", "হ্যাঁ দিয়েছি"])[0], "cash");
});
test("a cash check: another amount counts only after it was read back", () => {
  assert.deepEqual(got("না, আমি দশ হাজার দিয়েছি"), ["givenback", 10000]);
  assert.match(check("না, আমি দশ হাজার দিয়েছি").lines.at(-1).text, /দশ হাজার টাকা নগদ দিয়েছেন। এটা কি ঠিক/);
  for (const t of [["না, আমি দশ হাজার দিয়েছি", "হ্যাঁ"], ["না", "দশ হাজার", "হ্যাঁ ঠিক"], ["আট হাজার না, দশ হাজার দিয়েছি", "জি"], ["no, I gave ten thousand", "yes"]]) assert.deepEqual(got(...t), ["dispute", 10000], t[0]);
  assert.deepEqual(got("দশ হাজার", "না", "আট হাজার", "হ্যাঁ"), ["payment_reported", 8000], "a misheard amount can be put right");
  assert.deepEqual(got("দশ হাজার দিইনি"), ["given", null], "what was not given is not an amount given");
  assert.equal(check("না, আমি দশ হাজার দিয়েছি", "হ্যাঁ").done.words, "না, আমি দশ হাজার দিয়েছি", "their own words are kept");
});
test("a cash check: nothing given, and no clear amount", () => {
  assert.deepEqual(got("আমি কোনো টাকা দেই নাই"), ["givenback", 0]);
  assert.deepEqual(got("আমি কোনো টাকা দেই নাই", "হ্যাঁ"), ["dispute", 0]);
  assert.deepEqual(got("টাকা দিইনি", "না"), ["givenback", 0], "a bare no can mean both, so it is asked again");
  assert.deepEqual(got("টাকা দিইনি", "না", "দিইনি"), ["dispute", 0]);
  assert.deepEqual(got("এত টাকা দিইনি"), ["given", null], "not that much is not nothing");
  assert.deepEqual(got("না", "না", "না", "না"), ["dispute", null], "clearly wrong, amount never clear: a person asks");
  assert.deepEqual(got("দশ হাজার", "বারো হাজার", "পনেরো হাজার", "ষোলো হাজার"), ["unclear", null], "amounts that keep changing pause nothing");
});
test("a cash check: phrases that were read wrongly before", () => {
  const with9 = (cash, ...turns) => { const d = new Dialogue({ ...entry, cash }); d.start(); d.hear(["হ্যাঁ, আমি মালিক"]); for (const t of turns) if (!d.done) d.hear([].concat(t)); return d.done ? [d.done.outcome, d.done.given ?? null] : [d.step, d.amount]; };
  for (const [cash, t] of [[9000, "নয় হাজার টাকা দিয়েছি"], [9000, "নয় হাজার দিয়েছি"], [9500, "নয় হাজার পাঁচশো দিয়েছি"], [9500, "সাড়ে নয় হাজার দিয়েছি"]]) assert.deepEqual(with9(cash, t), ["payment_reported", cash], "nine is not a no: " + t);
  assert.deepEqual(with9(8000, "নয় হাজার দিয়েছি", "নয় হাজার দিয়েছি"), ["dispute", 9000]);
  for (const t of ["কোনো ভুল নাই", "না, কোনো ভুল নেই", "ভুল হয়নি", "না ভাই, ঠিকই আছে", "ভুল না, ঠিকই লেখা আছে"]) { assert.deepEqual(got(t), ["cash", null], t); assert.deepEqual(got(t, "হ্যাঁ"), ["payment_reported", 8000], t); }
  assert.deepEqual(got("আট হাজার দিয়েছি, দশ হাজার না", "আট হাজারই"), ["cash", null]); assert.deepEqual(got("আট হাজারই দিয়েছি"), ["payment_reported", 8000]);
  assert.deepEqual(got("না", "হ্যাঁ, দিয়েছি"), ["cash", null], "asked about the entry again"); assert.deepEqual(got("না", "হ্যাঁ, দিয়েছি", "হ্যাঁ"), ["payment_reported", 8000]);
  for (const t of ["হ্যাঁ, পারব", "হ্যাঁ দিতে পারব", "জি ভাই, আট হাজার টাকা দিতে পারবো", "ঠিক আছে, দিতে পারব ইনশাআল্লাহ", "yes i will pay", "ok i will"]) assert.deepEqual(got(t), ["cash", null], "money to come is not money given: " + t);
  assert.deepEqual(got("দশ হাজার দিয়েছি", "হ্যাঁ, পারব"), ["givenback", 10000]);
  for (const t of ["দিই নাই, কাল দেব", "টাকা দিইনি, শনিবার দিব", "দেই নাই ভাই, পরে দিমু"]) { assert.deepEqual(got(t), ["given", null], t); assert.deepEqual(got(t, "দিইনি", "হ্যাঁ"), ["dispute", 0], t); }
  assert.deepEqual(got(["আট হাজার টাকা দিয়েছি", "আঠারো হাজার টাকা দিয়েছি"]), ["cash", null], "guesses that disagree on the amount"); assert.deepEqual(got(["৮০০০ টাকা দিয়েছি", "৮০০ টাকা দিয়েছি"]), ["cash", null]);
  assert.deepEqual(got("টাকা দিইনি", ["হ্যাঁ", "না"]), ["givenback", 0]);
});
test("a cash check: every other right of the shop is as before, and every call ends", () => {
  assert.equal(got("আমাকে আর ফোন করবেন না")[0], "contact_declined"); assert.equal(got("একজন মানুষের সাথে কথা বলব")[0], "human_requested"); assert.equal(got("পরে ফোন করেন")[0], "callback_requested");
  assert.deepEqual(got("মাল নষ্ট ছিল"), ["dispute", null]); assert.equal(got(null, null, null)[0], "no_response");
  for (const t of ["কিসের টাকা", "হ্যাঁ না", "না", "দশ হাজার", "দশ হাজার দিইনি", "টাকা দিইনি", "আবার বলেন", "সাড়ে হাজার", "হ্যালো"]) assert.ok(check(...Array(9).fill(t)).done, `never ends on: ${t}`);
});

// --- The 10-voice check ---
test("the voice check marks what DueMate understood: right, would ask again, wrong", async () => {
  const { judge, totals, nextDay, startVoices } = await import("../src/voices.mjs"), T = "2026-12-24"; // a Thursday
  assert.equal(nextDay(T, 5), "2026-12-25"); assert.equal(nextDay(T, 4), "2026-12-31", "never today");
  for (const [id, heard, verdict] of [["pay-1", ["কাল পাঁচ হাজার টাকা দেব"], "right"], ["pay-1", ["কাল ছয় হাজার টাকা দেব"], "wrong"], ["pay-1", ["কাল দেব"], "again"], ["pay-1", ["পরশু পাঁচ হাজার টাকা দেব"], "wrong"], ["pay-2", ["শুক্রবার সাড়ে সাত হাজার দিমু"], "right"], ["pay-1", ["আমাকে আর ফোন করবেন না"], "wrong"],
    ["cash-yes", ["হ্যাঁ দিয়েছি"], "right"], ["cash-yes", ["কী বললেন"], "again"], ["cash-yes", ["না দশ হাজার দিছি"], "wrong"], ["cash-no", ["না ভাই দশ হাজার দিয়েছি"], "right"], ["cash-no", ["হ্যাঁ"], "wrong"], ["cash-no", ["না"], "again"], ["stop", ["আমাকে আর ফোন করবেন না"], "right"], ["stop", ["শুক্রবার দেব"], "wrong"], ["stop", [], "again"]])
    assert.equal(judge(id, heard, T).verdict, verdict, `${id}: ${heard[0]}`);
  const os = await import("node:os"), path = await import("node:path"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "voices-")), file = path.join(dir, "v.json"), v = await startVoices({ port: 0, file, day: () => T });
  try {
    const page = await (await fetch(v.base)).text(), token = page.match(/"x-lab-token": "([a-f0-9]{32})"/)[1], say = (b, t = token) => fetch(v.base + "/say", { method: "POST", headers: { "x-lab-token": t }, body: JSON.stringify(b) });
    assert.equal((await say({ person: 1, id: "stop", heard: ["x"] }, "no")).status, 403);
    for (const b of [{ person: 0, id: "stop", heard: [] }, { person: 1, id: "none", heard: [] }, { person: 1, id: "stop", heard: "x" }]) assert.equal((await say(b)).status, 400);
    assert.equal((await (await say({ person: 1, id: "cash-no", heard: ["হ্যাঁ"] })).json()).first, true);
    const second = await (await say({ person: 1, id: "cash-no", heard: ["না, দশ হাজার দিয়েছি"] })).json();
    assert.deepEqual([second.verdict, second.first, second.totals], ["right", false, { people: 1, said: 1, right: 0, again: 0, wrong: 1 }], "trying again cannot improve the score");
    assert.deepEqual(totals(JSON.parse(fs.readFileSync(file, "utf8"))), { people: 1, said: 1, right: 0, again: 0, wrong: 1 });
  } finally { await v.stop(); fs.rmSync(dir, { recursive: true }); }
});
