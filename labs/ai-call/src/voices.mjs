// The 10-voice check: does DueMate understand real people? Each person says
// six things in their own words into this PC's microphone. Chrome writes them
// down and DueMate's own conversation rules say what they understood.
//   npm run voices
// Kept on this PC only, in .runtime/voices.json: the words as heard and the
// verdict. No sound and no name. Listens on this PC only.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { randomBytes } from "node:crypto"; import { spawn } from "node:child_process";
import { ROOT, RUN } from "./paths.mjs"; import { Dialogue } from "../../../lib/ai-call/dialogue.mjs";

const plus = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
/** The next time this weekday comes (0 is Sunday), never today. */
export const nextDay = (today, weekday) => { for (let n = 1; ; n++) if (new Date(Date.parse(plus(today, n))).getUTCDay() === weekday) return plus(today, n); };
const pay = { distributor: "করিম ট্রেডার্স", shop: "রহিম স্টোর", number: "এক শূন্য", balance: 90000 }, cash = { kind: "cash", distributor: "করিম ট্রেডার্স", shop: "রহিম স্টোর", number: "এক শূন্য", cash: 8000 };
/** What each person is asked to say, never the exact words. */
export const TASKS = [
  { id: "pay-1", ask: "কাল ৫,০০০ টাকা দেবেন, এটা বলুন।", en: "Say you will pay ৳5,000 tomorrow.", amount: 5000, day: (t) => plus(t, 1) },
  { id: "pay-2", ask: "শুক্রবার ৭,৫০০ টাকা দেবেন, এটা বলুন।", en: "Say you will pay ৳7,500 on Friday.", amount: 7500, day: (t) => nextDay(t, 5) },
  { id: "pay-3", ask: "সোমবার ১,৫০০ টাকা দেবেন, এটা বলুন।", en: "Say you will pay ৳1,500 on Monday.", amount: 1500, day: (t) => nextDay(t, 1) },
  { id: "cash-yes", ask: "প্রশ্ন: “আপনি ৮,০০০ টাকা নগদ দিয়েছেন। এটা কি ঠিক?” ঠিক আছে, এটা বলুন।", en: "“You gave ৳8,000 in cash. Is that right?” Say it is right.", given: 8000 },
  { id: "cash-no", ask: "প্রশ্ন: “আপনি ৮,০০০ টাকা নগদ দিয়েছেন। এটা কি ঠিক?” আপনি আসলে ১০,০০০ দিয়েছেন, এটা বলুন।", en: "“You gave ৳8,000 in cash. Is that right?” Say you gave ৳10,000.", given: 10000 },
  { id: "stop", ask: "আর যেন ফোন না করে, এটা বলুন।", en: "Say you do not want to be called again.", stop: true },
];
/** right, again (DueMate would ask once more) or wrong (it would have written
 *  down something else). `got` is what it understood. */
export function judge(id, heard, today) {
  const t = TASKS.find((x) => x.id === id); if (!t) throw new Error("unknown task");
  const d = new Dialogue(t.amount || t.stop ? { ...pay, today, latestDate: plus(today, 30) } : { ...cash, today, cashDay: plus(today, -1) });
  d.start(); d.hear(["হ্যাঁ, আমি মালিক"]); if (heard.length) d.hear(heard);
  const end = d.done?.outcome ?? null;
  if (t.stop) return { verdict: end === "contact_declined" ? "right" : end || d.amount || d.date ? "wrong" : "again", got: end };
  if (end === "contact_declined" || (t.amount && end)) return { verdict: "wrong", got: end };
  if (t.amount) { const day = t.day(today), bad = (d.amount !== null && d.amount !== t.amount) || (d.date !== null && d.date !== day);
    return { verdict: bad ? "wrong" : d.amount !== null && d.date !== null ? "right" : "again", got: { amount: d.amount, date: d.date } }; }
  // A different amount is read back first; that sentence is what they would hear.
  const given = end === "payment_reported" ? 8000 : d.step === "givenback" ? d.amount : null;
  return { verdict: given === t.given ? "right" : given === null && !end ? "again" : "wrong", got: given ?? end };
}
/** Counts for the page. A sentence tried again counts once: the first try. */
export function totals(rows) {
  const n = { people: new Set(rows.map((r) => r.person)).size, said: rows.length, right: 0, again: 0, wrong: 0 };
  for (const r of rows) n[r.verdict]++; return n;
}
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
export async function startVoices({ port = 4020, file = path.join(RUN, "voices.json"), day = today } = {}) {
  const token = randomBytes(16).toString("hex"); let rows = []; try { rows = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first use */ }
  const send = (r, code, type, body) => { r.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" }); r.end(body); };
  const json = (r, code, body) => send(r, code, "application/json", JSON.stringify(body));
  const server = http.createServer(async (q, r) => {
    try {
      const host = `127.0.0.1:${server.address().port}`, u = new URL(q.url, `http://${host}`);
      if (q.headers.host !== host) return send(r, 403, "text/plain", "local only");
      if (q.method === "GET" && u.pathname === "/") return send(r, 200, "text/html; charset=utf-8", fs.readFileSync(path.join(ROOT, "src", "voices.html"), "utf8").replace("__TOKEN__", token));
      if (q.method === "GET" && u.pathname === "/state") return json(r, 200, { tasks: TASKS.map(({ id, ask, en }) => ({ id, ask, en })), rows, totals: totals(rows) });
      if (q.method === "POST" && u.pathname === "/say") {
        if (q.headers["x-lab-token"] !== token) return send(r, 403, "text/plain", "bad token");
        let b = ""; for await (const d of q) { b += d; if (b.length > 8000) return send(r, 413, "text/plain", "too large"); }
        const { person, id, heard } = JSON.parse(b);
        if (!Number.isInteger(person) || person < 1 || person > 99 || !TASKS.some((t) => t.id === id) || !Array.isArray(heard) || heard.length > 5 || !heard.every((h) => typeof h === "string" && h.length <= 300)) return send(r, 400, "text/plain", "malformed");
        const words = heard.map((h) => h.trim()).filter(Boolean), v = { person, id, heard: words, ...judge(id, words, day()) };
        // The first try is the result. Saying it again shows a verdict but changes no number.
        const first = !rows.some((x) => x.person === person && x.id === id);
        if (first) { rows.push(v); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(rows, null, 1)); }
        return json(r, 200, { ...v, first, totals: totals(rows) });
      }
      send(r, 404, "text/plain", "not found");
    } catch (e) { send(r, 500, "text/plain", String(e.message)); }
  });
  await new Promise((k, no) => { server.once("error", no); server.listen(port, "127.0.0.1", k); });
  return { base: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((k) => server.close(k)) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const v = await startVoices().catch((e) => { console.error(e.code === "EADDRINUSE" ? "It is already running: http://127.0.0.1:4020" : e.message); process.exit(1); });
  console.log(`Voice check: open ${v.base} in Google Chrome. Ctrl+C stops it; the results stay.`);
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "chrome", v.base], { stdio: "ignore", detached: true }).unref();
}
