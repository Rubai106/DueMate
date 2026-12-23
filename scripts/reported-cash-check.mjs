// "Reported is not received", end to end in a real browser: the SR reports
// ৳3,000 in Bangla digits, the shop sees it and says it gave ৳5,000, the owner
// sees both, corrects the entry and confirms it once.
//
//   DATABASE_URL=postgres://…/x_demo BASE=http://127.0.0.1:3450 node scripts/reported-cash-check.mjs
//
// With --setup it only makes the sample business and prints the two sign-ins,
// so a person can rehearse the same story by hand.
//
// Synthetic data on a disposable database whose name ends in _demo. Nothing
// leaves the machine. Pictures go to docs/evidence/reported-cash/.
import { chromium } from "playwright-core";
import pg from "pg";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

const base = process.env.BASE ?? "http://127.0.0.1:3450", url = process.env.DATABASE_URL ?? "";
if (!/_demo$/.test(new URL(url).pathname)) throw new Error("refusing: use a disposable database whose name ends in _demo");
const out = path.join(process.cwd(), "docs", "evidence", "reported-cash");
mkdirSync(out, { recursive: true });
const db = new pg.Client({ connectionString: url }); await db.connect();
const q1 = async (s, a = []) => (await db.query(s, a)).rows[0];
let failed = 0;
const record = (what, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : " " + JSON.stringify(detail)}`); };

const tag = randomUUID().slice(0, 5), due = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
const D = (await q1("INSERT INTO distributors(name,status,approved_at) VALUES('করিম ট্রেডার্স (নমুনা)','approved',now()) RETURNING id")).id;
const user = async (role) => {
  const name = `rc-${role}-${tag}`, s = randomBytes(16);
  const id = (await q1("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now()) RETURNING id", [name, `${s.toString("hex")}:${scryptSync("pw-" + name, s, 64).toString("hex")}`, role, D])).id;
  return { id, name };
};
const owner = await user("admin"), sr = await user("sr");
const route = (await q1("INSERT INTO routes(distributor_id,name,sr_user_id) VALUES($1,'Bazar route',$2) RETURNING id", [D, sr.id])).id;
const shop = (await q1("INSERT INTO shops(distributor_id,name,phone,weekly_cap,route_id) VALUES($1,'রহিম স্টোর (নমুনা)',$2,50000,$3) RETURNING id", [D, "0170" + String(Date.now()).slice(-7), route])).id;
const inv = (await q1("INSERT INTO invoices(distributor_id,shop_id,number,amount,due_date) VALUES($1,$2,'INV-104',12000,$3) RETURNING id", [D, shop, due])).id;
const owed = async () => Number((await q1("SELECT accounting_remainder AS r FROM invoice_financial_state WHERE id=$1", [inv])).r);

if (process.argv.includes("--setup")) {
  console.log(`Ready: one shop, one bill INV-104 of ৳12,000.\nOwner: ${base}/login   ${owner.name}   pw-${owner.name}\nSR:    ${base}/login   ${sr.name}   pw-${sr.name}\nShop:  sign in as the SR, open the shop, press "Bills link for the retailer".`);
  await db.end(); process.exit(0);
}

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome"), headless: true });
const errors = [];
async function open(width, height = 800) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on("pageerror", (e) => errors.push(String(e)));
  return p;
}
async function signIn(p, u) {
  await p.goto(base + "/login", { waitUntil: "networkidle" });
  await p.fill("input[autocomplete=username]", u.name); await p.fill("input[autocomplete=current-password]", "pw-" + u.name);
  await p.locator("input[autocomplete=current-password]").press("Enter");
  await p.waitForURL((x) => !x.pathname.startsWith("/login"));
}
const api = (p, u, body) => p.evaluate(async ([u, body]) => {
  const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
  const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [u, body]);
const answered = (p, end, click) => Promise.all([p.waitForResponse((r) => r.url().includes(end) && r.request().method() === "POST"), click()]).then(([r]) => r.status());
const main = (p) => p.locator("main").innerText();
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = (p, name) => p.screenshot({ path: path.join(out, name + ".png"), fullPage: true });

try {
  const [o, s] = await Promise.all([open(1280, 900), open(360)]);
  await Promise.all([signIn(o, owner), signIn(s, sr)]);
  const link = await api(o, "/api/retailer/links", { shopId: shop });
  record("the owner makes the shop's bill link", link.status === 200, link);

  // 1. The SR.
  await s.goto(base + "/sr", { waitUntil: "networkidle" });
  await s.getByRole("button", { name: /রহিম স্টোর/ }).first().click();
  await s.getByRole("button", { name: "Record visit" }).click();
  record("a visit starts with no answer chosen", (await s.getByLabel("What happened").inputValue()) === "");
  await s.getByLabel("What happened").selectOption("disputed");
  record("the SR is told a visit note does not pause the bill", /does not pause the bill/.test(await main(s)) && /টাকা চাওয়া বন্ধ হয় না/.test(await main(s)));
  await shot(s, "1a-sr-note");
  await s.getByRole("button", { name: "Cash received" }).click();
  await s.locator("form select").first().selectOption(String(inv));
  await s.getByLabel("Amount received (৳)").pressSequentially("৩০০০");
  record("Bangla digits stay in the amount box", (await s.getByLabel("Amount received (৳)").inputValue()) === "৩০০০");
  await shot(s, "1b-sr-cash");
  record("the SR reports ৳3,000", (await answered(s, "/api/sr/cash", () => s.getByRole("button", { name: "Report cash" }).click())) === 201);
  record("the SR screen fits a 360px phone", await fits(s));

  // 2. The shop.
  const r = await open(360), u = new URL(link.body.link);
  await r.goto(base + u.pathname + u.search, { waitUntil: "networkidle" });
  await r.getByRole("button", { name: /Open your bills/ }).click();
  await r.waitForURL(/\/retailer$/); await r.waitForLoadState("networkidle");
  const seen = await main(r);
  record("the shop sees the reported cash, in Bangla, and the same balance", /৳3,000 নগদ দেওয়া হয়েছে বলে লেখা আছে/.test(seen) && /৳12,000/.test(seen) && (await owed()) === 12000, seen.slice(0, 600));
  record("the shop's page fits a 360px phone", await fits(r));
  await shot(r, "2a-shop-sees-reported-cash");
  await r.getByRole("button", { name: /হিসাব ঠিক আছে/ }).first().click();
  record("confirming a balance asks for nothing to be typed", (await r.locator("[role=group] input").count()) === 0);
  await shot(r, "2b-shop-confirm");
  await r.getByRole("button", { name: /কবে দিতে পারব/ }).first().click();
  await r.getByRole("button", { name: "এখন দিতে পারব না" }).click();
  record("“I cannot pay now” asks once more before it pauses the bill", (await r.getByRole("button", { name: "হ্যাঁ, জানান" }).count()) === 1 && (await q1("SELECT status FROM invoices WHERE id=$1", [inv])).status === "OPEN");
  await r.getByRole("button", { name: "ফিরে যান" }).click();
  await r.getByRole("button", { name: "একজনের সাহায্য চাই" }).click();
  record("asking for help asks once more too", (await r.getByRole("button", { name: "হ্যাঁ, জানান" }).count()) === 1 && (await q1("SELECT status FROM invoices WHERE id=$1", [inv])).status === "OPEN");
  await r.getByRole("button", { name: "ফিরে যান" }).click();
  await r.getByRole("button", { name: /বিলে সমস্যা আছে/ }).first().click();
  await r.locator("[role=group] select").selectOption("MISSING_PAYMENT");
  await r.getByRole("radio").nth(1).check();
  await r.locator("[role=group] input[inputmode=numeric]").fill("৫০০০");
  await r.locator("[role=group] input:not([type=radio]):not([inputmode=numeric])").fill("এসআরকে ৫০০০ টাকা দিয়েছি, ৩০০০ লেখা হয়েছে");
  await r.getByRole("button", { name: "পাঠানোর আগে দেখে নিন" }).click();
  record("the shop says it gave ৳5,000", (await answered(r, "/api/retailer/dispute", () => r.getByRole("button", { name: "নিশ্চিত করে আপত্তি পাঠান" }).click())) === 201);
  await r.reload({ waitUntil: "networkidle" });
  record("the shop reads its own complaint in Bangla", /টাকা দিয়েছি, এখানে দেখাচ্ছে না/.test(await main(r)) && !/Payment already made/.test(await main(r)));
  await shot(r, "2c-shop-complaint");

  // 3. The owner.
  await o.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" });
  const pay = await o.locator("#verify").innerText();
  record("the owner sees both accounts side by side and no way to confirm yet", /Retailer says\s*৳5,000 disputed/.test(pay) && /৫০০০/.test(pay) && /৳3,000 by SR rc-sr/.test(pay) && !/CASH ·/.test(pay) && !/count it as paid/.test(pay), pay);
  const box = o.locator("label", { hasText: "Amount in taka" }).locator("input");
  await box.pressSequentially("৫০০০");
  record("the owner can type Bangla digits too", (await box.inputValue()) === "৫০০০");
  await box.fill("");
  await shot(o, "3a-owner-both-accounts");
  await o.goto(base + "/dashboard/disputes", { waitUntil: "networkidle" });
  if (await o.getByRole("button", { name: /^Review/ }).count()) await o.getByRole("button", { name: /^Review/ }).first().click();
  await o.getByRole("radio", { name: /Retailer is right/ }).check();
  const dis = await main(o);
  record("the owner is told to leave the correction empty for missing cash", /Was the money really received/.test(dis) && /reject it first/.test(dis) && /৳3,000 cash was reported/.test(dis), dis.slice(0, 900));
  await shot(o, "3b-owner-decision");
  await o.getByLabel(/Reason — the retailer will see this/).fill("এসআর মানছেন ৫০০০ টাকা। লেখা ঠিক করা হচ্ছে।");
  record("the decision is saved with no credit note", (await answered(o, "/api/disputes/", () => o.getByRole("button", { name: "Record decision" }).click())) === 200
    && Number((await q1("SELECT count(*) AS n FROM invoice_adjustments WHERE invoice_id=$1", [inv])).n) === 0);
  await o.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" });
  await o.locator("#verify").getByRole("button", { name: "Reject…" }).click();
  await o.locator("[id^=reject-]").locator("input,textarea").first().fill("Wrong amount: it was 5,000");
  record("the wrong ৳3,000 is rejected with a reason", (await answered(o, "/api/payments/cash/reject", () => o.locator("[id^=reject-]").getByRole("button").first().click())) === 200);
  const rec = await api(o, "/api/payments/cash", { invoiceId: inv, amount: 5000, idempotencyKey: randomUUID() });
  record("the right ৳5,000 is recorded, and still not counted", rec.status === 200 && (await owed()) === 12000, rec);
  await o.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" });
  record("the owner confirms it", (await answered(o, "/api/payments/cash/confirm", () => o.locator("#verify").getByRole("button", { name: /count it as paid/ }).click())) === 200);
  const again = await api(o, "/api/payments/cash/confirm", { paymentId: rec.body.paymentId });
  record("the balance falls once, even when confirmed twice", (await owed()) === 7000, { again, owed: await owed() });
  await r.reload({ waitUntil: "networkidle" });
  const end = await main(r);
  record("the shop sees ৳7,000 owed and a receipt", /৳7,000/.test(end) && /এই বিলে জমা/.test(end) && !/Retailer is right/.test(end) && !/নগদ দেওয়া হয়েছে বলে লেখা আছে/.test(end), end.slice(0, 600));
  await shot(r, "4-shop-after");
  record("no page raised a script error", errors.length === 0, errors);
} catch (e) {
  record("finished", false, String(e).slice(0, 700));
  for (const c of browser.contexts()) for (const p of c.pages()) console.log(p.url(), (await main(p).catch(() => "")).slice(0, 500));
} finally { await browser.close(); await db.end(); }
process.exit(failed ? 1 : 0);
