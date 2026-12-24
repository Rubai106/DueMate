// A new customer's first day, end to end in a real browser, on a clean
// install: the operator signs in, a distributor signs up, imports their dues,
// is approved, invites an SR; the SR reports cash; the shop checks its bill;
// the owner confirms it and prints a statement; two forgotten passwords.
//
//   DATABASE_URL=postgres://…@127.0.0.1/x_newbiz BASE=http://127.0.0.1:3501 ADMIN_PASSWORD=… node scripts/new-business-check.mjs
//
// Local disposable databases only (the name must end in _newbiz). Invented
// people; nothing leaves the machine. OUT=<folder> keeps pictures.
import { chromium } from "playwright-core";
import pg from "pg";
import { mkdirSync } from "node:fs";
import path from "node:path";

const base = process.env.BASE ?? "http://127.0.0.1:3501", url = new URL(process.env.DATABASE_URL ?? "postgres://x/x");
if (!/_newbiz$/.test(url.pathname) || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("refusing: use a local database whose name ends in _newbiz");
const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
const db = new pg.Client({ connectionString: url.href }); await db.connect();
const one = async (s, a = []) => (await db.query(s, a)).rows[0];
let failed = 0;
const record = (what, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : " " + JSON.stringify(detail).slice(0, 900)}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome"), headless: true });
const errors = [];
async function open(width, height = 800) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", permissions: ["clipboard-write"] });
  await ctx.route("**/*", (r) => (/^(blob|data):/.test(r.request().url()) || new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on("pageerror", (e) => errors.push(`${p.url()} ${e}`));
  return p;
}
const go = (p, u) => p.goto(base + u, { waitUntil: "networkidle" });
const main = (p) => p.locator("main").innerText();
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = async (p, name) => { if (out) await p.screenshot({ path: path.join(out, name + ".png"), fullPage: true }); };
const posted = (p, end, click) => Promise.all([p.waitForResponse((r) => r.url().includes(end) && r.request().method() !== "GET"), click()]).then(([r]) => r.status());
async function signIn(p, name, pw) {
  await go(p, "/login");
  await p.fill("input[autocomplete=username]", name); await p.fill("input[autocomplete=current-password]", pw);
  return posted(p, "/api/auth/login", () => p.locator("input[autocomplete=current-password]").press("Enter"));
}
const home = (p) => p.waitForURL((u) => !u.pathname.startsWith("/login"));
const n = String(Date.now()).slice(-7), OWNER = "0171" + n, SR = "0181" + n, SHOP = "0191" + n;
const WORDS = /\bdemo\b|synthetic|sandbox|GROQ_API|_KEY\b|console\.groq/i;

try {
  // 1. The home page, in both languages.
  const v = await open(1280, 900);
  await go(v, "/"); await shot(v, "01-home-en");
  record("home page: no test wording", !WORDS.test(await v.locator("body").innerText()), (await v.locator("body").innerText()).match(WORDS));
  await v.getByRole("banner").getByRole("link", { name: "বাংলা" }).click(); await v.waitForURL(/lang=bn/);
  record("home page opens in Bangla", /কার কাছে কত বাকি/.test(await main(v)));
  const m = await open(360);
  for (const u of ["/", "/?lang=bn", "/help", "/help?lang=bn", "/register", "/login"]) { await go(m, u); record(`${u} fits a 360px phone`, await fits(m)); await shot(m, `02-phone${u.replace(/\W+/g, "-")}`); }

  // 2. The operator's first sign-in on a clean install.
  const op = await open(1280, 900);
  const first = await signIn(op, "admin", process.env.ADMIN_PASSWORD ?? "");
  record("the operator signs in", first === 200, first);
  await op.fill("input[autocomplete=current-password]", process.env.ADMIN_PASSWORD); await op.fill("input[autocomplete=new-password]", "operator-pass-2");
  await op.getByRole("button", { name: "Change password" }).click(); await home(op);
  await go(op, "/dashboard");
  record("a clean install has no sample business", !/sample/i.test(await op.locator("body").innerText()) && Number((await one("SELECT count(*) AS n FROM distributors WHERE is_demo")).n) === 0);

  // 3. A distributor signs up.
  const o = await open(1280, 900);
  await go(o, "/register");
  await o.getByLabel("Business name").fill("Karim Traders"); await o.getByLabel("Your name").fill("Abdul Karim");
  await o.getByLabel("Mobile number").fill(OWNER); await o.locator("input[autocomplete=new-password]").fill("karim-pass-1"); await o.getByRole("checkbox").check();
  record("a distributor creates a workspace", (await posted(o, "/api/auth/register", () => o.getByRole("button", { name: "Create your workspace" }).click())) < 300);
  await o.waitForURL(/\/dashboard/); await o.waitForLoadState("networkidle"); await shot(o, "03-first-screen");
  const D = (await one("SELECT distributor_id AS d FROM users WHERE username=$1", [OWNER])).d;

  // 4. Their dues, from a sheet.
  await go(o, "/dashboard/add-records");
  await o.locator("input[type=file]").setInputFiles({ name: "dues.csv", mimeType: "text/csv", buffer: Buffer.from(`shop name,phone,invoice number,amount,due date\nRahim Store,${SHOP},INV-101,12000,2026-12-01\nBismillah Store,0172${n},INV-102,8000,2026-12-28\n`) });
  await o.getByRole("button", { name: /Confirm — save/ }).waitFor(); await shot(o, "04-import");
  await posted(o, "/api/import", () => o.getByRole("button", { name: /Confirm — save/ }).click());
  await o.waitForLoadState("networkidle");
  const inv = await one("SELECT i.id, i.shop_id FROM invoices i WHERE i.distributor_id=$1 AND number='INV-101'", [D]);
  record("imported shops keep their mobile numbers", (await one("SELECT phone FROM shops WHERE id=$1", [inv.shop_id])).phone === SHOP);
  record("two shops and two bills are imported", Number((await one("SELECT count(*) AS n FROM invoices WHERE distributor_id=$1", [D])).n) === 2 && !!inv, (await main(o)).slice(0, 700));

  // 5. Every page the owner can open: works, plain words, no overflow.
  for (const u of ["", "/retailers", `/shops/${inv.shop_id}`, "/add-records", "/queue", `/follow-up/${inv.id}`, "/routes", "/practice", "/promises", "/disputes", "/settlement", "/adjustments", "/ageing", "/close-out", "/evidence", "/settings", "/team", "/business", "/impact", "/partner"]) {
    const r = await go(o, "/dashboard" + u), t = await main(o);
    record(`owner page ${u || "/"} opens in plain words`, r.status() === 200 && !WORDS.test(t) && await fits(o), [r.status(), t.match(WORDS)?.[0]]);
  }
  await go(o, "/dashboard/settings"); await shot(o, "05-settings");

  // 6. Approval.
  await go(op, "/admin");
  const row = op.locator("#workspaces li", { hasText: "Karim Traders" }).filter({ hasText: OWNER });
  await row.getByRole("button", { name: "Approve" }).click(); await row.getByLabel(/Note/).fill("Called back and spoke to the owner");
  record("the operator approves the business", (await posted(op, "/api/platform/workspaces/", () => row.getByRole("button", { name: "Record and approve" }).click())) === 200);

  // 7. An SR joins from an invite and gets a route.
  await go(o, "/dashboard/team");
  await o.getByRole("button", { name: "Invite someone" }).click();
  const inviteForm = o.locator("form", { has: o.getByRole("button", { name: "Create invite link" }) });
  await inviteForm.locator("input").first().fill(SR); await inviteForm.getByRole("radio", { name: /SR/ }).check();
  await posted(o, "/api/invites", () => o.getByRole("button", { name: "Create invite link" }).click());
  const invite = await o.locator("#invite-link").inputValue(); await shot(o, "06-team");
  const s = await open(360);
  await go(s, new URL(invite).pathname + new URL(invite).search);
  await s.getByLabel("Your name").fill("Jamal"); await s.locator("input[autocomplete=new-password]").fill("jamal-pass-1");
  record("the SR joins from the link", (await posted(s, "/api/invites/accept", () => s.getByRole("button", { name: "Join the workspace" }).click())) === 201);
  const srId = (await one("SELECT id FROM users WHERE username=$1", [SR])).id;
  // Route set-up has its own journey (journeys-0260); here it is only the way in.
  const route = (await one("INSERT INTO routes(distributor_id,name,sr_user_id) VALUES($1,'Bazar route',$2) RETURNING id", [D, srId])).id;
  await db.query("UPDATE shops SET route_id=$1 WHERE id=$2", [route, inv.shop_id]);

  // 8. The SR reports cash; the shop sees it; the owner confirms it.
  await go(s, "/sr");
  await s.getByRole("button", { name: /Rahim Store/ }).first().click(); await s.getByRole("button", { name: "Cash received" }).click();
  await s.locator("form select").first().selectOption(String(inv.id)); await s.getByLabel("Amount received (৳)").fill("5000");
  record("the SR reports ৳5,000", (await posted(s, "/api/sr/cash", () => s.getByRole("button", { name: "Report cash" }).click())) === 201 && await fits(s)); await shot(s, "07-sr");
  await go(o, `/dashboard/shops/${inv.shop_id}`);
  const link = await o.evaluate(async (shopId) => {
    const t = document.cookie.split("; ").find((c) => c.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
    const r = await fetch("/api/retailer/links", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: JSON.stringify({ shopId }) });
    return (await r.json()).link;
  }, inv.shop_id);
  const r = await open(360), u = new URL(link);
  await go(r, u.pathname + u.search); await r.getByRole("button", { name: /Open your bills/ }).click(); await r.waitForURL(/\/retailer$/); await r.waitForLoadState("networkidle");
  record("the shop sees the reported cash and an unchanged balance", /৳5,000/.test(await main(r)) && /৳12,000/.test(await main(r)) && !WORDS.test(await main(r)) && await fits(r), (await main(r)).slice(0, 700)); await shot(r, "08-shop");
  record("the shop is not offered a bKash button that cannot work", !/bKash/.test(await main(r)), (await main(r)).slice(0, 700));
  await go(o, `/statement/${inv.shop_id}`);
  record("the statement says the reported ৳5,000 is not taken off", /Total still owed\s*৳12,000/.test(await main(o)) && /not confirmed yet[^\n]*৳5,000/.test(await main(o)), await main(o));
  await go(o, "/dashboard/settlement");
  record("the owner confirms the cash", (await posted(o, "/api/payments/cash/confirm", () => o.locator("#verify").getByRole("button", { name: /count it as paid/ }).click())) === 200);

  // 9. The statement.
  await go(o, `/statement/${inv.shop_id}`); const st = await main(o); await shot(o, "09-statement-en");
  record("the statement: ৳7,000 owed, ৳5,000 paid", /Total still owed\s*৳7,000/.test(st) && /INV-101/.test(st) && /৳5,000/.test(st) && !/not confirmed yet/.test(st) && !WORDS.test(st), st);
  await o.emulateMedia({ media: "print" }); record("printing hides the buttons", !(await o.getByRole("button", { name: /Print/ }).isVisible())); await shot(o, "10-statement-print"); await o.emulateMedia({ media: "screen" });
  await go(o, `/statement/${inv.shop_id}?lang=bn`); record("the statement in Bangla", /হিসাব বিবরণী/.test(await main(o)) && /৳7,000/.test(await main(o))); await shot(o, "11-statement-bn");
  const blind = await go(op, `/statement/${inv.shop_id}`); record("another business cannot open it", blind.status() === 404 || !/Rahim/.test(await op.locator("body").innerText()), blind.status());
  const nobody = await open(360); await go(nobody, `/statement/${inv.shop_id}`); record("nor can someone who is not signed in", /\/login/.test(nobody.url()), nobody.url());

  // 10. Forgotten passwords: the SR's, then the owner's.
  await go(o, "/dashboard/team");
  const srRow = o.locator("#members li", { hasText: SR });
  record("the owner makes a new-password link", (await posted(o, "/reset-link", () => srRow.getByRole("button", { name: /Reset the password/ }).click())) === 201);
  const reset = await srRow.getByLabel(/New-password link/).inputValue(); await shot(o, "12-reset-link");
  const f = await open(360); const ru = new URL(reset);
  await go(f, ru.pathname + ru.search); await shot(f, "13-reset");
  await f.locator("input[autocomplete=new-password]").fill("jamal-pass-2");
  record("the SR chooses a new password", (await posted(f, "/api/auth/reset", () => f.getByRole("button", { name: "Save new password" }).click())) === 200);
  await go(s, "/sr"); record("the SR's old session has ended", /\/login/.test(s.url()), s.url());
  record("the old password is refused and the new one works", (await signIn(f, SR, "jamal-pass-1")) === 401 && (await signIn(f, SR, "jamal-pass-2")) === 200);
  const f2 = await open(360); await go(f2, ru.pathname + ru.search); record("the link does not work twice", /no longer works/.test(await main(f2)));
  await go(op, "/admin");
  await row.getByRole("button", { name: "Reset owner password" }).click(); await row.getByLabel(/How you checked/).fill("Called back on the registered number");
  record("support makes a link for the owner", (await posted(op, "/owner-reset", () => row.getByRole("button", { name: "Make the link" }).click())) === 201); await shot(op, "14-owner-reset");
  const ou = new URL(await row.getByLabel(/New-password link/).inputValue());
  await go(f2, ou.pathname + ou.search); await f2.locator("input[autocomplete=new-password]").fill("karim-pass-2");
  await posted(f2, "/api/auth/reset", () => f2.getByRole("button", { name: "Save new password" }).click());
  record("the owner is back in", (await signIn(f2, OWNER, "karim-pass-2")) === 200);
  record("no page raised a script error", errors.length === 0, errors);
} catch (e) {
  record("finished", false, String(e).slice(0, 700));
  for (const c of browser.contexts()) for (const p of c.pages()) console.log(p.url(), (await main(p).catch(() => "")).slice(0, 400));
} finally { await browser.close(); await db.end(); }
process.exit(failed ? 1 : 0);
