// v0.23.3 hardening browser check: the business, impact, evidence,
// admin (plan administration) and partner pages render without
// horizontal overflow and with their heading present, at mobile
// (390px) and desktop (1440px) widths.
//
//   BASE_URL=http://127.0.0.1:3432 \
//   LOGIN_USER=admin LOGIN_PASSWORD=<password> \
//   CHROME=/usr/bin/google-chrome \
//   node scripts/browser-check-hardening.mjs
//
// Env:
//   BASE_URL       app origin (default http://127.0.0.1:3432; BASE also accepted)
//   LOGIN_USER     staff username (default "admin"; ADMIN_USER also accepted)
//   LOGIN_PASSWORD staff password (required; ADMIN_PW also accepted)
//   PARTNER_PATH   partner page route if it differs from the candidates
//                  /dashboard/partner, /admin/partner, /dashboard/partners
//   CHROME         Chrome/Chromium executable (default /usr/bin/google-chrome)
//   OUT            optional directory for a JSON report + screenshots
//
// First run against a fresh demo database: sign in once and change the
// bootstrap owner first-run password first, or checks fail with must-change.
//
// Exit 0 = every check passed; 1 = at least one check failed;
// 2 = could not run (missing password / browser launch failure).
// Read-only: it signs in and renders pages; it writes nothing.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const base = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:3432").replace(/\/$/, "");
const staffUser = process.env.STAFF_USER ?? process.env.LOGIN_USER ?? "admin";
const staffPassword = process.env.STAFF_PASSWORD ?? process.env.LOGIN_PASSWORD ?? "";
const adminUser = process.env.ADMIN_USER ?? process.env.LOGIN_USER ?? "admin";
const adminPassword = process.env.ADMIN_PASSWORD ?? process.env.ADMIN_PW ?? process.env.LOGIN_PASSWORD ?? "";
const password = staffPassword || adminPassword;
const out = process.env.OUT ?? "";
if (!password) {
  console.error("LOGIN_PASSWORD (or ADMIN_PW) is required");
  process.exit(2);
}
if (out) mkdirSync(path.join(out, "screens"), { recursive: true });

const log = [];
let failures = 0;
const record = (check, ok, detail = {}) => {
  log.push({ check, ok, ...detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${check}${ok ? "" : " " + JSON.stringify(detail)}`);
  if (out) writeFileSync(path.join(out, "browser-check-hardening.json"), JSON.stringify(log, null, 1));
};

// Same strict overflow rule as scripts/browser-check.mjs: any element
// whose right edge passes the viewport fails, unless it sits inside a
// horizontally scrollable container.
const measure = (page) =>
  page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const off = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw) {
        let p = el.parentElement, scroller = false;
        while (p) {
          const cs = getComputedStyle(p);
          if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth) { scroller = true; break; }
          p = p.parentElement;
        }
        if (!scroller) off.push({ tag: el.tagName, cls: String(el.className).slice(0, 80), right: +r.right.toFixed(2) });
      }
    }
    const headings = [...document.querySelectorAll("h1, h2")]
      .map((h) => h.textContent.trim().replace(/\s+/g, " ")).filter(Boolean);
    return { client: vw, scroll: document.documentElement.scrollWidth, offenders: off.slice(0, 5), headings };
  });

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
} catch (e) {
  console.error(`browser launch failed: ${e.message}`);
  process.exit(2);
}

async function newPage(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  return { ctx, page, errors };
}

async function signIn(page, user, password) {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  await page.fill("input[autocomplete=username]", user);
  await page.fill("input[autocomplete=current-password]", password);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login")),
    page.locator("input[autocomplete=current-password]").press("Enter"),
  ]);
  await page.waitForTimeout(800);
  await page.waitForLoadState("networkidle");
  return resp.status();
}

const pages = [
  { name: "business", path: "/dashboard/business", heading: /business readiness|plan/i },
  { name: "impact", path: "/dashboard/impact", heading: /what the records actually show|impact/i },
  { name: "evidence", path: "/dashboard/evidence", heading: /why is this amount still owed|evidence/i },
];
const adminPage = { name: "admin", path: "/admin", heading: /staff accounts|plan/i };
const partnerCandidates = process.env.PARTNER_PATH
  ? [process.env.PARTNER_PATH]
  : ["/dashboard/partner", "/admin/partner", "/dashboard/partners"];

for (const { width, height, label } of [
  { width: 390, height: 844, label: "mobile-390" },
  { width: 1440, height: 900, label: "desktop-1440" },
]) {
  const { ctx, page, errors } = await newPage(width, height);
  try {
    const status = await signIn(page, staffUser, staffPassword);
    record(`sign-in ${label}`, status === 200, { status, url: page.url() });

    // Resolve the partner page once per width: first candidate that
    // renders (200, not redirected to login) wins.
    let partnerPath = null;
    for (const candidate of partnerCandidates) {
      const resp = await page.goto(base + candidate, { waitUntil: "networkidle" }).catch(() => null);
      if (resp && resp.status() === 200 && !page.url().includes("/login")) { partnerPath = candidate; break; }
    }
    record(`partner page route found ${label}`, partnerPath !== null,
      { tried: partnerCandidates, found: partnerPath });
    const targets = partnerPath
      ? [...pages, { name: "partner", path: partnerPath, heading: /partner|webhook/i }]
      : pages;

    for (const target of targets) {
      const resp = await page.goto(base + target.path, { waitUntil: "networkidle" }).catch((e) => e);
      const httpStatus = resp && typeof resp.status === "function" ? resp.status() : 0;
      const m = await measure(page).catch(() => ({ client: 0, scroll: 0, offenders: [], headings: [] }));
      const headingOk = m.headings.some((h) => target.heading.test(h));
      record(`${target.name} ${label} loads`, httpStatus === 200 && !page.url().includes("/login"),
        { path: target.path, httpStatus, url: page.url() });
      record(`${target.name} ${label} heading present`, headingOk,
        { headings: m.headings.slice(0, 4) });
      record(`${target.name} ${label} no horizontal overflow`,
        m.scroll <= m.client && m.offenders.length === 0,
        { client: m.client, scroll: m.scroll, offenders: m.offenders });
      if (out) await page.screenshot({
        path: path.join(out, "screens", `${target.name}-${label}.png`), fullPage: true,
      }).catch(() => {});
    }
    record(`no page errors ${label}`, errors.length === 0, { errors: errors.slice(0, 5) });
    // Plan administration lives behind the platform-admin account,
    // which has no workspace dashboard — check it in its own session.
    const a = await newPage(width, height);
    try {
      const aStatus = await signIn(a.page, adminUser, adminPassword);
      record(`admin sign-in ${label}`, aStatus === 200, { status: aStatus, url: a.page.url() });
      const resp = await a.page.goto(base + adminPage.path, { waitUntil: "networkidle" }).catch((e) => e);
      const httpStatus = resp && typeof resp.status === "function" ? resp.status() : 0;
      const m = await measure(a.page).catch(() => ({ client: 0, scroll: 0, offenders: [], headings: [] }));
      record(`admin ${label} loads`, httpStatus === 200 && !a.page.url().includes("/login"), { httpStatus, url: a.page.url() });
      record(`admin ${label} heading present`, m.headings.some((h) => adminPage.heading.test(h)), { headings: m.headings.slice(0, 4) });
      record(`admin ${label} no horizontal overflow`, m.scroll <= m.client && m.offenders.length === 0, { client: m.client, scroll: m.scroll, offenders: m.offenders });
      record(`admin no page errors ${label}`, a.errors.length === 0, { errors: a.errors.slice(0, 5) });
    } finally { await a.ctx.close(); }
  } catch (e) {
    record(`run ${label}`, false, { error: String(e).slice(0, 300) });
  } finally {
    await ctx.close();
  }
}

await browser.close();
console.log(`browser-check-hardening: ${log.length - failures}/${log.length} passed against ${base}`);
process.exit(failures ? 1 : 0);
