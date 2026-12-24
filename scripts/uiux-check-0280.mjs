// v0.28.0 — interaction check for the redesign: real browser, production
// build, DISPOSABLE *_demo database (it registers a throwaway workspace and
// writes only inside it):
//   calendar (mouse, keyboard, Escape, typed dates, limits, close-out range);
//   registration, wrong password, settings save, invite create / accept /
//   revoke, account with a temporary password, disable; admin console;
//   retailer page in Bangla and English; every page fits 390 and 360.
//
//   BASE=http://127.0.0.1:3471 OWNER_PW=<owner password> CHROME=<chrome> node scripts/uiux-check-0280.mjs
import { chromium } from "playwright-core";

const base = (process.env.BASE ?? "http://127.0.0.1:3471").replace(/\/$/, "");
const pw = process.env.OWNER_PW ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base) || !pw) { console.error("refusing: needs a local BASE and OWNER_PW"); process.exit(2); }
let ran = 0, failed = 0;
const rec = (name, ok, extra) => { ran++; if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok || extra === undefined ? "" : " " + JSON.stringify(extra)}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
const errors = [];
// No forwarded address: every sign-in here comes from one machine, as it is.
const open = async (w = 1280, h = 900) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => errors.push(`${new URL(p.url()).pathname}: ${e.message}`));
  return { ctx, p };
};
const go = (p, u) => p.goto(base + u, { waitUntil: "networkidle" });
const signIn = async (p, user, pass) => {
  await go(p, "/login");
  await p.fill("input[autocomplete=username]", user);
  await p.fill("input[autocomplete=current-password]", pass);
  const [r] = await Promise.all([p.waitForResponse((x) => x.url().includes("/api/auth/login")), p.getByRole("button", { name: "Sign in", exact: true }).click()]);
  if (r.ok() && !(await r.json().catch(() => ({}))).mustChangePassword) await p.waitForURL(/\/(dashboard|sr)/);
  await p.waitForLoadState("networkidle");
  return r.status();
};
const step = async (name, fn) => { try { await fn(); } catch (e) { rec(name + " (step completed)", false, String(e).slice(0, 300)); } };
const dhaka = (add = 0) => new Date(Date.now() + 6 * 36e5 + add * 864e5).toISOString().slice(0, 10);
const uid = String(Date.now()).slice(-7);
const mobile = "0171" + uid, mate = "0181" + uid, revoked = "0191" + uid;

const main = await open(), p = main.p;
await step("registration", async () => {
  await go(p, "/register");
  const create = p.getByRole("button", { name: "Create your workspace" });
  rec("register: the button waits for a complete form", await create.isDisabled());
  await p.getByLabel("Business name").fill("QA Traders " + uid);
  await p.getByLabel("Your name").fill("QA Owner");
  await p.getByLabel("Mobile number").fill("0123");
  rec("register: says what is missing", /valid mobile/.test(await p.locator("form [role=status]").last().innerText()));
  await p.getByLabel("Mobile number").fill(mobile);
  await p.getByLabel("Password", { exact: true }).fill("qa-owner-pass-1");
  await p.locator("input[type=checkbox]").check();
  await create.click();
  await p.waitForURL(/\/dashboard/);
  await p.waitForLoadState("networkidle");
  rec("register: a new owner lands in their own workspace", /QA Traders/.test(await p.locator("body").innerText()));
});

await step("settings", async () => {
  await go(p, "/dashboard/settings");
  // Each setting is one row; its form opens with "Edit".
  const edit = (row) => p.locator("main summary", { hasText: row }).first().click();
  await edit("Business");
  const name = p.locator('input[name="name"]'), form = p.locator("form", { has: name }), save = form.getByRole("button", { name: "Save", exact: true });
  rec("settings: Save waits for a change", await save.isDisabled());
  await name.fill("QA Stores " + uid);
  await save.click();
  await form.getByText("Saved.").waitFor();
  await p.reload({ waitUntil: "networkidle" });
  rec("settings: the business name is kept after a reload", (await name.inputValue()) === "QA Stores " + uid);
  const hours = p.locator("form", { has: p.getByRole("button", { name: "Save contact hours" }) });
  await edit("Contact hours");
  await hours.getByLabel("From").selectOption("10");
  await hours.getByLabel("Until").selectOption("20");
  const [r] = await Promise.all([p.waitForResponse((x) => x.request().method() !== "GET" && x.url().includes("/api/")), hours.getByRole("button", { name: "Save contact hours" }).click()]);
  const text = await hours.locator("[role=status]").innerText();
  rec("settings: contact hours save, and say what they are now", r.ok() && /Contact hours are now/.test(text), { status: r.status(), text });
});

await step("calendar", async () => {
  await go(p, "/dashboard/close-out");
  const from = p.getByLabel("Opening date", { exact: true }), to = p.getByLabel("Closing date", { exact: true });
  const button = p.getByRole("button", { name: "Open calendar" }).first(), dialog = p.getByRole("dialog");
  await button.click();
  rec("calendar: opens as a dialog with a day grid", await dialog.isVisible() && (await dialog.getByRole("grid").count()) === 1);
  await p.waitForFunction(() => document.activeElement?.hasAttribute("data-day"));
  await p.keyboard.press("PageUp");
  const day = await p.waitForFunction(() => document.activeElement?.getAttribute("data-day")).then((h) => h.jsonValue());
  await p.keyboard.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const value = () => p.locator('form input[type=hidden][name="from"]').inputValue();
  rec("calendar: the keyboard picks a day one month back", (await value()) === day && day < dhaka(-20), { day, value: await value() });
  rec("calendar: focus returns to its button", await button.evaluate((b) => b === document.activeElement));
  await button.click(); await dialog.waitFor(); await p.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
  rec("calendar: Escape closes it and changes nothing", (await value()) === day);
  await from.fill("31/02/2026"); await from.blur();
  rec("dates: 31 February is refused in words", (await from.getAttribute("aria-invalid")) === "true" && (await p.locator("form [role=alert]").count()) > 0);
  const [y, m, d] = dhaka(-9).split("-"), [y2, m2, d2] = dhaka(-3).split("-");
  await from.fill(`${d}/${m}/${y}`); await to.fill(`${d2}/${m2}/${y2}`); await to.blur();
  rec("dates: typed day/month/year becomes YYYY-MM-DD", (await value()) === `${y}-${m}-${d}`, await value());
  await p.locator("form", { has: from }).getByRole("button", { name: "Show period" }).click();
  await p.waitForURL((u) => u.searchParams.has("from"));
  const q = new URL(p.url()).searchParams;
  rec("close-out: the range reaches the address unchanged", q.get("from") === dhaka(-9) && q.get("to") === dhaka(-3), p.url());
});

await step("team", async () => {
  await go(p, "/dashboard/team");
  const invite = async (number) => {
    const card = p.locator("#invitations");
    if (!(await p.locator("#invite").isVisible())) await p.getByRole("button", { name: "Invite someone" }).click(); // the form opens over the page
    await card.getByLabel("Mobile number").fill(number);
    await card.getByRole("button", { name: "Create invite link" }).click();
    await p.waitForFunction((n) => document.querySelector("#invitations")?.textContent?.includes(`Invite created for ${n}`), number);
    return p.locator("#invite-link").inputValue();
  };
  const link = await invite(mate);
  const guest = await open(390, 844);
  await go(guest.p, new URL(link).pathname + new URL(link).search);
  await guest.p.getByLabel("Your name").fill("QA Mate");
  await guest.p.getByLabel("Password", { exact: true }).fill("qa-mate-pass-1");
  await guest.p.getByRole("button", { name: "Join the workspace" }).click();
  await guest.p.waitForURL(/\/dashboard/);
  rec("invite: accepted, and the new member is inside", true);
  await go(guest.p, new URL(link).pathname + new URL(link).search);
  rec("invite: a used link offers no form", (await guest.p.getByRole("button", { name: "Join the workspace" }).count()) === 0);

  const link2 = await invite(revoked);
  await p.locator("#invite").getByRole("button", { name: "Close" }).click();
  await p.locator("#invitations li", { hasText: revoked }).getByRole("button", { name: /Revoke/ }).click();
  await p.locator("#invitations").getByText(/revoked/).first().waitFor();
  const late = await open();
  await go(late.p, new URL(link2).pathname + new URL(link2).search);
  rec("invite: a revoked link offers no form", (await late.p.getByRole("button", { name: "Join the workspace" }).count()) === 0);
  await late.ctx.close();

  await p.reload({ waitUntil: "networkidle" });
  const members = p.locator("#members"), row = members.locator("li", { hasText: mate });
  await row.getByRole("button", { name: /^Disable/ }).click();
  rec("team: disabling asks once more", await row.getByRole("button", { name: /^Confirm disable/ }).isVisible());
  await row.getByRole("button", { name: /^Confirm disable/ }).click();
  await members.getByText(/signed out everywhere/).first().waitFor();
  await members.getByText(/is disabled and/).waitFor();
  await go(guest.p, "/dashboard");
  rec("team: a disabled member is signed out at once", /\/login/.test(guest.p.url()), guest.p.url());
  await guest.ctx.close();

  await members.locator("summary").click();
  await members.getByLabel("Username").fill("qa.temp." + uid);
  await members.getByLabel("Temporary password").fill("temp-pass-123");
  await members.getByRole("button", { name: "Create account" }).click();
  await members.getByText(/must change their password on first sign-in/).waitFor();
  const temp = await open();
  await signIn(temp.p, "qa.temp." + uid, "temp-pass-123");
  rec("team: a temporary password must be changed first", await temp.p.getByLabel("New password").isVisible());
  await temp.p.getByLabel("Current password").fill("temp-pass-123");
  await temp.p.getByLabel("New password").fill("own-pass-456");
  await temp.p.getByRole("button", { name: "Change password" }).click();
  await temp.p.waitForURL(/\/dashboard/);
  rec("team: after the change the member gets in", true);
  await temp.ctx.close();
});

await step("sign-in", async () => {
  const g = await open();
  rec("sign-in: a wrong password is refused", (await signIn(g.p, mobile, "not-the-password")) === 401 && (await g.p.locator("form [role=alert]").first().innerText()).length > 5);
  rec("sign-in: the form stays for another try", await g.p.getByRole("button", { name: "Sign in", exact: true }).isVisible());
  await g.ctx.close();
});
await main.ctx.close();

// The seeded owner: admin console, commitments, disputes, retailer page.
const own = await open();
await step("owner pages", async () => {
  rec("owner signs in", (await signIn(own.p, "admin", pw)) === 200);
  await go(own.p, "/admin");
  rec("admin: the new workspace is listed", (await own.p.locator("body").innerText()).includes("QA Stores " + uid));
  let links = null;
  for (let shopId = 1; shopId <= 12 && !links; shopId++) {
    links = await own.p.evaluate(async (shopId) => {
      const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
      const r = await fetch("/api/retailer/links", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: JSON.stringify({ shopId }) });
      return r.ok ? (await r.json()).link : null;
    }, shopId);
  }
  if (!links) return rec("retailer: a link could be made for a seeded shop", false);
  const u = new URL(links), r = await open(360, 800);
  await go(r.p, u.pathname + u.search);
  await r.p.getByRole("button", { name: /Open your bills/ }).click();
  await r.p.waitForURL(/\/retailer$/);
  await r.p.waitForLoadState("networkidle");
  const lang = () => r.p.locator("main").getAttribute("lang");
  const fits = () => r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  rec("retailer: Bangla first, fits 360", (await lang()) === "bn" && await fits());
  await r.p.getByRole("button", { name: "English" }).click();
  await r.p.waitForFunction(() => document.querySelector("main")?.getAttribute("lang") === "en");
  rec("retailer: English on request, fits 360", await fits());
  const cal = r.p.getByRole("button", { name: "Open calendar" }).first();
  if (await cal.count()) {
    await cal.scrollIntoViewIfNeeded(); await cal.click();
    const b = await r.p.getByRole("dialog").boundingBox();
    rec("retailer: the calendar fits a 360 screen", b !== null && b.x >= 0 && b.x + b.width <= 360 && b.y >= 0 && b.y + b.height <= 800, b);
  }
  await r.ctx.close();
});

await step("phones", async () => {
  const pages = ["", "/retailers", "/queue", "/promises", "/disputes", "/settlement", "/adjustments", "/close-out?from=2026-01-01&to=2026-01-31", "/evidence", "/settings", "/team", "/routes", "/add-records", "/business", "/impact", "/practice"].map((u) => "/dashboard" + u).concat("/admin", "/docs", "/privacy", "/terms", "/");
  for (const w of [390, 360]) {
    await own.p.setViewportSize({ width: w, height: 800 });
    const wide = [], hidden = [];
    for (const u of pages) {
      await go(own.p, u);
      const r = await own.p.evaluate(() => ({
        wide: document.documentElement.scrollWidth > innerWidth + 1,
        off: [...document.querySelectorAll('nav[aria-label="Main"] a')].filter((a) => { const b = a.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth + 1 || a.scrollWidth > a.clientWidth + 1; }).length,
      }));
      if (r.wide) wide.push(u);
      if (r.off) hidden.push(u);
    }
    rec(`phone ${w}: ${pages.length} pages fit the screen`, wide.length === 0, wide);
    rec(`phone ${w}: all six menu items are on screen`, hidden.length === 0, hidden);
  }
});
// The home page must reach React in one piece: a section sent separately can
// arrive while React attaches, which rebuilds the page (error #418).
{
  const html = await (await fetch(base + "/")).text();
  const data = [...html.matchAll(/self\.__next_f\.push\((\[1,.*?\])\)<\/script>/gs)].map((m) => JSON.parse(m[1])[1]).join("");
  const late = data.match(/(?<!"\$",)"\$L[0-9a-f]+"/g) ?? [];
  const body = data.split("\n").find((r) => /^\w+:\["\$","\$L\w+",null,\{"heroReceipt"/.test(r));
  rec("home page: sent to React as one component", Boolean(body) && !data.includes('id":"how"'), { pieces: late.length });
}
rec("no page errors", errors.length === 0, errors.slice(0, 5));
await browser.close();
console.log(`uiux-check-0280: ${ran - failed}/${ran} passed`);
process.exit(failed ? 1 : 0);
