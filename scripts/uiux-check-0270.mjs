// v0.27.0 — UI/UX refresh interaction check. It exercises the controls the
// redesign restyled or moved, against a production build and a DISPOSABLE
// *_demo database seeded with synthetic data (scripts never touch real data):
//   sidebar + section tabs route to the same destinations; the shop page's
//   jump links reach their sections; disclosures open and keep their text;
//   the follow-up contact tabs switch (aria-selected), the call button is a
//   tel: link, an outcome enables Save and the save reaches /api/follow-up;
//   the queue's Follow up action opens the bill; the retailer language toggle
//   switches language; landing CTAs keep their destinations; no page errors,
//   no horizontal overflow at 1280/390/360.
//
//   BASE=http://127.0.0.1:3471 OWNER_PW=<owner password> CHROME=/usr/bin/google-chrome \
//   node scripts/uiux-check-0270.mjs
// Needs contact hours open (CALL_HOURS_START=CALL_HOURS_END=00:00) so the call
// controls render. No call is placed: the tel: link is read, never followed.
import { chromium } from "playwright-core";

const base = (process.env.BASE ?? "http://127.0.0.1:3471").replace(/\/$/, "");
const pw = process.env.OWNER_PW ?? "";
if (!pw) { console.error("OWNER_PW is required"); process.exit(2); }
const log = [];
const rec = (name, ok, extra) => { log.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " " + JSON.stringify(extra) : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
const errors = [];
const ctxFor = async (w, h = 900) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(new URL(p.url()).pathname + ": " + e.message));
  return { ctx, p };
};
const api = (p, u, method = "GET", body) => p.evaluate(async ([u, method, body]) => {
  const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
  const r = await fetch(u, { method, headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [u, method, body]);
const signIn = async (p) => {
  await p.goto(base + "/login", { waitUntil: "networkidle" });
  await p.fill("input[autocomplete=username]", "admin");
  await p.fill("input[autocomplete=current-password]", pw);
  await Promise.all([p.waitForResponse((x) => x.url().includes("/api/auth/login")), p.locator("input[autocomplete=current-password]").press("Enter")]);
  await p.waitForURL((u) => !u.pathname.startsWith("/login")); // v0.28.0: sign-in opens the dashboard by itself
};
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

try {
  // 1. Landing CTAs and footer keep their destinations.
  {
    const { ctx, p } = await ctxFor(1280);
    await p.goto(base + "/", { waitUntil: "networkidle" });
    const hrefs = await p.locator("main a").evaluateAll((as) => as.map((a) => [a.textContent?.trim(), a.getAttribute("href")]));
    rec("landing: Create your workspace → /register", hrefs.some(([t, h]) => /Create your workspace/.test(t ?? "") && h === "/register"));
    rec("landing: Sign in → /login", hrefs.some(([t, h]) => t === "Sign in" && h === "/login"));
    const foot = await p.locator('nav[aria-label="Footer"] a').evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    rec("landing: footer keeps privacy, terms and docs", ["/privacy", "/terms", "/docs"].every((h) => foot.includes(h)));
    rec("landing: no overflow at 1280", await noOverflow(p));
    await ctx.close();
  }

  // 2. Owner: navigation, shop page, disclosures, queue, follow-up.
  const { ctx, p } = await ctxFor(1280);
  await signIn(p);
  await p.goto(base + "/dashboard", { waitUntil: "networkidle" });
  const nav = await p.locator('nav[aria-label="Main"] a').evaluateAll((as) => as.map((a) => [a.textContent?.replace(/\s+/g, " ").trim(), a.getAttribute("href")]));
  const want = { Today: "/dashboard", Retailers: "/dashboard/retailers", "Follow-up": "/dashboard/queue", Agreements: "/dashboard/promises", Money: "/dashboard/settlement", Settings: "/dashboard/settings" };
  rec("sidebar: six destinations, same routes", Object.entries(want).every(([l, h]) => nav.some(([t, hh]) => (t ?? "").startsWith(l) && hh === h)), { nav });
  rec("sidebar: icons are decorative (aria-hidden)", await p.locator('nav[aria-label="Main"] svg[aria-hidden="true"]').count() >= 6);
  await p.locator('nav[aria-label="Main"] a', { hasText: "Money" }).click();
  await p.waitForURL(/\/dashboard\/settlement$/);
  rec("sidebar: Money opens Payments", /Payments/.test(await p.locator("h1").first().innerText()));
  await p.locator('nav[aria-label="Money pages"] a', { hasText: "Credit notes" }).click();
  await p.waitForURL(/\/dashboard\/adjustments$/);
  rec("section tabs: Credit notes tab routes to /dashboard/adjustments", true);

  await p.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" });
  const how = p.locator("details", { hasText: "How allocation works" });
  if (await how.count()) {
    await how.locator("summary").click();
    rec("disclosure: 'How allocation works' opens and keeps the rule", await how.evaluate((d) => d.open) && /Unallocated cash reduces no invoice/.test(await how.innerText()));
  } else rec("disclosure: 'How allocation works' (no unallocated cash in this data — skipped)", true);
  const legend = p.locator("details", { hasText: "What each state means" });
  await legend.locator("summary").click();
  rec("disclosure: payment states legend defines Settled", /Settled — the payment closed the invoice/.test(await legend.innerText()));

  await p.goto(base + "/dashboard/shops/1", { waitUntil: "networkidle" });
  const sections = p.getByRole("tablist", { name: "Sections" }).getByRole("tab"), panels = await sections.evaluateAll((ts) => ts.map((t) => t.getAttribute("aria-controls")));
  let onePanel = true;
  for (let k = 0; k < panels.length; k++) { await sections.nth(k).click(); onePanel &&= (await p.locator('[role="tabpanel"]:visible').count()) === 1 && await p.locator(`#${panels[k]}`).isVisible(); }
  rec("shop: every section tab opens exactly its own panel", panels.length === 6 && onePanel, { panels });
  await sections.filter({ hasText: "Problems" }).click();
  rec("shop: the Problems tab updates the hash", (await p.evaluate(() => location.hash)) === "#disputes");
  await p.goto(base + "/dashboard/shops/1#contact", { waitUntil: "networkidle" }); await p.reload({ waitUntil: "networkidle" });
  rec("shop: a link to #contact opens the Contact tab", await p.locator("#tab-contact").isVisible());

  await p.goto(base + "/dashboard/queue", { waitUntil: "networkidle" });
  const firstFollow = p.locator("main a", { hasText: /^Follow up$/ }).first();
  const fhref = await firstFollow.getAttribute("href");
  await firstFollow.click();
  await p.waitForURL(/\/dashboard\/follow-up\/\d+/);
  rec("queue: Follow up opens that bill's follow-up page", p.url().endsWith(fhref ?? "?"));

  // Karim Traders' bill (synthetic): tabs, call link, outcome → Save.
  await p.goto(base + "/dashboard/follow-up/2", { waitUntil: "networkidle" });
  const tabs = p.locator('[role="tablist"] [role="tab"]');
  rec("follow-up: three contact tabs", (await tabs.count()) === 3);
  await tabs.nth(1).click();
  rec("follow-up: Shop visit tab becomes selected", (await tabs.nth(1).getAttribute("aria-selected")) === "true" && (await tabs.nth(0).getAttribute("aria-selected")) === "false");
  await tabs.nth(0).click();
  const call = p.locator("a", { hasText: /Call retailer/ });
  const tel = (await call.count()) ? await call.first().getAttribute("href") : null;
  rec("follow-up: Call retailer is a tel: link (native dialler, nothing placed)", /^tel:/.test(tel ?? ""), { tel });
  rec("follow-up: the four steps are listed", (await p.locator('[aria-label="Four separate actions"] li').count()) === 4);
  const save = p.getByRole("button", { name: "Save", exact: true });
  rec("follow-up: Save is disabled until an outcome is chosen", await save.isDisabled());
  await p.getByLabel("No answer").check();
  rec("follow-up: choosing an outcome enables Save", await save.isEnabled());
  const [resp] = await Promise.all([p.waitForResponse((x) => x.url().endsWith("/api/follow-up")), save.click()]);
  rec("follow-up: Save posts to /api/follow-up and succeeds", resp.status() >= 200 && resp.status() < 300, { status: resp.status() });

  // Retailer link: mint (same API as before), open, toggle language.
  let link = null;
  for (const id of [2, 3, 4, 5]) { link = (await api(p, "/api/retailer/links", "POST", { shopId: id })).body?.link; if (link) break; }
  await ctx.close();
  if (link) {
    const r = await ctxFor(360, 800);
    await r.p.goto(base + new URL(link).pathname + new URL(link).search, { waitUntil: "networkidle" });
    await r.p.getByRole("button", { name: /Open your bills/ }).click();
    await r.p.waitForURL(/\/retailer$/);
    await r.p.waitForLoadState("networkidle");
    rec("retailer: opens in Bangla by default", (await r.p.locator("main").getAttribute("lang")) === "bn");
    await r.p.getByRole("button", { name: "English" }).click();
    await r.p.waitForFunction(() => document.querySelector("main")?.getAttribute("lang") === "en");
    rec("retailer: the toggle switches to English", (await r.p.locator("main").getAttribute("lang")) === "en");
    rec("retailer: no overflow at 360", await noOverflow(r.p));
    await r.ctx.close();
  } else rec("retailer: link minted (no eligible synthetic shop)", false);

  // 3. Mobile: the same dashboard pages fit at 390 and 360.
  for (const w of [390, 360]) {
    const m = await ctxFor(w, 844);
    await signIn(m.p);
    let fits = true; const bad = [];
    for (const u of ["/dashboard", "/dashboard/retailers", "/dashboard/shops/1", "/dashboard/queue", "/dashboard/follow-up/2", "/dashboard/settlement", "/dashboard/promises", "/dashboard/settings"]) {
      await m.p.goto(base + u, { waitUntil: "networkidle" });
      if (!(await noOverflow(m.p))) { fits = false; bad.push(u); }
    }
    rec(`mobile ${w}: no horizontal overflow on the main pages`, fits, { bad });
    await m.ctx.close();
  }
  rec("no page errors", errors.length === 0, { errors: errors.slice(0, 3) });
} catch (e) {
  rec("runner completed", false, { error: String(e).slice(0, 300) });
}
await browser.close();
const failed = log.filter((l) => !l.ok).length;
console.log(`uiux-check-0270: ${log.length - failed}/${log.length} passed against ${base}`);
process.exit(failed ? 1 : 0);
