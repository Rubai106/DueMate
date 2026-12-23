// Real calls through the real calling server, answered by the simulated phone.
import assert from "node:assert/strict"; import fs from "node:fs";
import { startLab, loadEnv, sampleBill } from "../src/server.mjs"; import { SimPhone, telephoneAudio } from "./sim-phone.mjs";
const env = loadEnv(), only = process.argv[2], lab = await startLab({ port: 4011, listen: { silenceMs: 5000 } }), { engine } = lab;
const bill = { ...sampleBill(), today: "2026-12-22", latestDate: "2027-01-10" };
const phone = new SimPhone({ host: env.LAN_IP, user: "sim", password: env.SIM_PASSWORD }); await phone.start();
let pass = 0, fail = 0;
async function scene(name, { answer = "accept", lines = [], hangAfter, hangRightAfter, cancelAt }, check) {
  if (only && !name.includes(only)) return;
  const clips = []; for (const l of lines) clips.push(l === null ? null : telephoneAudio(fs.readFileSync(await engine.voice.say(l, 5, 1.0))));
  phone.answer = answer; let i = 0; phone.removeAllListeners("turn");
  phone.on("turn", () => { if (hangAfter === i) return phone.hangup(); const c = clips[i++]; if (c) setTimeout(() => { phone.play(c); if (hangRightAfter === i - 1) setTimeout(() => phone.hangup(), c.length / 8 + 500); }, 500); });
  const c = engine.schedule({ target: "sim", bill, key: name }); engine.schedule({ target: "sim", bill, key: name }); // asked twice, must call once
  if (cancelAt) { const t = setInterval(() => { if (c.status === cancelAt) { clearInterval(t); engine.cancel(c.id); } }, 50); }
  await Promise.race([engine.until(c), new Promise((_, no) => setTimeout(() => no(new Error("call never finished")), 110000))]).catch((e) => { c.error = e.message; });
  try { check(c); assert.ok(!c.error, c.error); pass++; console.log("PASS", name); } catch (e) { fail++; console.log("FAIL", name, "-", e.message.split("\n").slice(0, 6).join(" ")); }
  console.log("    ", c.events.map((e) => e.status + (e.note ? ` [${e.note}]` : "")).join(" > "), JSON.stringify(c.outcome), c.replyMs.length ? `reply ms ${c.replyMs.join(",")}` : "");
  for (const l of c.transcript) if (l.who === "retailer") console.log("      heard:", l.text || "(silence)");
  await new Promise((k) => setTimeout(k, 700));
}
const states = (c) => c.events.map((e) => e.status).join();
await scene("promise", { lines: ["হ্যাঁ, আমি মালিক।", "শুক্রবার পাঁচ হাজার টাকা দেব।", "হ্যাঁ, ঠিক আছে।"] }, (c) => { assert.equal(states(c), "Scheduled,Calling,Ringing,Connected,Completed"); assert.deepEqual([c.outcome.outcome, c.outcome.amount, c.outcome.date], ["proposal", 5000, "2026-12-25"]); assert.equal(engine.calls.size, 1); assert.ok(phone.heardMs > 5000); });
await scene("correction", { lines: ["হ্যাঁ, বলেন।", "শনিবার পনেরো হাজার টাকা দেব।", "না, পাঁচ হাজার টাকা।", "হ্যাঁ, ঠিক আছে।"] }, (c) => assert.deepEqual([c.outcome.outcome, c.outcome.amount, c.outcome.date], ["proposal", 5000, "2026-12-26"]));
await scene("half thousands", { lines: ["হ্যাঁ, আমি মালিক।", "আগামী শুক্রবার সাড়ে সাত হাজার টাকা দিতে পারবো।", "সাত হাজার পাঁচশো টাকা।", "হ্যাঁ, ঠিক আছে।"] }, (c) => assert.deepEqual([c.outcome.outcome, c.outcome.amount, c.outcome.date], ["proposal", 7500, "2026-12-25"]));
await scene("opt-out", { lines: ["হ্যাঁ, আমি মালিক।", "আমাকে আর ফোন করবেন না।"] }, (c) => assert.equal(c.outcome.outcome, "contact_declined"));
await scene("paid claim", { lines: ["হ্যাঁ, আমি মালিক।", "আমি গত সপ্তাহে তিন হাজার টাকা দিয়ে দিয়েছি।"] }, (c) => { assert.equal(c.outcome.outcome, "payment_reported"); assert.ok([3000, null].includes(c.outcome.amount)); });
await scene("dispute", { lines: ["হ্যাঁ, আমি মালিক।", "বিলটা ভুল আছে, এত টাকা হবে না।"] }, (c) => assert.equal(c.outcome.outcome, "dispute"));
await scene("silence", { lines: [null, null, null, null] }, (c) => assert.equal(c.outcome.outcome, "no_response"));
await scene("hang up midway", { lines: ["হ্যাঁ, আমি মালিক।"], hangAfter: 1 }, (c) => { assert.equal(c.outcome.outcome, "hung_up"); assert.equal(c.endedBy, "retailer"); assert.equal(c.outcome.amount, null); });
await scene("last words", { lines: ["হ্যাঁ, আমি মালিক।", "আমাকে আর ফোন করবেন না।"], hangRightAfter: 1 }, (c) => { assert.equal(c.outcome.outcome, "contact_declined"); assert.equal(c.endedBy, "retailer"); });
await scene("busy", { answer: "busy" }, (c) => { assert.equal(c.status, "Busy"); assert.equal(c.outcome, null); });
await scene("declined", { answer: "decline" }, (c) => { assert.equal(c.status, "Declined"); assert.equal(c.outcome, null); });
await scene("no answer", { answer: "ignore" }, (c) => { assert.equal(c.status, "No answer"); assert.equal(c.outcome, null); });
await scene("cancelled while ringing", { answer: "ignore", cancelAt: "Ringing" }, (c) => assert.equal(c.status, "Cancelled"));
assert.equal(await engine.ready("sim"), null);
phone.stop(); await new Promise((k) => setTimeout(k, 1500));
assert.equal(await engine.ready("sim"), "phone"); console.log("PASS the check sees that the phone left");
await scene("not reachable", {}, (c) => assert.equal(c.status, "Not reachable"));
// The caller window closes: the running call fails honestly, and the next check repairs it.
await phone.start(); phone.answer = "ignore";
if (!only) {
  const c = engine.schedule({ target: "sim", bill, key: "window" }); while (c.status !== "Ringing") await new Promise((k) => setTimeout(k, 50));
  await engine.page.close(); await engine.until(c); assert.equal(c.status, "Failed"); assert.match(c.error, /window closed/); let w; for (let k = 0; k < 70 && (w = await engine.ready("sim")) !== null; k++) await new Promise((r) => setTimeout(r, 1000));
  assert.equal(w, null); console.log("PASS a closed caller window fails the call and is opened again"); await scene("promise again", { lines: ["হ্যাঁ, আমি মালিক।", "শুক্রবার পাঁচ হাজার টাকা দেব।", "হ্যাঁ, ঠিক আছে।"] }, (x) => assert.equal(x.outcome.outcome, "proposal"));
}
console.log(`${pass} passed, ${fail} failed`); await lab.stop(); process.exit(fail ? 1 : 0);
