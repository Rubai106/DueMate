// The whole loop on this PC: a browser clicks "Schedule AI call" in DueMate,
// the station places a real call, the simulated phone answers with computer
// speech, staff approve on Today and the retailer confirms on their link.
//   DATABASE_URL=postgres://.../x_demo BASE=http://127.0.0.1:3480 AI_CALL_STATION_SECRET=... node test/duemate-call.mjs [scene]
// Only a disposable database whose name ends in _demo. Pictures: .runtime/shots
import fs from "node:fs"; import path from "node:path"; import { randomBytes, scryptSync } from "node:crypto"; import { createRequire } from "node:module"; import { chromium } from "playwright-core";
import { startLab, loadEnv } from "../src/server.mjs"; import { startStation } from "../src/station.mjs"; import { RUN } from "../src/paths.mjs"; import { SimPhone, telephoneAudio } from "./sim-phone.mjs"; import { startFilm } from "./record.mjs";
const pg = createRequire(new URL("../../../package.json", import.meta.url))("pg");
const url = process.env.DATABASE_URL ?? "", base = process.env.BASE ?? "http://127.0.0.1:3480", secret = process.env.AI_CALL_STATION_SECRET, only = process.argv[2];
if (!/_demo$/.test(new URL(url).pathname) || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("refusing: use a local disposable database whose name ends in _demo");
const db = new pg.Client({ connectionString: url }); await db.connect(); const q = async (s, a = []) => (await db.query(s, a)).rows[0];
const shots = path.join(RUN, "shots"); fs.mkdirSync(shots, { recursive: true });
let pass = 0, fail = 0; const check = (name, ok, more = "") => { if (ok) pass++; else fail++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : more); };

// --- Invented business ---
await db.query("UPDATE dataset_settings SET disposable=true");
const tag = randomBytes(3).toString("hex"), salt = randomBytes(16), pw = "pw-" + tag;
const D = (await q("INSERT INTO distributors(name,status,approved_at) VALUES('করিম ট্রেডার্স','approved',now()) RETURNING id")).id;
await db.query("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,'admin',$3,now())", ["call-" + tag, salt.toString("hex") + ":" + scryptSync(pw, salt, 64).toString("hex"), D]);
let n = 0;
async function bill(name, number) {
  const shop = (await q("INSERT INTO shops(name,phone,weekly_cap,distributor_id) VALUES($1,$2,900000,$3) RETURNING id", [name, number ?? "0171" + String(Date.now() % 1e6).padStart(6, "0") + n++, D])).id;
  await db.query("INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at,captured_by,captured_at) VALUES($1,true,'retailer-link','ai-calls','1',now(),'retailer',now())", [shop]);
  return { shop, id: (await q("INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date) VALUES($1,$2,$3,15000,current_date-6) RETURNING id", [shop, D, `INV-${1040 + n}`])).id };
}
// --- Everything real: calling server, station, phone, browser ---
const env = loadEnv(), lab = await startLab({ port: 4013, listen: { silenceMs: 5000 } }), { engine } = lab;
const phone = new SimPhone({ host: env.LAN_IP, user: "sim", password: env.SIM_PASSWORD }); await phone.start();
const station = startStation({ url: base, secret, target: "sim", engine, pollMs: 1000, log: (m) => console.log("     station:", m) });
const web = await chromium.launch({ channel: "chrome", headless: true });
async function open(width) { const c = await web.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" }), p = await c.newPage(); p.setDefaultTimeout(15000); p.bad = []; p.on("pageerror", (e) => p.bad.push(String(e))); p.on("console", (m) => m.type() === "error" && p.bad.push(m.text())); return p; }
const shot = (p, name) => p.screenshot({ path: path.join(shots, name + ".png"), fullPage: true }), fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const p = await open(1280); await p.goto(base + "/login", { waitUntil: "networkidle" });
await p.fill("input[autocomplete=username]", "call-" + tag); await p.fill("input[autocomplete=current-password]", pw); await p.press("input[autocomplete=current-password]", "Enter"); await p.waitForURL((u) => !u.pathname.startsWith("/login"));
const session = await p.context().storageState();
const answer = async (how, lines = []) => {
  const clips = []; for (const l of lines) clips.push(telephoneAudio(fs.readFileSync(await engine.voice.say(l, 5, 1.0))));
  phone.answer = how; let i = 0; phone.removeAllListeners("turn"); phone.on("turn", () => { const c = clips[i++]; if (c) setTimeout(() => phone.play(c), 500); });
};
const panel = p.locator("#ai-call");
async function callFrom(b, name) {
  await p.goto(`${base}/dashboard/follow-up/${b.id}`, { waitUntil: "networkidle" });
  await panel.getByRole("button", { name: "Schedule AI call" }).click();
  await panel.getByLabel(/Shop name/).fill(name); if (!(await panel.getByLabel(/Your business name/).inputValue())) await panel.getByLabel(/Your business name/).fill("করিম ট্রেডার্স");
  await shot(p, `form-${b.id}`); await panel.getByRole("button", { name: "Call now" }).dblclick();
}
const ended = async (b) => { for (let k = 0; k < 220; k++) { const r = await q("SELECT *, outcome_date::text AS day FROM ai_calls WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [b.id]); if (r?.ended_at) return r; await new Promise((x) => setTimeout(x, 500)); } throw new Error("the call never ended"); };
const scene = async (name, f) => { if (only && !name.includes(only)) return; console.log("---", name); try { await f(); } catch (e) { check(name, false, e.message.split("\n").slice(0, 4).join(" ")); await shot(p, "failed-" + name.replace(/\W+/g, "-")).catch(() => {}); } };

await scene("promise", async () => {
  const b = await bill("রহিম স্টোর"); await answer("accept", ["হ্যাঁ, আমি মালিক।", "শুক্রবার পাঁচ হাজার টাকা দেব।", "হ্যাঁ, ঠিক আছে।"]);
  await callFrom(b, "রহিম স্টোর");
  await panel.getByText("Connected. The AI is speaking").waitFor({ timeout: 40000 }); await panel.getByText("আমি মালিক", { exact: false }).first().waitFor({ timeout: 40000 }); await shot(p, "live-1280"); check("the page follows the call live, without a second call button", (await p.getByText("Call retailer").count()) === 0);
  const r = await ended(b); check("DueMate heard ৳5,000", r.outcome === "proposal" && r.outcome_amount === 5000, JSON.stringify([r.outcome, r.outcome_amount, r.status]));
  check("a double click made one call", Number((await q("SELECT count(*) n FROM ai_calls WHERE invoice_id=$1", [b.id])).n) === 1);
  await panel.getByRole("button", { name: "Approve proposal" }).waitFor(); await shot(p, "result-1280");
  const c = await web.newContext({ viewport: { width: 360, height: 800 }, storageState: session }), m = await c.newPage(); await m.goto(base + "/dashboard", { waitUntil: "networkidle" });
  await m.locator("#ai-calls").scrollIntoViewIfNeeded(); check("Today fits a 360 px phone", await fits(m)); await shot(m, "today-360"); await p.goto(base + "/dashboard", { waitUntil: "networkidle" }); await shot(p, "today-1280");
  await m.locator("#ai-calls").getByRole("button", { name: "Approve proposal" }).click(); await m.getByText("Approved. It is not a commitment").waitFor(); await shot(m, "approved-360");
  const s = await q("SELECT id,status,amount,promised_date::text d FROM commitment_proposals WHERE invoice_id=$1", [b.id]); check("approval makes a proposal, not a promise", s?.status === "awaiting_retailer" && s.d === r.day && !(await q("SELECT 1 FROM promises WHERE invoice_id=$1", [b.id])));
  await p.goto(`${base}/dashboard/follow-up/${b.id}`, { waitUntil: "networkidle" }); await p.getByRole("button", { name: "Make the retailer's review link" }).click();
  const link = new URL(await p.getByLabel("Retailer review link").inputValue()), t = await open(360); await t.goto(base + link.pathname + link.search, { waitUntil: "networkidle" }); await t.getByRole("button", { name: /Open your bills/ }).click(); await t.waitForURL(/\/retailer$/); await t.waitForLoadState("networkidle"); await shot(t, "retailer-360");
  await t.getByRole("button", { name: /Yes, I confirm|হ্যাঁ, নিশ্চিত করছি/ }).click(); await t.getByText(/DMC?-|রেফারেন্স|Reference/i).first().waitFor();
  const locked = await q("SELECT status,confirmation_source FROM promises WHERE invoice_id=$1", [b.id]); check("the retailer's own link locks the promise", locked?.status === "LOCKED" && locked.confirmation_source === "retailer-link", JSON.stringify(locked));
});
await scene("opt-out", async () => {
  const b = await bill("সালাম স্টোর"); await answer("accept", ["হ্যাঁ, আমি মালিক।", "আমাকে আর ফোন করবেন না।"]); await callFrom(b, "সালাম স্টোর"); const r = await ended(b);
  check("opt-out is in force before anyone reviews it", r.outcome === "contact_declined" && (await q("SELECT calls_allowed c FROM shop_permissions WHERE shop_id=$1", [b.shop])).c === false, r.outcome);
  await panel.getByRole("button", { name: "Got it" }).waitFor(); await shot(p, "opt-out-1280");
});
await scene("dispute", async () => {
  const b = await bill("জামাল স্টোর"); await answer("accept", ["হ্যাঁ, আমি মালিক।", "বিলটা ভুল আছে, এত টাকা হবে না।"]); await callFrom(b, "Jamal Store"); const r = await ended(b);
  check("a dispute pauses the bill", r.outcome === "dispute" && (await q("SELECT status s FROM invoices WHERE id=$1", [b.id])).s === "DISPUTED", r.outcome); await panel.getByRole("link", { name: "Review the dispute" }).waitFor(); await shot(p, "dispute-1280");
  const d = await q("SELECT category, reason, reference FROM disputes WHERE invoice_id=$1", [b.id]); check("the case has the kind and their words", d?.category === "WRONG_AMOUNT" && d.reason.includes(r.outcome_words), JSON.stringify(d));
  await p.goto(base + "/dashboard/disputes"); check("the case is on Problems with bills", (await p.locator("main").innerText()).includes("জামাল স্টোর")); await shot(p, "dispute-case-1280"); await p.goto(base + "/dashboard/calls"); await shot(p, "dispute-history-1280");
});
// Staff wrote down cash. The owner has the AI ask the shop, from Payments.
const cashRow = (name) => p.locator("li").filter({ hasText: name }).filter({ hasText: "Confirm" }).first();
async function askAbout(name, lines) {
  const b = await bill(name); await db.query("INSERT INTO payments(invoice_id,amount,source,reference,matched) VALUES($1,8000,'CASH','CASH · recorded by Rakib (SR)',false)", [b.id]);
  await answer("accept", lines); await p.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" }); await cashRow(name).scrollIntoViewIfNeeded(); await shot(p, `cash-row-${b.id}`);
  await cashRow(name).getByRole("link", { name: /Ask the shop by AI call/ }).click(); await panel.getByRole("button", { name: "Ask the shop about this cash" }).click();
  if (!(await panel.getByLabel(/Your business name/).inputValue())) await panel.getByLabel(/Your business name/).fill("করিম ট্রেডার্স");
  await shot(p, `cash-form-${b.id}`); await panel.getByRole("button", { name: "Call now" }).click(); return { b, r: await ended(b) };
}
await scene("cash differs", async () => {
  const { b, r } = await askAbout("নাবিল স্টোর", ["হ্যাঁ, আমি মালিক।", "না, আমি দশ হাজার টাকা দিয়েছি।", "হ্যাঁ, ঠিক আছে।"]);
  check("another amount pauses the bill", r.outcome === "dispute" && r.brief.said === 10000 && (await q("SELECT status s FROM invoices WHERE id=$1", [b.id])).s === "DISPUTED", JSON.stringify([r.status, r.outcome, r.brief.said, (r.transcript ?? []).filter((l) => l.who === "retailer").map((l) => l.text)]));
  await panel.getByText("The shop says").waitFor(); await shot(p, "cash-differs-1280");
  await p.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" }); const text = await p.locator("li").filter({ hasText: "নাবিল স্টোর" }).filter({ hasText: "The shop says" }).first().innerText();
  check("the owner sees both amounts, and cannot confirm yet", /8,000/.test(text) && /10,000/.test(text) && /2,000 is missing/.test(text) && /Decide the dispute first/.test(text), text); await shot(p, "cash-both-1280");
  const m = await open(360); await m.context().addCookies(session.cookies); await m.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" }); check("it fits a phone", await fits(m)); await shot(m, "cash-both-360"); await m.goto(`${base}/dashboard/follow-up/${b.id}`, { waitUntil: "networkidle" }); check("the result fits a phone", await fits(m)); await shot(m, "cash-differs-360"); await m.close();
});
await scene("cash agrees", async () => {
  const { b, r } = await askAbout("শাপলা স্টোর", ["হ্যাঁ, আমি মালিক।", "হ্যাঁ, দিয়েছি।"]), pay = async () => (await q("SELECT matched m FROM payments WHERE invoice_id=$1", [b.id])).m;
  check("the same amount is noted, and the cash is still not confirmed", r.outcome === "payment_reported" && r.brief.said === 8000 && (await pay()) === false, JSON.stringify([r.outcome, r.brief.said, (r.transcript ?? []).filter((l) => l.who === "retailer").map((l) => l.text)]));
  await panel.getByText("Both say the same").waitFor(); await shot(p, "cash-agrees-1280"); await panel.getByRole("link", { name: "Go to this cash" }).click(); await p.waitForURL(/settlement/); await cashRow("শাপলা স্টোর").getByRole("button", { name: /count it as paid/ }).click();
  await p.getByRole("button", { name: /count it as paid/ }).waitFor({ state: "detached" }).catch(() => {}); for (let k = 0; k < 20 && !(await pay()); k++) await new Promise((x) => setTimeout(x, 250)); check("the owner confirms it", (await pay()) === true); await shot(p, "cash-confirmed-1280");
});
await scene("no answer", async () => {
  const b = await bill("কামাল স্টোর"); await answer("ignore"); await callFrom(b, "কামাল স্টোর"); const r = await ended(b); check("no answer is reported as that", r.status === "no_answer" && r.outcome === null, r.status);
  await panel.getByRole("button", { name: "Save" }).click(); await p.getByText("Follow-up planned for").first().waitFor(); check("trying again is planned", true); await shot(p, "no-answer-1280");
});
await scene("phone away", async () => {
  const b = await bill("মতিন স্টোর"); phone.stop(); await new Promise((k) => setTimeout(k, 3000)); await answer("accept", ["হ্যাঁ, আমি মালিক।", "শুক্রবার পাঁচ হাজার টাকা দেব।", "হ্যাঁ, ঠিক আছে।"]);
  await callFrom(b, "মতিন স্টোর"); await panel.getByText("The test phone is not connected").waitFor(); await shot(p, "phone-away-1280");
  await new Promise((k) => setTimeout(k, 5000)); check("nothing is dialled while the phone is away", (await q("SELECT dialled_at d FROM ai_calls WHERE invoice_id=$1", [b.id])).d === null);
  await phone.start(); const r = await ended(b); check("the call starts by itself when the phone is back", r.outcome === "proposal" && r.outcome_amount === 5000, JSON.stringify([r.status, r.outcome, r.status_note]));
});
await scene("hang up", async () => {
  const b = await bill("বেলাল স্টোর"); await answer("ignore"); await callFrom(b, "বেলাল স্টোর"); await panel.getByText("Ringing…").waitFor({ timeout: 30000 }); await panel.getByRole("button", { name: "Hang up" }).click();
  const r = await ended(b); check("staff can hang up", r.status === "cancelled" && r.review === null, r.status);
});
if (only === "recording") await scene("recording", async () => {
  const b = await bill("রহিম স্টোর", "01700000000"); // nobody's number in a film
  const rest = (s) => new Promise((k) => setTimeout(k, s * 1000)), film = await startFilm(engine.page); await p.setViewportSize({ width: 1280, height: 720 });
  try {
    await answer("accept", ["হ্যাঁ, আমি মালিক।", "শুক্রবার পাঁচ হাজার টাকা দেব।", "হ্যাঁ, ঠিক আছে।"]); await p.goto(`${base}/dashboard/follow-up/${b.id}`, { waitUntil: "networkidle" }); film.show(p); await rest(3);
    await panel.scrollIntoViewIfNeeded(); await panel.getByRole("button", { name: "Schedule AI call" }).click(); await panel.getByLabel(/Shop name/).scrollIntoViewIfNeeded(); await rest(3); await panel.getByRole("button", { name: "Call now" }).click();
    await panel.evaluate((e) => e.scrollIntoView({ block: "start" })); await panel.getByText("Connected. The AI is speaking").waitFor({ timeout: 40000 });
    const follow = setInterval(() => panel.evaluate((e) => e.scrollIntoView({ block: "end" })).catch(() => {}), 500); // the words stay in the picture
    const r = await ended(b).finally(() => clearInterval(follow)); check("the filmed call made a proposal", r.outcome === "proposal" && r.outcome_amount === 5000); await panel.getByRole("button", { name: "Approve proposal" }).waitFor(); await rest(4);
    await panel.getByRole("button", { name: "Approve proposal" }).click(); await p.getByRole("button", { name: "Make the retailer's review link" }).waitFor(); await rest(3); await p.getByRole("button", { name: "Make the retailer's review link" }).click();
    const link = new URL(await p.getByLabel("Retailer review link").inputValue()), t = await open(390); await t.setViewportSize({ width: 390, height: 720 }); await t.goto(base + link.pathname + link.search, { waitUntil: "networkidle" }); film.show(t); await rest(3);
    await t.getByRole("button", { name: /Open your bills/ }).click(); await t.waitForURL(/\/retailer$/); await t.waitForLoadState("networkidle"); await rest(3); const yes = t.getByRole("button", { name: /Yes, I confirm|হ্যাঁ, নিশ্চিত করছি/ }); await yes.scrollIntoViewIfNeeded(); await rest(4); await yes.click(); await t.getByText(/DMC?-|রেফারেন্স|Reference/i).first().waitFor(); await rest(4);
  } finally { console.log("Saved", await film.stop()); }
});
check("no browser errors", p.bad.length === 0, p.bad.slice(0, 3).join(" | "));
console.log(`${pass} passed, ${fail} failed`); await station.stop(); phone.stop(); await web.close(); await lab.stop(); await db.end(); process.exit(fail ? 1 : 0);
