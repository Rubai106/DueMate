// v0.28.0 — visual audit capture: every route, per role, at six widths.
//
//   DATABASE_URL=postgres://…/duemate_ui_demo BASE=http://127.0.0.1:3480 \
//   CHROME=<chrome> OUT=evidence/final-product-audit/after \
//   node scripts/capture-audit-0280.mjs [--only name,name] [--widths 1440,390]
//
// Disposable *_demo database on this machine only (it signs in with the
// published synthetic persona logins and creates retailer links). Each state
// is loaded once and resized, so a full run takes about a minute. Besides the
// pictures it records, per state and width: HTTP status, horizontal overflow,
// how much of the usable width the content fills, the visible word count,
// page errors and failed requests → report.json.
import { chromium } from "playwright-core";
import pg from "pg";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const base = (process.env.BASE ?? "http://127.0.0.1:3480").replace(/\/$/, "");
const dbUrl = new URL(process.env.DATABASE_URL ?? "postgres://x/x");
if (!/_demo$/.test(dbUrl.pathname) || !["127.0.0.1", "localhost"].includes(dbUrl.hostname)) throw new Error("refusing: needs a local disposable *_demo database");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const only = arg("--only")?.split(",");
const widths = (arg("--widths") ?? "1920,1440,1280,820,390,360").split(",").map(Number);
const out = path.resolve(process.env.OUT ?? "evidence/final-product-audit/after");
mkdirSync(out, { recursive: true });
const db = new pg.Client({ connectionString: dbUrl.href });
await db.connect();
const one = async (sql, a = []) => (await db.query(sql, a)).rows[0] ?? {};
const D = (await one("SELECT distributor_id AS d FROM users WHERE username='persona-a-owner'")).d;
const inv = await one("SELECT i.id, i.shop_id FROM invoices i JOIN shops s ON s.id=i.shop_id WHERE i.distributor_id=$1 AND i.status='OPEN' AND i.due_date<current_date AND s.phone<>'' ORDER BY i.amount DESC LIMIT 1", [D]);
const sample = await one("SELECT i.id, i.shop_id FROM invoices i WHERE i.number='SAMPLE-INV-001'");
// A shop per link state that still has contact attempts left this week.
const linkShops = (await db.query(`SELECT s.id FROM shops s JOIN invoices i ON i.shop_id=s.id AND i.status IN ('OPEN','DISPUTED') WHERE s.distributor_id=$1 AND s.phone<>'' AND s.id<>$2
  AND NOT EXISTS (SELECT FROM contact_events c WHERE c.shop_id=s.id AND c.created_at>now()-interval '8 days') GROUP BY s.id ORDER BY count(*) DESC, s.id LIMIT 40`, [D, inv.shop_id])).rows.map((x) => x.id);
const dash = (name, p) => ({ name, role: "owner", path: p });
const STATES = [
  { name: "landing", path: "/" }, { name: "login", path: "/login" }, { name: "register", path: "/register" },
  { name: "invite", path: "/invite?token=not-a-real-token" }, { name: "privacy", path: "/privacy" }, { name: "terms", path: "/terms" },
  { name: "docs", path: "/docs" }, { name: "receipt-check", path: "/receipts/verify" }, { name: "not-found", path: "/no-such-page" }, { name: "retailer-signed-out", path: "/retailer" },
  dash("today", "/dashboard"), dash("retailers", "/dashboard/retailers"), dash("shop", `/dashboard/shops/${inv.shop_id}`),
  dash("add-records", "/dashboard/add-records"), dash("queue", "/dashboard/queue"), dash("follow-up", `/dashboard/follow-up/${inv.id}`),
  dash("commitments", "/dashboard/promises"), dash("disputes", "/dashboard/disputes"), dash("payments", "/dashboard/settlement"),
  dash("credit-notes", "/dashboard/adjustments"), dash("ageing", "/dashboard/ageing"), dash("close-out", "/dashboard/close-out"),
  dash("close-out-error", "/dashboard/close-out?from=2026-12-10&to=2026-12-01"), dash("evidence", "/dashboard/evidence"),
  dash("routes", "/dashboard/routes"), dash("practice", "/dashboard/practice"), dash("settings", "/dashboard/settings"),
  dash("team", "/dashboard/team"), dash("plan", "/dashboard/business"), dash("impact", "/dashboard/impact"), dash("partner", "/dashboard/partner"),
  { name: "accountant-today", role: "accountant", path: "/dashboard" }, { name: "staff-today", role: "staff", path: "/dashboard" },
  { name: "staff-settings-refused", role: "staff", path: "/dashboard/settings" },
  { name: "sr", role: "sr", path: "/sr" },
  { name: "platform-admin", role: "platform", path: "/admin" },
  { name: "sample-shop", role: "sample", path: `/dashboard/shops/${sample.shop_id}` },
  { name: "sample-evidence", role: "sample", path: "/dashboard/evidence?invoice=SAMPLE-INV-001" },
  { name: "sample-payments", role: "sample", path: "/dashboard/settlement" },
  { name: "invite-open", make: "invite" }, { name: "password-change", make: "password" },
  { name: "retailer-link-landing", link: "landing" }, { name: "retailer-link-bad", path: "/retailer/link?t=bad" },
  { name: "retailer-bn", link: "bn" }, { name: "retailer-en", link: "en" },
].filter((s) => !only || only.includes(s.name));
const LOGIN = {
  owner: ["persona-a-owner", "persona-a-owner-pass"], accountant: ["persona-a-accountant", "persona-a-accountant-pass"],
  staff: ["persona-a-staff", "persona-a-staff-pass"], sr: ["persona-a-sr1", "persona-a-sr1-pass"],
  platform: ["admin", process.env.ADMIN_PW ?? "local-ui-admin-pass"], sample: ["sample-scenario-owner", process.env.ADMIN_PW ?? "local-ui-admin-pass"],
};
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true });
const guard = (ctx) => ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
const sessions = {};
await Promise.all([...new Set(STATES.map((s) => (s.link || s.make ? "owner" : s.role)).filter(Boolean))].map(async (role) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  await guard(ctx);
  const p = await ctx.newPage();
  await p.goto(base + "/login", { waitUntil: "networkidle" });
  await p.fill("input[autocomplete=username]", LOGIN[role][0]);
  await p.fill("input[autocomplete=current-password]", LOGIN[role][1]);
  const [r] = await Promise.all([p.waitForResponse((x) => x.url().includes("/api/auth/login")), p.locator("input[autocomplete=current-password]").press("Enter")]);
  if (r.ok()) await p.waitForURL((u) => !u.pathname.startsWith("/login")); // v0.28.0: sign-in opens the dashboard by itself
  if (r.status() !== 200) throw new Error(`sign-in failed for ${role}: ${r.status()}`);
  await p.waitForLoadState("networkidle");
  const post = (url, body) => p.evaluate(async ([url, body]) => {
    const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
    const q = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: JSON.stringify(body) });
    return { status: q.status, body: await q.json().catch(() => null) };
  }, [url, body]);
  const stamp = String(Date.now()).slice(-8);
  if (role === "owner") for (const s of STATES.filter((x) => x.make)) {
    if (s.make === "invite") s.path = (await post("/api/invites", { mobile: "019" + stamp, role: "staff" })).body?.invitePath;
    else { s.user = "capture." + stamp; if ((await post("/api/users", { username: s.user, password: "temp-pass-123", role: "staff" })).status >= 300) s.skip = true; s.path = "/login"; }
    if (!s.path) s.skip = true;
  }
  if (role === "owner") for (const s of STATES.filter((x) => x.link)) {
    let res = {};
    for (let n = 0; n < 6 && !res.body?.link && linkShops.length; n++) res = await post("/api/retailer/links", { shopId: linkShops.shift() });
    if (!res.body?.link && !res.body?.url) { console.log("retailer link refused:", JSON.stringify(res).slice(0, 200)); s.skip = true; continue; }
    const u = new URL(res.body.link ?? res.body.url); s.path = u.pathname + u.search;
  }
  sessions[role] = await ctx.storageState();
  await ctx.close();
}));
const report = [];
const measure = (p) => p.evaluate(() => {
  const main = document.querySelector("main") ?? document.body;
  const m = main.getBoundingClientRect();
  let l = Infinity, r = 0;
  for (const e of main.querySelectorAll("section,table,form,article,ul,p,h1,h2,dl,a,button")) {
    const b = e.getBoundingClientRect();
    if (b.width > 1 && b.height > 1) { l = Math.min(l, b.left); r = Math.max(r, b.right); }
  }
  return {
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    fill: m.width ? Math.round(((Math.min(r, m.right) - Math.max(l, m.left)) / m.width) * 100) : 0,
    height: document.documentElement.scrollHeight, words: main.innerText.trim().split(/\s+/).length,
    h1: document.querySelectorAll("h1").length,
  };
});
const queue = STATES.filter((s) => !s.skip);
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let s = queue.shift(); s; s = queue.shift()) {
    const ctx = await browser.newContext({ viewport: { width: widths[0], height: 900 }, reducedMotion: "reduce", storageState: s.role ? sessions[s.role] : undefined });
    await guard(ctx);
    const p = await ctx.newPage(), errors = [], failed = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (r) => { if (r.status() >= 500) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    try {
      const res = await p.goto(base + s.path, { waitUntil: "networkidle" });
      if (s.link && s.link !== "landing") {
        await p.getByRole("button", { name: /Open your bills/ }).click();
        await p.waitForURL(/\/retailer$/); await p.waitForLoadState("networkidle");
        if (s.link === "en") { await p.getByRole("button", { name: /English/ }).first().click(); await p.waitForTimeout(700); }
      }
      if (s.user) {
        await p.fill("input[autocomplete=username]", s.user); await p.fill("input[autocomplete=current-password]", "temp-pass-123");
        await p.getByRole("button", { name: "Sign in", exact: true }).click(); await p.getByLabel("New password").waitFor();
      }
      for (const w of widths) {
        await p.setViewportSize({ width: w, height: w < 600 ? 800 : 900 });
        await p.waitForTimeout(80);
        await p.screenshot({ path: path.join(out, `${s.name}-${w}.jpg`), fullPage: true, type: "jpeg", quality: 70 });
        report.push({ state: s.name, width: w, status: res.status(), ...(await measure(p)), errors: [...errors], failed: [...failed] });
      }
    } catch (e) { report.push({ state: s.name, crashed: String(e).slice(0, 200) }); }
    await ctx.close();
  }
}));
await browser.close(); await db.end();
report.sort((a, b) => a.state.localeCompare(b.state) || b.width - a.width);
writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 1));
const bad = report.filter((r) => r.crashed || r.overflow || r.errors?.length || r.failed?.length);
console.log(`${report.length} captures, ${bad.length} with problems`);
for (const b of bad) console.log(JSON.stringify(b));
console.log("state fill%@1440 words height@1440");
for (const r of report.filter((x) => x.width === (widths.includes(1440) ? 1440 : widths[0]))) console.log(r.state.padEnd(24), r.status, r.fill, r.words, r.height, "h1:" + r.h1);
process.exitCode = bad.some((b) => b.crashed) ? 1 : 0;
