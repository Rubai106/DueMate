// SUPERSEDED (v0.25.0): this v0.21.x acceptance script expects pre-overhaul
// onboarding/retailer copy and labels; it false-alarms on v0.25.0 while the
// flows work under the new names. Do not trust a red/green from it. Current
// browser evidence: scripts/journeys-0250.mjs + scripts/browser-check-hardening.mjs
// (+ browser-check-interactions.mjs in CI). Kept for history, not deleted.
// v0.21.1–0.21.2 browser acceptance against a LOCAL production build and a
// disposable *_demo database. Never point it at a real deployment.
//
//   BASE=http://127.0.0.1:3432 ADMIN_PW=<bootstrap password> \
//   CHROME=/usr/bin/google-chrome OUT=CONGRESS/rc4/evidence \
//   node scripts/browser-check.mjs
//
// Journeys: public site at nine widths (strict overflow: any element
// whose right edge passes the viewport by more than 0 px fails), self-
// service registration, onboarding checklist, a shop + invoice through
// the API from the signed-in page, trial-limit refusal with no partial
// write, staff invite → accept in a SECOND browser context → staff
// sign-in, platform approval with a verification record, suspension
// ending the owner's live session, unsuspend, and the retailer portal
// (language semantics, confirm, dispute) at 360 px.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const base = process.env.BASE ?? "http://127.0.0.1:3432";
const out = process.env.OUT ?? "CONGRESS/rc4/evidence";
const adminPw = process.env.ADMIN_PW ?? "";
const newAdminPw = adminPw + "-changed";
mkdirSync(path.join(out, "screens"), { recursive: true });
const log = [];
let failures = 0;
const record = (check, ok, detail = {}) => {
  log.push({ check, ok, ...detail });
  if (!ok) failures++;
  writeFileSync(path.join(out, "browser-check.json"), JSON.stringify(log, null, 1));
};

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
async function newPage(width, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && errors.push(m.text()));
  return { ctx, page, errors };
}
const overflow = (page) =>
  page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const off = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw) {
        // An element inside a horizontally scrollable container is allowed to extend past the viewport.
        let p = el.parentElement, scroller = false;
        while (p) { const cs = getComputedStyle(p); if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth) { scroller = true; break; } p = p.parentElement; }
        if (!scroller) off.push({ tag: el.tagName, cls: String(el.className).slice(0, 80), right: +r.right.toFixed(2) });
      }
    }
    return { client: vw, scroll: document.documentElement.scrollWidth, offenders: off.slice(0, 5), h1: document.querySelectorAll("h1").length, lang: document.documentElement.lang };
  });
const api = (page, url, method = "GET", body) =>
  page.evaluate(async ([url, method, body]) => {
    const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [url, method, body]);
async function signIn(page, user, pass) {
  await page.goto(base + "/login", { waitUntil: "networkidle" });
  await page.fill("input[autocomplete=username]", user);
  await page.fill("input[autocomplete=current-password]", pass);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login")),
    page.locator("input[autocomplete=current-password]").press("Enter"),
  ]);
  await page.waitForTimeout(800);
  await page.waitForLoadState("networkidle");
  return resp.status();
}

// 1. Public site at every required width.
const widths = [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920];
for (const w of widths) {
  const { page, ctx, errors } = await newPage(w);
  await page.goto(base + "/", { waitUntil: "networkidle" });
  const m = await overflow(page);
  record(`landing overflow ${w}px`, m.scroll <= m.client && m.offenders.length === 0, { ...m, errors });
  if (w === 390 || w === 1440) await page.screenshot({ path: path.join(out, "screens", `landing-${w}.png`), fullPage: true });
  if (w === 1280) {
    for (const id of ["sample", "how", "features", "trust", "plans"]) {
      record(`landing section #${id} present`, (await page.locator(`#${id}`).count()) === 1);
    }
    // Keyboard: first Tab lands on a visible focus ring.
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => {
      const el = document.activeElement; const cs = el ? getComputedStyle(el) : null;
      return { tag: el?.tagName, text: el?.textContent?.trim().slice(0, 30), outline: cs?.outlineStyle, width: cs?.outlineWidth, shadow: cs?.boxShadow };
    });
    record("landing keyboard focus visible", focus.tag === "A" && (focus.outline !== "none" || (focus.shadow && focus.shadow !== "none")), focus);
  }
  await ctx.close();
}

// 2. Register a workspace at 390 px.
const mobile = "017" + String(Date.now()).slice(-8);
const owner = await newPage(390);
await owner.page.goto(base + "/register", { waitUntil: "networkidle" });
await owner.page.fill("input[autocomplete=organization]", "Browser Check Traders");
await owner.page.fill("input[autocomplete=name]", "Rahim Uddin");
await owner.page.fill("input[autocomplete=tel]", mobile);
await owner.page.fill("input[autocomplete=new-password]", "owner-pass-123");
await owner.page.check("input[type=checkbox]");
const [regResp] = await Promise.all([
  owner.page.waitForResponse((r) => r.url().includes("/api/auth/register")),
  owner.page.getByRole("button", { name: /create/i }).click(),
]);
record("register workspace in browser", regResp.status() === 201, { status: regResp.status() });
await owner.page.waitForURL(/dashboard/, { timeout: 15000 }).catch(() => {});
await owner.page.waitForLoadState("networkidle");
const me = (await api(owner.page, "/api/auth/me")).body;
const regBody = { distributorId: me?.distributorId };
const dashText = await owner.page.locator("main").innerText().catch(() => "");
record("onboarding checklist + trial status visible", /trial/i.test(dashText) && /first shop|add.*shop/i.test(dashText), { url: owner.page.url() });
await owner.page.screenshot({ path: path.join(out, "screens", "owner-onboarding-390.png"), fullPage: true });
const ownerOverflow = await overflow(owner.page);
record("owner dashboard overflow 390px", ownerOverflow.scroll <= ownerOverflow.client && ownerOverflow.offenders.length === 0, ownerOverflow);

// 3. Shop + invoice, then trial limit with no partial write.
const shop = await api(owner.page, "/api/shops", "POST", { name: "Karim Store", phone: "01911000001", weeklyCap: 20000 });
record("owner creates a shop", shop.status === 201 || shop.status === 200, shop);
const shopId = shop.body?.id ?? shop.body?.shopId;
// INV-221 is also used by the demo distributor: per-workspace numbering (migration 0013) must accept it.
const inv = await api(owner.page, "/api/invoices", "POST", { shopId, number: "INV-221", amount: 12000, dueDate: "2026-12-10" });
record("owner creates an invoice (number also used by another workspace)", inv.status === 201 || inv.status === 200, inv);
for (let i = 2; i <= 20; i++) await api(owner.page, "/api/shops", "POST", { name: `Shop ${i}`, phone: "", weeklyCap: 1000 });
const before = (await api(owner.page, "/api/shops")).body;
const over = await api(owner.page, "/api/shops", "POST", { name: "Shop 21", phone: "", weeklyCap: 1000 });
const afterShops = (await api(owner.page, "/api/shops")).body;
const count = (b) => (Array.isArray(b) ? b.length : (b?.shops?.length ?? -1));
record("21st shop refused by the server, nothing written", over.status === 403 && count(before) === 20 && count(afterShops) === 20, { status: over.status, error: over.body?.error, before: count(before), after: count(afterShops) });
const call = await api(owner.page, "/api/call/respond", "POST", { invoiceId: inv.body?.id ?? 0, text: "hello" });
record("AI negotiation locked before approval", call.status === 403 && /approved/.test(call.body?.error ?? ""), call);

// 4. Staff invite → accept in a second context → sign in.
const invite = await api(owner.page, "/api/invites", "POST", { mobile: "018" + String(Date.now()).slice(-8) });
record("owner creates staff invite", invite.status === 201 || invite.status === 200, { status: invite.status });
const link = invite.body?.invitePath ?? "";
const staff = await newPage(360);
if (link) {
  await staff.page.goto(new URL(link, base).toString(), { waitUntil: "networkidle" });
  const inviteText = await staff.page.locator("main").innerText().catch(() => "");
  record("invite preview shows workspace", /Browser Check Traders/.test(inviteText), {});
  const pw = staff.page.locator("input[type=password]").first();
  if (await pw.count()) {
    await staff.page.locator("input[autocomplete=name], input[name=name]").first().fill("Staff One").catch(() => {});
    await pw.fill("staff-pass-123");
    const second = staff.page.locator("input[type=password]").nth(1);
    if (await second.count()) await second.fill("staff-pass-123");
    const [acc] = await Promise.all([
      staff.page.waitForResponse((r) => r.url().includes("/api/invites/accept")),
      staff.page.getByRole("button").filter({ hasText: /join|accept|create/i }).first().click(),
    ]);
    record("staff accepts invite in a separate session", acc.status() === 201 || acc.status() === 200, { status: acc.status() });
    await staff.page.waitForURL(/dashboard/, { timeout: 15000 }).catch(() => {});
    await staff.page.waitForLoadState("networkidle");
    const reuse = await api(staff.page, "/api/invites/accept", "POST", { token: new URL(link, base).searchParams.get("token"), password: "x-pass-12345", name: "Again" });
    record("used invite cannot be reused", reuse.status >= 400, { status: reuse.status });
    const staffShops = await api(staff.page, "/api/shops");
    record("staff sees only own workspace shops", count(staffShops.body) === 20, { count: count(staffShops.body) });
  }
}

// 5. Platform admin approves with a verification record, suspends, unsuspends.
const plat = await newPage(1280);
let st = await signIn(plat.page, "admin", adminPw);
if (st === 200) {
  await plat.page.waitForLoadState("networkidle");
  const ch = await api(plat.page, "/api/auth/change-password", "POST", { currentPassword: adminPw, newPassword: newAdminPw });
  record("bootstrap admin changes password", ch.status < 300, { status: ch.status });
} else {
  st = await signIn(plat.page, "admin", newAdminPw);
}
await plat.page.goto(base + "/admin", { waitUntil: "networkidle" });
const row = plat.page.locator("div.rounded-xl", { hasText: "Browser Check Traders" }).last();
record("platform console lists workspace as not verified", /not verified/.test(await row.innerText()), {});
await row.getByRole("button", { name: "Approve" }).click();
await row.locator("input[required]").fill("Called the owner back on the signup number");
await row.screenshot({ path: path.join(out, "screens", "platform-approve-form-1280.png") });
const [apr] = await Promise.all([
  plat.page.waitForResponse((r) => r.url().includes("/api/platform/workspaces/") && r.request().method() === "POST"),
  row.getByRole("button", { name: "Record and approve" }).click(),
]);
record("platform approval with verification record (browser)", apr.status() === 200, { status: apr.status() });
const callAfter = await api(owner.page, "/api/call/respond", "POST", { invoiceId: inv.body?.id ?? 0, text: "hello" });
record("approval lifts the workspace lock (next refusal is not the approval gate)", !/approved/.test(callAfter.body?.error ?? ""), { status: callAfter.status, error: callAfter.body?.error });
const wsId = regBody?.distributorId;
const sus = await api(plat.page, `/api/platform/workspaces/${wsId}`, "POST", { action: "suspend", reason: "browser check" });
const ownerAfter = await api(owner.page, "/api/shops");
record("suspension ends the owner's live session", sus.status === 200 && ownerAfter.status === 401, { suspend: sus.status, owner: ownerAfter.status });
const uns = await api(plat.page, `/api/platform/workspaces/${wsId}`, "POST", { action: "unsuspend" });
record("unsuspend restores approved status", uns.body?.status === "approved", uns);
const events = await api(plat.page, `/api/platform/workspaces/${wsId}`);
record("decision history recorded", (events.body?.events ?? []).map((e) => e.action).join(",") === "approve,suspend,unsuspend", { events: events.body?.events?.map((e) => `${e.action} by ${e.actor_username}`) });

// 6. Retailer portal at 360 px from a staff-minted link (demo seed).
const demo = await newPage(1280);
await signIn(demo.page, "demo-staff-d1", "demo-d1-staff");
const invs = (await api(demo.page, "/api/invoices")).body;
const openInv = (Array.isArray(invs) ? invs : invs?.invoices ?? []).find((i) => i.status === "OPEN" && Number(i.collectible ?? i.amount) > 0);
const rl = await api(demo.page, "/api/retailer/links", "POST", { shopId: openInv?.shop_id });
record("staff mints retailer link", rl.status === 200 || rl.status === 201, { status: rl.status });
const retailer = await newPage(360, 780);
// Links are minted for the configured public origin; open the same path on the local server.
const minted = new URL(rl.body.link, base);
await retailer.page.goto(base + minted.pathname + minted.search, { waitUntil: "networkidle" });
await retailer.page.waitForURL(/\/retailer/);
// GET only previews the link; the retailer taps once to open (consume) it.
const openBills = retailer.page.getByRole("button", { name: /Open your bills/ });
if (await openBills.count()) {
  await openBills.click();
  await retailer.page.waitForLoadState("networkidle");
  await retailer.page.waitForTimeout(800);
}
const sem = await retailer.page.evaluate(() => ({
  html: document.documentElement.lang,
  main: document.querySelector("main")?.getAttribute("lang"),
  buttons: [...document.querySelectorAll("button")].map((b) => b.textContent?.trim()).filter(Boolean).slice(0, 12),
  smallTargets: [...document.querySelectorAll("button, a")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.height < 24 || r.width < 24); }).length,
}));
record("retailer page language semantics (Bangla content marked bn)", (sem.main ?? sem.html) === "bn", sem);
record("retailer page touch targets ≥24px", sem.smallTargets === 0, { smallTargets: sem.smallTargets });
const rOverflow = await overflow(retailer.page);
record("retailer page overflow 360px", rOverflow.scroll <= rOverflow.client && rOverflow.offenders.length === 0, rOverflow);
await retailer.page.screenshot({ path: path.join(out, "screens", "retailer-bn-360.png"), fullPage: true });
const toggle = retailer.page.getByRole("button", { name: "English" });
if (await toggle.count()) {
  await toggle.click();
  await retailer.page.waitForLoadState("networkidle");
  await retailer.page.waitForTimeout(800);
  const en = await retailer.page.evaluate(() => document.querySelector("main")?.getAttribute("lang") ?? document.documentElement.lang);
  record("retailer language toggle switches lang to en", en === "en", { en });
  await retailer.page.screenshot({ path: path.join(out, "screens", "retailer-en-360.png"), fullPage: true });
}
const rText = await retailer.page.locator("main").innerText();
record("retailer sees original amount and remaining balance", /Original invoice/.test(rText) && /Verified payments/.test(rText) && /How to read this page/.test(rText), {});
record("retailer sees decline and human-help actions without menus",
  (await retailer.page.getByRole("button", { name: "I cannot pay now" }).count()) > 0 &&
  (await retailer.page.getByRole("button", { name: "Request human help" }).count()) > 0, {});
const confirmBtn = retailer.page.getByRole("button", { name: /this is correct/ }).first();
const hasConfirm = (await confirmBtn.count()) > 0;
record("retailer confirm action present for an open invoice", hasConfirm, { invoice: openInv?.number });
if (hasConfirm) {
  const [cr] = await Promise.all([retailer.page.waitForResponse((r) => r.url().includes("/api/retailer/confirm")), confirmBtn.click()]);
  record("retailer confirms balance", cr.status() === 201 || cr.status() === 200, { status: cr.status() });
  await retailer.page.waitForTimeout(800);
}
// Propose different terms: review (read-back) first, then confirm.
const fs = retailer.page.locator("fieldset").first();
if (await fs.count()) {
  const d = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await fs.locator("input[inputmode=numeric]").fill("1000");
  const dateInput = fs.locator("input").nth(1);
  await dateInput.fill(d).catch(() => {});
  const [pr] = await Promise.all([
    retailer.page.waitForResponse((r) => r.url().includes("/api/retailer/agreement")),
    fs.getByRole("button", { name: "Review my proposal" }).click(),
  ]);
  const prBody = await pr.json().catch(() => ({}));
  record("retailer proposal returns a read-back before anything is recorded", pr.status() < 300 || pr.status() === 409, { status: pr.status(), body: JSON.stringify(prBody).slice(0, 200) });
  await retailer.page.waitForTimeout(500);
  const readBack = await retailer.page.locator("main").innerText();
  record("read-back names the weekday, the full date and says a promise is not a payment",
    /(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{1,2} December 2026/.test(readBack) && /promise, not a payment/.test(readBack),
    { excerpt: (readBack.match(/You are promising[^?]*\?/) ?? [""])[0].slice(0, 220) });
  await retailer.page.screenshot({ path: path.join(out, "screens", "retailer-proposal-360.png"), fullPage: true });
}

// 6b. v0.21.2 additions.
{
  const st = await newPage(1280);
  await signIn(st.page, "demo-staff-d1", "demo-d1-staff");
  await st.page.goto(base + "/dashboard/queue", { waitUntil: "networkidle" });
  const q = await st.page.locator("main").innerText();
  record("queue shows no phone controls that the server would refuse",
    (await st.page.getByRole("button", { name: /Call by phone|Run now/ }).count()) === 0 && /Automated phone calls are off on this release/.test(q), {});
  await st.page.goto(base + "/dashboard/ledger?q=karim", { waitUntil: "networkidle" });
  const lt = await st.page.locator("main").innerText();
  record("ledger search narrows to the matching shop", /Karim/i.test(lt) && !/Rahela Store/.test(lt), { summary: (lt.match(/Showing[^\n]*|No shop[^\n]*/) ?? [""])[0] });
  // Real-image OCR through correction and confirmation.
  await st.page.goto(base + "/dashboard/add-records", { waitUntil: "networkidle" });
  const [ocrResp] = await Promise.all([
    st.page.waitForResponse((r) => r.url().includes("/api/import/ocr"), { timeout: 90000 }),
    st.page.locator("input[type=file]").first().setInputFiles(path.resolve("tests/fixtures/khata-sample.png")),
  ]);
  await st.page.waitForTimeout(800);
  const rowsN = await st.page.locator("#add-many").getByLabel("Invoice number").count();
  const uncertainN = await st.page.getByRole("button", { name: "I checked it — looks right" }).count();
  const saveBtn = st.page.getByRole("button", { name: /Confirm — save to the ledger/ });
  const disabledWhileUncertain = uncertainN === 0 || (await saveBtn.isDisabled());
  record("OCR reads a real khata photo into editable rows; save is blocked while any row is unchecked",
    ocrResp.status() === 200 && rowsN > 0 && disabledWhileUncertain, { ocrStatus: ocrResp.status(), rows: rowsN, uncertain: uncertainN });
  await st.page.screenshot({ path: path.join(out, "screens", "ocr-review-1280.png"), fullPage: true });
  // Correct every row so the batch is unambiguous, then confirm.
  for (let i = 0; i < rowsN; i++) {
    await st.page.locator("#add-many").getByLabel("Shop").nth(i).fill("OCR Test Shop");
    await st.page.locator("#add-many").getByLabel("Invoice number").nth(i).fill(`OCR-${Date.now() % 100000}-${i}`);
    await st.page.locator("#add-many").getByLabel("Amount").nth(i).fill(String(1000 + i));
  }
  const dateInputs = await st.page.locator("#add-many input[aria-label='Due date']").count();
  for (let i = 0; i < dateInputs; i++) await st.page.locator("#add-many input[aria-label='Due date']").nth(i).fill("2026-12-30").catch(() => {});
  const [saveResp] = await Promise.all([st.page.waitForResponse((r) => r.url().includes("/api/import/confirm")), saveBtn.click()]);
  const saved = await saveResp.json().catch(() => ({}));
  record("corrected OCR rows are saved only on confirm", saveResp.status() === 200 && Number(saved.created) >= 1, { status: saveResp.status(), created: saved.created, errors: saved.errors });
  await st.ctx.close();
}
for (const w of [320, 1280]) {
  const { page, ctx } = await newPage(w);
  for (const route of ["/privacy", "/terms"]) {
    await page.goto(base + route, { waitUntil: "networkidle" });
    const m = await overflow(page);
    record(`${route} readable at ${w}px`, m.scroll <= m.client && m.offenders.length === 0 && m.h1 === 1, m);
  }
  await page.goto(base + "/register", { waitUntil: "networkidle" });
  record(`register links terms and privacy (${w}px)`, (await page.locator("a[href='/terms']").count()) > 0 && (await page.locator("a[href='/privacy']").count()) > 0);
  await ctx.close();
}

// 7. Staff dashboard routes, strict overflow at 320 and 1920.
for (const w of [320, 1920]) {
  const s = await newPage(w);
  await signIn(s.page, "demo-staff-d1", "demo-d1-staff");
  for (const route of ["/dashboard", "/dashboard/ledger", "/dashboard/queue", "/dashboard/settlement", "/dashboard/disputes", "/dashboard/promises", "/dashboard/add-records"]) {
    await s.page.goto(base + route, { waitUntil: "networkidle" });
    const m = await overflow(s.page);
    record(`staff ${route} overflow ${w}px`, m.scroll <= m.client && m.offenders.length === 0 && m.h1 === 1, m);
  }
  await s.ctx.close();
}

// 8. v0.22.0 — credit notes, ageing, routes, SR field workspace, export,
// import with column mapping. Needs the synthetic personas seeded into the
// same demo database (scripts/seed-personas.ts); skipped with a recorded
// reason if persona A is absent.
const personaProbe = await newPage(1280);
const personaOk = (await signIn(personaProbe.page, "persona-a-owner", "persona-a-owner-pass")) === 200;
await personaProbe.ctx.close();
record("v0.22 personas seeded (persona A owner can sign in)", personaOk, {});
if (personaOk) {
  // Accountant prepares a credit note in the browser.
  const acct = await newPage(1280);
  await signIn(acct.page, "persona-a-accountant", "persona-a-accountant-pass");
  await acct.page.goto(base + "/dashboard/adjustments", { waitUntil: "networkidle" });
  await acct.page.getByRole("button", { name: "New credit note" }).click();
  await acct.page.getByLabel("Invoice number or shop name").fill("A-0000");
  await acct.page.getByRole("button", { name: "Find invoice" }).click();
  await acct.page.locator("ul[aria-label='Matching invoices'] button").first().click();
  await acct.page.getByLabel("Amount (৳)").fill("200");
  await acct.page.getByLabel("What (product / items)").fill("4 cartons biscuits");
  await acct.page.getByLabel("Reason", { exact: true }).fill("Returned damaged in transit");
  const [cnResp] = await Promise.all([acct.page.waitForResponse((r) => r.url().endsWith("/api/adjustments") && r.request().method() === "POST"), acct.page.getByRole("button", { name: "Submit for approval" }).click()]);
  // The panel reloads after saving, so read the result back from the API.
  await acct.page.waitForTimeout(1000);
  await acct.page.waitForLoadState("networkidle");
  const waiting = await api(acct.page, "/api/adjustments?status=submitted");
  const cn = { adjustment: (waiting.body?.adjustments ?? []).filter((a) => a.description === "4 cartons biscuits").sort((a, b) => b.id - a.id)[0] };
  record("accountant submits a credit note in the browser", cnResp.status() === 201 && cn.adjustment?.status === "submitted" && Number(cn.adjustment?.amount) === 200, { status: cnResp.status(), reference: cn.adjustment?.reference });
  const acctText = await acct.page.locator("main").innerText();
  record("accountant cannot approve under owner-only policy (no Approve button on own note)", (await acct.page.getByRole("button", { name: "Approve" }).count()) === 0 && /Waiting for approval/.test(acctText), {});
  await acct.page.screenshot({ path: path.join(out, "screens", "credit-notes-accountant-1280.png"), fullPage: true });
  // In-page fetch, not page.request: the production build sets Secure
  // session cookies, which Playwright's request context will not send
  // over local http (the browser itself treats 127.0.0.1 as trustworthy).
  const acctExport = await acct.page.evaluate(async () => {
    const r = await fetch("/api/export/ledger");
    return { status: r.status, text: await r.text() };
  });
  const csv = acctExport.text;
  record("accountant exports the ledger CSV with every component column", acctExport.status === 200 && /face_value_bdt,verified_paid_bdt,approved_credits_bdt,outstanding_undisputed_bdt,disputed_remainder_bdt,pending_cash_bdt,pending_credits_bdt/.test(csv) && !/Persona B/.test(csv), { status: acctExport.status, bytes: csv.length });
  await acct.ctx.close();

  // Owner approves; the invoice's collectible drops by exactly the note.
  const own = await newPage(1280);
  await signIn(own.page, "persona-a-owner", "persona-a-owner-pass");
  await own.page.goto(base + "/dashboard/adjustments", { waitUntil: "networkidle" });
  const card = own.page.locator("li", { hasText: cn.adjustment?.reference ?? "CN-" }).first();
  const [apResp] = await Promise.all([own.page.waitForResponse((r) => /\/api\/adjustments\/\d+$/.test(r.url())), card.getByRole("button", { name: "Approve" }).click()]);
  record("owner approves the credit note in the browser", apResp.status() === 200, { status: apResp.status(), body: await apResp.json().catch(() => null) });
  await own.page.waitForURL(/adjustments/, { waitUntil: "networkidle" }).catch(() => {});
  await own.page.waitForTimeout(800);
  const ageing = await api(own.page, "/api/ageing");
  record("ageing API answers with five due-date buckets", ageing.status === 200 && ageing.body?.summary?.length === 5, { status: ageing.status });
  for (const [route, name] of [["/dashboard/ageing", "ageing"], ["/dashboard/routes", "routes"], ["/dashboard/adjustments", "credit-notes-owner"]]) {
    await own.page.goto(base + route, { waitUntil: "networkidle" });
    const m = await overflow(own.page);
    record(`owner ${route} renders without overflow (1280px)`, m.scroll <= m.client && m.offenders.length === 0 && m.h1 === 1, m);
    await own.page.screenshot({ path: path.join(out, "screens", `${name}-1280.png`), fullPage: true });
  }
  await own.page.goto(base + "/dashboard/ageing?bucket=d30_plus&sort=amount", { waitUntil: "networkidle" });
  record("ageing drill-down by bucket lists invoices with days late", /More than 30 days overdue/.test(await own.page.locator("main").innerText()), {});

  // Import with Bangla headers in a different column order; mapping detected; identical retry refused.
  await own.page.goto(base + "/dashboard/add-records", { waitUntil: "networkidle" });
  const stamp = Date.now() % 1000000;
  const csvBody = `বকেয়ার তারিখ,টাকা,মেমো নং,দোকানের নাম\r\n2026-12-28,4500,BC-${stamp}-1,A Synthetic Shop 0001\r\n2026-12-29,3200,BC-${stamp}-2,A Synthetic Shop 0002\r\n`;
  await own.page.locator("input[type=file]").first().setInputFiles({ name: "daily-sales.csv", mimeType: "text/csv", buffer: Buffer.from(csvBody) });
  await own.page.waitForTimeout(800);
  const panelText = await own.page.locator("main").innerText();
  record("import reads Bangla, reordered headings (mapping detected, 2 rows, ৳7,700)", /7,700/.test(panelText), {});
  const confirmBtn = own.page.getByRole("button", { name: /Confirm — save to the ledger/ });
  const [impResp] = await Promise.all([own.page.waitForResponse((r) => r.url().includes("/api/import/confirm")), confirmBtn.click()]);
  const imp = await impResp.json().catch(() => ({}));
  record("import creates a batch with per-row outcomes", impResp.status() === 200 && Number(imp.created) === 2 && Number(imp.batchId) > 0, { status: impResp.status(), created: imp.created, batch: imp.batchId });
  await own.page.screenshot({ path: path.join(out, "screens", "import-batch-1280.png"), fullPage: true });
  await own.page.locator("input[type=file]").first().setInputFiles({ name: "daily-sales.csv", mimeType: "text/csv", buffer: Buffer.from(csvBody) });
  await own.page.waitForTimeout(800);
  const [againResp] = await Promise.all([own.page.waitForResponse((r) => r.url().includes("/api/import/confirm")), own.page.getByRole("button", { name: /Confirm — save to the ledger/ }).click()]);
  record("re-importing the identical file is refused (no duplicates)", againResp.status() === 409, { status: againResp.status() });
  await own.ctx.close();

  // SR: lands in the field workspace on a phone; records a visit and cash.
  const sr = await newPage(360, 780);
  await signIn(sr.page, "persona-a-sr1", "persona-a-sr1-pass");
  await sr.page.goto(base + "/dashboard", { waitUntil: "networkidle" });
  record("SR is sent from /dashboard to /sr", new URL(sr.page.url()).pathname === "/sr", { url: sr.page.url() });
  const leak = await sr.page.request.get(base + "/dashboard/settlement", { maxRedirects: 0 });
  const leakBody = await leak.text();
  record("SR redirect body carries no workspace data", leak.status() === 307 && !/Synthetic Shop/.test(leakBody), { status: leak.status(), bytes: leakBody.length });
  const srApi = await api(sr.page, "/api/ageing");
  record("SR is refused by the staff API", srApi.status === 403, { status: srApi.status });
  await sr.page.goto(base + "/sr", { waitUntil: "networkidle" });
  const firstShop = sr.page.locator("section[aria-label] button[aria-expanded]").first();
  await firstShop.click();
  await sr.page.getByRole("button", { name: "Record visit" }).click();
  await sr.page.getByLabel("What happened").selectOption("proposed_date");
  await sr.page.getByLabel("Amount the retailer said (৳)").fill("1500");
  await sr.page.getByLabel("Date the retailer said").fill("2026-12-24");
  await sr.page.getByLabel("Note").fill("Owner will pay on Thursday");
  const [vResp] = await Promise.all([sr.page.waitForResponse((r) => r.url().includes("/api/sr/visits")), sr.page.getByRole("button", { name: "Save visit" }).click()]);
  record("SR records a visit (staff-entered, review needed)", vResp.status() === 201, { status: vResp.status() });
  // Find a shop on the route with an open (not disputed) invoice for the cash report.
  await sr.page.waitForTimeout(600);
  const shopButtons = sr.page.locator("section[aria-label] button[aria-expanded]");
  let optVal = null;
  for (let k = 0; k < Math.min(8, await shopButtons.count()) && !optVal; k++) {
    if ((await shopButtons.nth(k).getAttribute("aria-expanded")) !== "true") await shopButtons.nth(k).click();
    await sr.page.getByRole("button", { name: "Cash received" }).click();
    const opts = sr.page.locator("form:has(button:has-text('Report cash')) select").first().locator("option");
    if ((await opts.count()) > 1) optVal = await opts.nth(1).getAttribute("value");
  }
  await sr.page.locator("form:has(button:has-text('Report cash')) select").first().selectOption(optVal ?? "");
  await sr.page.getByLabel("Amount received (৳)").fill("300");
  const [cResp] = await Promise.all([sr.page.waitForResponse((r) => r.url().includes("/api/sr/cash")), sr.page.getByRole("button", { name: "Report cash" }).click()]);
  const cBody = await cResp.json().catch(() => ({}));
  record("SR cash is recorded as pending the owner's check", cResp.status() === 201 && cBody.status === "pending_owner_check", { status: cResp.status() });
  const m = await overflow(sr.page);
  record("SR field workspace overflow 360px", m.scroll <= m.client && m.offenders.length === 0 && m.h1 === 1, m);
  await sr.page.screenshot({ path: path.join(out, "screens", "sr-field-360.png"), fullPage: true });
  await sr.ctx.close();

  for (const w of [320, 1920]) {
    const o = await newPage(w);
    await signIn(o.page, "persona-a-owner", "persona-a-owner-pass");
    for (const route of ["/dashboard/ageing", "/dashboard/routes", "/dashboard/adjustments"]) {
      await o.page.goto(base + route, { waitUntil: "networkidle" });
      const mm = await overflow(o.page);
      record(`owner ${route} overflow ${w}px`, mm.scroll <= mm.client && mm.offenders.length === 0 && mm.h1 === 1, mm);
    }
    await o.ctx.close();
  }
}

await browser.close();
record("SUMMARY", failures === 0, { failures, total: log.length });
console.log(`${log.length - 1} checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
