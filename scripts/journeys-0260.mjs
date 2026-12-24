// v0.26.0 — the eight end-to-end journeys plus a ninth for the 13 fixed defects, against a production
// build and a DISPOSABLE database whose name ends in _demo.
//
//   DATABASE_URL=postgres://…/duemate_j_demo BASE=http://localhost:3450 \
//   node scripts/journeys-0260.mjs
//
// It creates its own synthetic workspaces (names say "synthetic"), drives a
// real Chrome through the UI, and checks every financial, consent and
// permission effect in the database. Results and screenshots go to
// docs/evidence/journeys-0260/. The browser is blocked from every origin
// but BASE, so nothing leaves the machine. No call is placed: the tel: link
// is read, never opened.
import { chromium } from "playwright-core";
import pg from "pg";
import { randomBytes, scryptSync, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const base = process.env.BASE ?? "http://localhost:3450";
const url = process.env.DATABASE_URL ?? "";
if (!/_demo$/.test(new URL(url).pathname)) throw new Error("refusing: use a disposable database whose name ends in _demo");
const out = path.join(process.cwd(), "docs", "evidence", "journeys-0260");
mkdirSync(out, { recursive: true });
const db = new pg.Client({ connectionString: url });
await db.connect();
const q1 = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const results = [];
const record = (journey, check, ok, detail = {}) => {
  results.push({ journey, check, ok, ...detail });
  console.log(`${ok ? "PASS" : "FAIL"} [${journey}] ${check}${ok ? "" : " " + JSON.stringify(detail)}`);
};
const today = (await q1("SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date::text AS d")).d;
const plus = (n) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// v0.28.0: the hour the server's contact rule sees. Start the server and this
// script with the same DUEMATE_TEST_CONTACT_TIME=HH:MM (honoured only on a
// local *_demo database) and nothing is skipped at night.
const contactHour = async () => process.env.DUEMATE_TEST_CONTACT_TIME ? Number(process.env.DUEMATE_TEST_CONTACT_TIME.slice(0, 2))
  : Number((await q1("SELECT extract(hour FROM now() AT TIME ZONE 'Asia/Dhaka')::int AS h")).h);

// ---- synthetic fixtures ------------------------------------------------------
const hash = (p) => { const s = randomBytes(16); return s.toString("hex") + ":" + scryptSync(p, s, 64).toString("hex"); };
const tag = randomUUID().slice(0, 6);
const TAG = tag.toUpperCase();
const D1 = (await q1("INSERT INTO distributors(name,status,approved_at) VALUES($1,'approved',now()) RETURNING id", [`Journey Traders ${tag} (synthetic)`])).id;
const D2 = (await q1("INSERT INTO distributors(name,status,approved_at) VALUES($1,'approved',now()) RETURNING id", [`Other Traders ${tag} (synthetic)`])).id;
const mkUser = async (name, role, d) => {
  const pass = "pw-" + name;
  const id = (await q1("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now()) RETURNING id",
    [name, hash(pass), role, d])).id;
  return { id, name, pass };
};
const owner = await mkUser(`j-owner-${tag}`, "admin", D1);
const acct = await mkUser(`j-acct-${tag}`, "accountant", D1);
const staff = await mkUser(`j-staff-${tag}`, "staff", D1);
const sr = await mkUser(`j-sr-${tag}`, "sr", D1);
const other = await mkUser(`j-other-${tag}`, "admin", D2);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
async function page(width, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, p, errors };
}
async function signIn(p, u) {
  await p.goto(base + "/login", { waitUntil: "networkidle" });
  await p.fill("input[autocomplete=username]", u.name);
  await p.fill("input[autocomplete=current-password]", u.pass);
  const [r] = await Promise.all([p.waitForResponse((x) => x.url().includes("/api/auth/login")), p.locator("input[autocomplete=current-password]").press("Enter")]);
  if (r.ok()) await p.waitForURL((u) => !u.pathname.startsWith("/login")); // v0.28.0: sign-in opens the dashboard by itself
  await p.waitForLoadState("networkidle");
  return r.status();
}
const api = (p, u, method = "GET", body) => p.evaluate(async ([u, method, body]) => {
  const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
  const r = await fetch(u, { method, headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [u, method, body]);
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = (p, name) => p.screenshot({ path: path.join(out, name + ".png"), fullPage: true });
const state = (id) => q1("SELECT * FROM invoice_financial_state WHERE id=$1", [id]);
const save = async (p, name = "Save") => {
  const [r] = await Promise.all([p.waitForResponse((x) => x.url().endsWith("/api/follow-up")), p.getByRole("button", { name, exact: true }).click()]);
  return r.status();
};
const openRetailer = async (link, width = 360) => {
  const r = await page(width, 800);
  await r.p.goto(base + new URL(link).pathname + new URL(link).search, { waitUntil: "networkidle" });
  await r.p.getByRole("button", { name: /Open your bills/ }).click();
  await r.p.waitForURL(/\/retailer$/);
  await r.p.waitForLoadState("networkidle");
  return r;
};

let shopA, shopB, inv;
try {
  // ============ Journey 1 — First-time distributor ===========================
  {
    const { ctx, p, errors } = await page(1280);
    record("1 setup", "owner signs in", (await signIn(p, owner)) === 200);
    await p.goto(base + "/dashboard", { waitUntil: "networkidle" });
    record("1 setup", "lands on Today with the four-step setup", new URL(p.url()).pathname === "/dashboard" && /Set up DueMate in four steps/.test(await p.locator("main").innerText()));
    await p.goto(base + "/dashboard/settings", { waitUntil: "networkidle" });
    for (const row of ["Business", "Automatic calls"]) await p.locator("main summary", { hasText: row }).first().click(); // each setting opens under its own row
    await p.getByLabel(/Business name/).fill(`Journey Traders ${tag} Ltd (synthetic)`);
    await Promise.all([p.waitForResponse((r) => r.url().includes("/api/workspace/details")), p.getByRole("button", { name: "Save", exact: true }).click()]);
    const ch = await q1("SELECT count(*)::int AS n FROM workspace_changes WHERE distributor_id=$1 AND field='name'", [D1]);
    record("1 setup", "business details are edited in Settings and the change is kept on record", ch.n === 1);
    const settingsText = await p.locator("main").innerText();
    record("1 setup", "Settings shows honest integration states (no fake connection)", /Not connected|Connected, not tested|Test mode/.test(settingsText) && /Automatic calls\s*Not connected/.test(settingsText) && /DueMate does not phone your retailers/.test(settingsText));
    await shot(p, "j1-settings-1280");
    const s1 = await api(p, "/api/shops", "POST", { name: `Rahman Store ${tag}`, phone: "01711" + String(Date.now()).slice(-6), weeklyCap: 60000 });
    const s2 = await api(p, "/api/shops", "POST", { name: `করিম ট্রেডার্স ${tag}`, phone: "01811" + String(Date.now()).slice(-6), weeklyCap: 60000 });
    record("1 setup", "adds two retailers (one with a Bangla name)", s1.status === 201 && s2.status === 201);
    shopA = s1.body.id ?? s1.body.shopId; shopB = s2.body.id ?? s2.body.shopId;
    await p.goto(base + "/dashboard/add-records", { waitUntil: "networkidle" });
    const csv = `দোকানের নাম,মেমো নং,টাকা,বকেয়ার তারিখ\r\nRahman Store ${tag},J-${tag}-1,12000,${plus(-12)}\r\nRahman Store ${tag},J-${tag}-2,8000,${plus(5)}\r\nকরিম ট্রেডার্স ${tag},J-${tag}-3,15000,${plus(-3)}\r\nকরিম ট্রেডার্স ${tag},J-${tag}-4,6000,${plus(-1)}\r\n`;
    await p.locator("input[type=file]").first().setInputFiles({ name: "daily.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await p.waitForTimeout(600);
    const [imp] = await Promise.all([p.waitForResponse((r) => r.url().includes("/api/import/confirm")), p.getByRole("button", { name: /Confirm — save to the ledger/ }).click()]);
    const impBody = await imp.json().catch(() => ({}));
    record("1 setup", "imports 4 invoices from a CSV with Bangla headings", imp.status() === 200 && Number(impBody.created) === 4, { status: imp.status(), created: impBody.created });
    const [again] = await Promise.all([p.waitForResponse((r) => r.url().includes("/api/import/confirm")), (async () => {
      await p.locator("input[type=file]").first().setInputFiles({ name: "daily.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await p.waitForTimeout(600); await p.getByRole("button", { name: /Confirm — save to the ledger/ }).click(); })()]);
    record("1 setup", "re-importing the same file is refused (no duplicates)", again.status() === 409);
    inv = Object.fromEntries((await db.query("SELECT upper(number) AS number,id FROM invoices WHERE distributor_id=$1", [D1])).rows.map((r) => [r.number, r.id]));
    const I = (n) => inv[`J-${TAG}-${n}`];
    globalThis.I = I;
    await p.goto(base + "/dashboard/retailers", { waitUntil: "networkidle" });
    const list = await p.locator("main").innerText();
    record("1 setup", "Retailers lists both, most overdue first, with owed totals", list.indexOf(`Rahman Store ${tag}`) > -1 && list.includes("৳20,000") && list.includes("৳21,000"));
    await shot(p, "j1-retailers-1280");
    await p.getByRole("link", { name: `Rahman Store ${tag}`, exact: true }).click();
    await p.waitForURL(/\/dashboard\/shops\/\d+/);
    const prof = await p.locator("main").innerText();
    record("1 setup", "the profile shows invoices, money by certainty and a next step", /2 unpaid bills/.test(prof) && /Bills\s*2/.test(prof) && /Owed/.test(prof) && !/Waiting to be confirmed/.test(prof) && /Next step/.test(prof));
    await p.goto(base + "/dashboard", { waitUntil: "networkidle" });
    const todayText = await p.locator("main").innerText();
    const owed = (await q1("SELECT sum(greatest(accounting_remainder,0))::int AS n FROM invoice_financial_state f JOIN shops s ON s.id=f.shop_id WHERE s.distributor_id=$1 AND f.status<>'SETTLED'", [D1])).n;
    record("1 setup", "Today's 'Owed by retailers' equals the ledger (৳41,000)", owed === 41000 && todayText.includes("৳41,000"), { owed });
    record("1 setup", "the setup step 'Add your retailers and their invoices' is now done", /✓[\s\S]{0,4}Add your retailers and their invoices|Add your retailers and their invoices[\s\S]{0,80}2 retailer\(s\), 4 invoice\(s\)/.test(todayText));
    await shot(p, "j1-today-1280");
    record("1 setup", "no page errors", errors.length === 0, { errors });
    await ctx.close();
  }
  const I = globalThis.I;

  // ============ Journey 2 — Normal phone follow-up ===========================
  {
    // The retailer of shop A said yes on their bill link (recorded grant).
    await db.query("INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at,captured_by,captured_at) VALUES($1,true,'retailer-link','ai-calls','1',now(),'retailer',now())", [shopA]);
    const { ctx, p, errors } = await page(390);
    await signIn(p, staff);
    // The default quiet hours (evening and night, Dhaka time) block calls;
    // when this runs inside them, the row must say so, with when to retry.
    const hour = await contactHour();
    if (hour >= 20 || hour < 9) {
      await p.goto(base + `/dashboard/queue?find=J-${TAG}-1`, { waitUntil: "networkidle" });
      const qText = await p.locator("main").innerText();
      record("2 phone", "inside default quiet hours the row is blocked with when to retry (or ready, if operator CALL_HOURS are open)", /Follow-up blocked[\s\S]*Try again:/.test(qText) || /Ready to call/.test(qText));
    }
    // The owner's calling hours for this workspace exclude the current hour.
    await db.query("INSERT INTO collection_policy_settings(distributor_id,max_attempts_7d,cooldown_hours,quiet_start_hour,quiet_end_hour,updated_by) VALUES($1,6,4,23,6,'journey') ON CONFLICT (distributor_id) DO UPDATE SET quiet_start_hour=23, quiet_end_hour=6",
      [D1]);
    // The narrowest window the schema allows is 23:00–06:00. Inside it no
    // call may be placed, so the call-only checks are skipped (and say so)
    // and conversations are recorded as ones the retailer started.
    const canCallNow = hour >= 6 && hour < 23;
    globalThis.canCallNow = canCallNow;
    if (!canCallNow) record("2 phone", "SKIPPED: call-only checks need 06:00–23:00 Dhaka (quiet hours now)", true, { skipped: true, hour });
    if (canCallNow) {
    await p.goto(base + `/dashboard/queue?find=J-${TAG}-1`, { waitUntil: "networkidle" });
    record("2 phone", "the queue row says why it is listed and that it is ready to call", /overdue by 12 days/.test(await p.locator("main").innerText()) && /Ready to call/.test(await p.locator("main").innerText()));
    await p.getByRole("link", { name: "Follow up", exact: true }).first().click();
    await p.waitForURL(/\/dashboard\/follow-up\/\d+/);
    const brief = await p.locator("section[aria-label='Before you contact them']").innerText();
    record("2 phone", "the brief shows phone, permission, the bill, last commitment and last follow-up", /Call permission/.test(brief) && /retailer said yes/.test(brief) && /৳12,000/.test(brief) && /Last promise/.test(brief) && /Last follow-up/.test(brief));
    const tel = await p.locator("a[href^='tel:']").first().getAttribute("href");
    record("2 phone", "Call retailer opens the phone's dialler with +880 — and DueMate claims nothing about the call", /^tel:\+8801\d{9}$/.test(tel ?? "") && /cannot see whether the call connects/.test(await p.locator("main").innerText()), { tel });
    await p.getByText("Conversation guide").click();
    const guide = await p.locator("details").filter({ hasText: "Conversation guide" }).innerText();
    const opening = guide.split(/if it is someone else/i)[0];
    record("2 phone", "the guide opens without disclosing the bill (Bangla + English)", /আসসালামু আলাইকুম/.test(opening) && /Am I speaking with the owner/.test(opening) && !/৳/.test(opening));
    await p.getByRole("radio", { name: /^No answer/ }).check();
    record("2 phone", "'No answer' asks for no identity and suggests trying tomorrow", (await p.getByRole("checkbox").count()) === 0 && Date.parse((await p.getByLabel("Follow-up date").inputValue()) + " UTC") === Date.parse(plus(1)), { boxes: await p.getByRole("checkbox").count(), date: await p.getByLabel("Follow-up date").inputValue() });
    const s1 = await save(p);
    const r1 = await q1("SELECT result, identity, review_on::text AS review_on FROM follow_up_reviews WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(1)]);
    record("2 phone", "no answer is recorded with the next date, identity not claimed", s1 === 201 && r1?.result === "missed" && r1.identity === "not_verified" && r1.review_on === plus(1));
    await p.getByRole("button", { name: "Record something else" }).click();
    await p.getByRole("radio", { name: /Spoke with the retailer/ }).check();
    await p.getByLabel("What came of it?").selectOption("nothing");
    await p.getByRole("button", { name: "Save", exact: true }).click();
    record("2 phone", "a conversation cannot be saved without confirming who was spoken with", /Confirm that you spoke with the owner/.test(await p.locator("p[role=alert]").innerText()));
    await p.getByRole("checkbox").check();
    const s2 = await save(p);
    const r2 = await q1("SELECT * FROM follow_up_reviews WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(1)]);
    record("2 phone", "the completed conversation is recorded as discussed, identity verified, initiated by us", s2 === 201 && r2.result === "discussed" && r2.identity === "verified" && r2.initiated_by === "us");
    record("2 phone", "nothing about money changed", Number((await state(I(1))).collectible) === 12000);
    await p.getByRole("button", { name: "Record something else" }).click();
    await p.getByRole("radio", { name: /call or come back later/ }).check();
    await p.getByLabel("Follow-up date").fill(plus(3));
    const s3 = await save(p);
    record("2 phone", "a callback request records its date", s3 === 201 && (await q1("SELECT review_on::text AS d FROM follow_up_reviews WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(1)])).d === plus(3));
    record("2 phone", "follow-up page fits 390px", await noOverflow(p));
    await shot(p, "j2-follow-up-call-390");
    }
    // Shop B has given no permission: no Call button, the reason is named.
    await p.goto(base + `/dashboard/follow-up/${I(4)}`, { waitUntil: "networkidle" });
    const bText = await p.locator("main").innerText();
    record("2 phone", "without permission there is no Call button and the reason is named", (await p.locator("a[href^='tel:']").count()) === 0 && /No call permission on record/.test(bText));
    const refused = await api(p, "/api/follow-up", "POST", { key: randomUUID(), invoiceId: I(4), version: Number((await state(I(4))).balance_version), result: "discussed", channel: "phone", identity: "verified" });
    record("2 phone", "the server refuses a call we started without permission", refused.status === 403);
    await p.getByRole("tab", { name: "They contacted us" }).click();
    await p.getByRole("radio", { name: /Spoke with the retailer/ }).check();
    await p.getByRole("checkbox").check();
    await p.getByLabel("What came of it?").selectOption("nothing");
    const s4 = await save(p);
    record("2 phone", "a conversation the retailer started is recorded without call permission", s4 === 201 && (await q1("SELECT initiated_by FROM follow_up_reviews WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(4)])).initiated_by === "retailer");
    await shot(p, "j2-follow-up-blocked-390");
    record("2 phone", "no page errors", errors.length === 0, { errors });
    await ctx.close();
  }

  // Night runs (23:00–06:00 Dhaka): the explicit policy row above blocks
  // retailer-link minting too, which journeys 3/4/6 need. Remove it so the
  // defaults apply (link minting is preparation, exempt from default quiet
  // hours); phone proposals below are recorded as retailer-started, the
  // same way journey 2 records night conversations.
  if (!globalThis.canCallNow) await db.query("DELETE FROM collection_policy_settings WHERE distributor_id=$1", [D1]);

  // ============ Journey 3 — Agreement ========================================
  {
    const { ctx, p } = await page(1280);
    await signIn(p, staff);
    await p.goto(base + `/dashboard/follow-up/${I(1)}`, { waitUntil: "networkidle" });
    if (!globalThis.canCallNow) await p.getByRole("tab", { name: "They contacted us" }).click();
    await p.getByRole("radio", { name: /Spoke with the retailer/ }).check();
    await p.getByRole("checkbox").check();
    await p.getByLabel("What came of it?").selectOption("agreed");
    await p.locator("input[name=amount]").fill("4000");
    await p.getByLabel("Pay by").fill(plus(6));
    const s = await save(p);
    const prop = await q1("SELECT * FROM commitment_proposals WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(1)]);
    record("3 agreement", "terms agreed on the phone become a proposal, not a commitment", s === 201 && prop?.status === "awaiting_retailer" && prop.retailer_said_yes === true &&
      Number((await q1("SELECT count(*)::int AS n FROM promises WHERE invoice_id=$1", [I(1)])).n) === 0);
    const notYet = await p.getByText(/It is not a commitment yet/).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
    record("3 agreement", "the page says plainly it is not a commitment yet", notYet);
    const dupKey = randomUUID();
    const v = Number((await state(I(2))).balance_version);
    const d1 = await api(p, "/api/follow-up", "POST", { key: dupKey, invoiceId: I(2), version: v, result: "proposed", channel: "phone", identity: "verified", amount: 2000, proposedDate: plus(4), ...(globalThis.canCallNow ? {} : { initiatedBy: "retailer" }) });
    const d2 = await api(p, "/api/follow-up", "POST", { key: dupKey, invoiceId: I(2), version: v, result: "proposed", channel: "phone", identity: "verified", amount: 2000, proposedDate: plus(4), ...(globalThis.canCallNow ? {} : { initiatedBy: "retailer" }) });
    record("3 agreement", "a duplicate submission records one proposal", d1.status === 201 && d2.status === 200 && d2.body?.duplicate === true &&
      Number((await q1("SELECT count(*)::int AS n FROM commitment_proposals WHERE invoice_id=$1", [I(2)])).n) === 1);
    const amend = await api(p, "/api/follow-up", "POST", { key: randomUUID(), invoiceId: I(2), version: v, result: "proposed", channel: "phone", identity: "verified", amount: 2500, proposedDate: plus(5), ...(globalThis.canCallNow ? {} : { initiatedBy: "retailer" }) });
    const props2 = (await db.query("SELECT amount,status FROM commitment_proposals WHERE invoice_id=$1 ORDER BY id", [I(2)])).rows;
    record("3 agreement", "amended terms replace the earlier proposal", amend.status === 201 && props2[0].status === "superseded" && props2[1].status === "awaiting_retailer" && props2[1].amount === 2500);
    await p.goto(base + `/dashboard/follow-up/${I(1)}`, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Make the retailer's review link" }).click();
    const link = await p.getByLabel("Retailer review link").inputValue();
    record("3 agreement", "staff make a private review link for the retailer", /\/retailer\/link\?token=/.test(link));
    await shot(p, "j3-proposal-link-1280");
    await ctx.close();
    const r = await openRetailer(link, 360);
    const rText = await r.p.locator("main").innerText();
    record("3 agreement", "the retailer sees the proposals, in Bangla, and that confirming is not paying", /আপনার উত্তরের অপেক্ষায়/.test(rText) && /মোট বাকি/.test(rText));
    await shot(r.p, "j3-retailer-review-360");
    const items = r.p.locator("section[aria-labelledby=ret-proposals] li");
    const j2 = items.filter({ hasText: `J-${TAG}-2` });
    const [dec] = await Promise.all([r.p.waitForResponse((x) => x.url().endsWith("/api/retailer/proposals")), j2.getByRole("button", { name: /না, এটা ঠিক না|No, this is not right/ }).click()]);
    await r.p.waitForTimeout(1200); await r.p.waitForLoadState("networkidle");
    record("3 agreement", "the retailer declines one — nothing else changes", dec.status() === 200 && Number((await q1("SELECT count(*)::int AS n FROM promises WHERE invoice_id=$1", [I(2)])).n) === 0);
    const j1 = r.p.locator("section[aria-labelledby=ret-proposals] li").filter({ hasText: `J-${TAG}-1` });
    const [conf] = await Promise.all([r.p.waitForResponse((x) => x.url().endsWith("/api/retailer/proposals")), j1.getByRole("button", { name: /হ্যাঁ, নিশ্চিত করছি|Yes, I confirm/ }).click()]);
    const promise = await q1("SELECT * FROM promises WHERE invoice_id=$1", [I(1)]);
    record("3 agreement", "the retailer confirms from their own session — the commitment is attributed to their link", conf.status() === 201 && promise?.status === "LOCKED" && promise.confirmation_source === "retailer-link" && promise.amount === 4000);
    record("3 agreement", "the commitment is not a payment", Number((await state(I(1))).allocated_total) === 0 && Number((await state(I(1))).collectible) === 12000);
    record("3 agreement", "retailer page fits 360px", await noOverflow(r.p));
    await r.ctx.close();
    // Expiry: a proposal nobody answered for 15 days cannot be confirmed.
    const s2 = await page(1280); await signIn(s2.p, staff);
    // Proposal terms are immutable (database guard), so the journey inserts
    // one that was recorded 15 days ago and never answered.
    const stale = await q1(`INSERT INTO commitment_proposals(distributor_id,shop_id,invoice_id,amount,promised_date,proposed_by,channel,recorded_by,balance_version,created_at)
      VALUES($1,$2,$3,1000,$4,'retailer','phone',$5,$6,now()-interval '15 days') RETURNING id`, [D1, shopA, I(2), plus(9), staff.id, Number((await state(I(2))).balance_version)]);
    const linkB = (await api(s2.p, "/api/retailer/links", "POST", { shopId: shopA })).body.link;
    await s2.ctx.close();
    const r2 = await openRetailer(linkB, 390);
    const late = await r2.p.evaluate(async (id) => {
      const t = document.cookie.split("; ").find((v) => v.startsWith("duemate_csrf="))?.split("=")[1] ?? "";
      const res = await fetch("/api/retailer/proposals", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(t) }, body: JSON.stringify({ proposalId: id, decision: "confirm" }) });
      return res.status;
    }, stale.id);
    record("3 agreement", "an expired proposal cannot be confirmed", late === 409 && (await q1("SELECT status FROM commitment_proposals WHERE id=$1", [stale.id])).status === "expired", { late });
    await r2.ctx.close();
    // In person, on staff's device: the retailer types the amount themselves.
    const v1 = await page(390); await signIn(v1.p, staff);
    // Night runs: staff-initiated outcomes (visit included) are refused in
    // quiet hours by policy, so record the same terms as a retailer who
    // came to the office — the in-person handover below is identical.
    await v1.p.goto(base + `/dashboard/follow-up/${I(4)}?mode=${globalThis.canCallNow ? "visit" : "inbound"}`, { waitUntil: "networkidle" });
    await v1.p.getByRole("radio", { name: /Spoke with the retailer/ }).check();
    if (!globalThis.canCallNow) await v1.p.locator("select[name=where]").selectOption("office");
    await v1.p.getByRole("checkbox").check();
    await v1.p.getByLabel("What came of it?").selectOption("proposed");
    await v1.p.locator("input[name=amount]").fill("1500");
    await v1.p.getByLabel("Pay by").fill(plus(7));
    record("3 agreement", globalThis.canCallNow
      ? "a visit needs no phone number or permission to record terms"
      : "at night the same terms record as a retailer who came to the office (quiet hours refuse staff-initiated outcomes)",
      (await save(v1.p)) === 201);
    await v1.p.getByRole("button", { name: "Let the retailer answer on this device" }).click();
    await v1.p.getByRole("button", { name: "I have handed the device to the retailer" }).click();
    await shot(v1.p, "j3-handover-390");
    await v1.p.getByLabel(/উত্তর দিতে টাকার অঙ্কটি লিখুন/).fill("1000");
    await v1.p.getByRole("button", { name: "আমি নিশ্চিত করছি" }).click();
    await v1.p.locator("[role=dialog] [role=alert]").waitFor();
    record("3 agreement", "a wrong amount typed in person does not confirm", Number((await q1("SELECT count(*)::int AS n FROM promises WHERE invoice_id=$1", [I(4)])).n) === 0);
    await v1.p.getByLabel(/উত্তর দিতে টাকার অঙ্কটি লিখুন/).fill("১৫০০");
    await Promise.all([v1.p.waitForResponse((x) => /\/api\/proposals\/\d+\/in-person/.test(x.url())), v1.p.getByRole("button", { name: "আমি নিশ্চিত করছি" }).click()]);
    const p4 = await q1("SELECT * FROM promises WHERE invoice_id=$1", [I(4)]);
    record("3 agreement", "typed amount (Bangla digits) confirms in person, recorded as staff-attested in person", p4?.status === "LOCKED" && p4.confirmation_source === "retailer-in-person" && p4.amount === 1500);
    const staffConfirm = await api(v1.p, `/api/proposals/${prop.id}`, "POST", { action: "confirm" });
    record("3 agreement", "staff cannot confirm a proposal by a click", staffConfirm.status === 403);
    await v1.ctx.close();
  }

  // ============ Journey 4 — Dispute ==========================================
  {
    const ow = await page(1280); await signIn(ow.p, owner);
    const link = (await api(ow.p, "/api/retailer/links", "POST", { shopId: shopB })).body.link;
    const r = await openRetailer(link, 390);
    const card = r.p.locator("main div").filter({ hasText: `J-${TAG}-3` }).filter({ has: r.p.getByRole("button", { name: /বিলে সমস্যা আছে/ }) }).last();
    await card.getByRole("button", { name: /বিলে সমস্যা আছে/ }).click();
    // v0.26.0: nothing is pre-chosen and nothing is sent without a review.
    // An accidental tap on "review" with an empty form opens no dispute.
    await card.getByRole("button", { name: /পাঠানোর আগে দেখে নিন|Review before sending/ }).click();
    const accidental = Number((await q1("SELECT count(*)::int AS n FROM disputes WHERE invoice_id=$1", [I(3)])).n);
    record("4 dispute", "an accidental tap opens no dispute (nothing pre-chosen, review required)", accidental === 0 && /বেছে নিন|Choose what is wrong/.test(await card.innerText()));
    await card.locator("select").first().selectOption("DAMAGED_OR_MISSING");
    await card.getByText(/শুধু কিছু অংশ|Only part of it/).click();
    await card.locator("input[inputmode=numeric]").last().fill("2500");
    await card.locator("input[maxlength='300']").fill("৩ কার্টন ভাঙা এসেছে");
    await card.getByRole("button", { name: /পাঠানোর আগে দেখে নিন|Review before sending/ }).click();
    const reviewText = await card.innerText();
    record("4 dispute", "the review shows bill, amount and reason before sending", reviewText.includes(`J-${TAG}-3`) && /৳2,500/.test(reviewText) && reviewText.includes("৩ কার্টন ভাঙা এসেছে"));
    await r.p.screenshot({ path: path.join(out, "4-dispute-review-390.png"), fullPage: false });
    const [dr] = await Promise.all([r.p.waitForResponse((x) => x.url().endsWith("/api/retailer/dispute")), card.getByRole("button", { name: /নিশ্চিত করে আপত্তি পাঠান|Confirm and send dispute/ }).click()]);
    const dispute = await q1("SELECT * FROM disputes WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(3)]);
    record("4 dispute", "the retailer raises a partial dispute (৳2,500 of ৳15,000) from their bill", dr.status() === 201 && dispute?.disputed_amount === 2500 && dispute.opened_by === "retailer", { status: dr.status() });
    const pos = await q1("SELECT collectible FROM invoice_financial_state WHERE id=$1", [I(3)]);
    record("4 dispute", "the bill is held: nothing on it may be asked for", Number(pos.collectible) === 0);
    await ow.p.goto(base + "/dashboard", { waitUntil: "networkidle" });
    await ow.p.getByText("Money position").waitFor({ state: "attached" });
    const t = await ow.p.locator("main").innerText();
    record("4 dispute", "Today shows ৳2,500 disputed and ৳12,500 on hold", t.includes("৳2,500") && t.includes("৳12,500"));
    await r.ctx.close();
    const st = await page(1280); await signIn(st.p, staff);
    record("4 dispute", "staff cannot decide a dispute", (await api(st.p, `/api/disputes/${dispute.id}`, "POST", { action: "decide", outcome: "upheld", reason: "Trying as staff member" })).status === 403);
    await st.ctx.close();
    record("4 dispute", "the owner assigns the accountant as reviewer", (await api(ow.p, `/api/disputes/${dispute.id}`, "POST", { action: "assign", userId: acct.id })).status === 200);
    await ow.ctx.close();
    const ac = await page(1280); await signIn(ac.p, acct);
    const note = await api(ac.p, "/api/adjustments", "POST", { invoiceId: I(3), category: "damaged", description: "3 cartons", amount: 2500, reason: "Delivery note confirms 3 cartons damaged", idempotencyKey: randomUUID(), submit: true });
    record("4 dispute", "the accountant prepares a credit note for the agreed part", note.status === 201 || note.status === 200, { status: note.status, body: note.body });
    const adjId = note.body?.id ?? note.body?.adjustmentId ?? (await q1("SELECT id FROM invoice_adjustments WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(3)])).id;
    await ac.p.goto(base + "/dashboard/disputes", { waitUntil: "networkidle" });
    const c2 = ac.p.locator(`article[aria-label="Dispute ${dispute.reference}"]`);
    await c2.getByLabel(/Partly right/).check();
    await c2.getByLabel(/Reason — the retailer will see this/).fill("Delivery note confirms 3 cartons damaged; corrected by credit note");
    // By its label: matching any <select> with an option of this value also
    // matched the reviewer list when a credit-note id equalled a user id,
    // silently reassigning the dispute.
    await c2.getByLabel("Credit note that corrects the balance").selectOption(String(adjId));
    await Promise.all([ac.p.waitForResponse((x) => x.url().endsWith(`/api/disputes/${dispute.id}`)), c2.getByRole("button", { name: "Record decision" }).click()]);
    const decision = await q1("SELECT * FROM dispute_decisions WHERE dispute_id=$1", [dispute.id]);
    record("4 dispute", "the assigned reviewer's decision is recorded with outcome, reason and the credit note", decision?.outcome === "partly_upheld" && decision.actor_id === acct.id && Number(decision.adjustment_id) === Number(adjId), { decision });
    record("4 dispute", "the decision itself moves no money", Number((await state(I(3))).credited_total) === 0);
    await shot(ac.p, "j4-dispute-decided-1280");
    await ac.ctx.close();
    const ow2 = await page(1280); await signIn(ow2.p, owner);
    const appr = await api(ow2.p, `/api/adjustments/${adjId}`, "POST", { action: "approve", note: "Checked the delivery note" });
    const s3 = await state(I(3));
    record("4 dispute", "the owner approves the credit note; only then the balance falls to ৳12,500", appr.status === 200 && Number(s3.credited_total) === 2500 && Number(s3.accounting_remainder) === 12500, { status: appr.status });
    const reopen = await api(ow2.p, "/api/disputes", "POST", { invoiceId: I(3), reason: "Retailer now says 4 cartons", category: "DAMAGED_OR_MISSING" });
    const latest = await q1("SELECT * FROM disputes WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [I(3)]);
    record("4 dispute", "reopening links the new case to the old one, whose decision stays", reopen.status === 201 && latest.reopens_id === dispute.id &&
      (await q1("SELECT outcome FROM dispute_decisions WHERE dispute_id=$1", [dispute.id])).outcome === "partly_upheld");
    await ow2.ctx.close();
  }

  // ============ Journey 5 — Payment ==========================================
  {
    const sf = await page(1280); await signIn(sf.p, staff);
    const id = I(2);
    const key = randomUUID();
    const [a, b] = await Promise.all([
      api(sf.p, "/api/payments/cash", "POST", { invoiceId: id, amount: 3000, idempotencyKey: key }),
      api(sf.p, "/api/payments/cash", "POST", { invoiceId: id, amount: 3000, idempotencyKey: key }),
    ]);
    const c = await api(sf.p, "/api/payments/cash", "POST", { invoiceId: id, amount: 3000, idempotencyKey: key });
    const n = (await q1("SELECT count(*)::int AS n FROM payments WHERE invoice_id=$1", [id])).n;
    record("5 payment", "a double-clicked and retried cash report is recorded once", [a.status, b.status, c.status].every((s) => s === 200) && n === 1, { a: a.status, b: b.status, c: c.status, n });
    record("5 payment", "reported cash is not counted", Number((await state(id)).allocated_total) === 0 && Number((await state(id)).pending_declarations) === 3000);
    record("5 payment", "staff cannot verify cash", (await api(sf.p, "/api/payments/cash/confirm", "POST", { paymentId: (await q1("SELECT id FROM payments WHERE invoice_id=$1", [id])).id })).status === 403);
    await sf.ctx.close();
    const ac = await page(1280); await signIn(ac.p, acct);
    record("5 payment", "the accountant cannot verify cash (owner only)", (await api(ac.p, "/api/payments/cash/confirm", "POST", { paymentId: (await q1("SELECT id FROM payments WHERE invoice_id=$1", [id])).id })).status === 403);
    await ac.ctx.close();
    const ow = await page(1280); await signIn(ow.p, owner);
    await ow.p.goto(base + "/dashboard/settlement#verify", { waitUntil: "networkidle" });
    record("5 payment", "the owner sees the cash waiting at the top of Payments", (await ow.p.locator("#verify").innerText()).includes("৳3,000"));
    const pid = (await q1("SELECT id FROM payments WHERE invoice_id=$1", [id])).id;
    const [c1, c2] = await Promise.all([api(ow.p, "/api/payments/cash/confirm", "POST", { paymentId: pid }), api(ow.p, "/api/payments/cash/confirm", "POST", { paymentId: pid })]);
    const s = await state(id);
    record("5 payment", "concurrent verification counts once; 8,000 − 3,000 = 5,000 remaining", [c1.status, c2.status].includes(200) && ![c1.status, c2.status].includes(500) && Number(s.allocated_total) === 3000 && Number(s.accounting_remainder) === 5000, { c1: c1.status, c2: c2.status });
    await ow.p.goto(base + `/dashboard/shops/${shopA}`, { waitUntil: "networkidle" });
    await ow.p.getByRole("tab", { name: /^Payments/ }).click();
    const prof = await ow.p.locator("main").innerText();
    record("5 payment", "the profile shows the verified payment and the new balance", /৳3,000[\s\S]{0,80}Verified/.test(prof) && prof.includes("৳17,000"), { payments: prof.slice(prof.indexOf("Payments"), prof.indexOf("Payments") + 200), has17: prof.includes("৳17,000") });
    await shot(ow.p, "j5-profile-after-payment-1280");
    await ow.ctx.close();
  }

  // ============ Journey 6 — Two-way commitment ===============================
  {
    const ow = await page(1280); await signIn(ow.p, owner);
    await ow.p.goto(base + `/dashboard/shops/${shopA}`, { waitUntil: "networkidle" });
    await ow.p.getByRole("tab", { name: /^Promises/ }).click();
    await ow.p.getByRole("button", { name: "Add something we will do" }).click();
    await ow.p.locator("select[name=kind]").selectOption("corrected_invoice");
    await ow.p.getByLabel("Do it by").fill(plus(2).split("-").reverse().join("/")); // typed as people type it: day/month/year
    await ow.p.locator("input[name=description]").fill("Send the corrected bill for J-1");
    await ow.p.locator("select[name=assignedTo]").selectOption(String(acct.id));
    await ow.p.getByRole("button", { name: "Save", exact: true }).click();
    await ow.p.getByText("Send the corrected bill for J-1").first().waitFor();
    const dc = await q1("SELECT * FROM distributor_commitments WHERE shop_id=$1 ORDER BY id DESC LIMIT 1", [shopA]);
    record("6 two-way", "the owner records what we promised, assigned to the accountant, visible to the retailer", dc?.assigned_to === acct.id && dc.status === "open" && dc.visible_to_retailer === true);
    // Night runs deleted the policy row (above), so the default link cap
    // (3 per 7 days) applies instead of the row's 6 — and this journey
    // mints its 4th link for shop A below. Clear the synthetic link
    // attempts to restore the same headroom the daytime row gives.
    if (!globalThis.canCallNow) await db.query(
      "DELETE FROM contact_events WHERE distributor_id=$1 AND event_type IN ('retailer_link','sr_retailer_link')", [D1]);
    // (Shop A: while any of a retailer's bills is disputed, the contact
    // policy refuses to send a new bill link — see KNOWN-LIMITATIONS.)
    const link = (await api(ow.p, "/api/retailer/links", "POST", { shopId: shopA })).body.link;
    const r = await openRetailer(link, 360);
    record("6 two-way", "the retailer sees it as open", /Send the corrected bill for J-1/.test(await r.p.locator("main").innerText()));
    await r.ctx.close();
    record("6 two-way", "cancelling needs a reason", (await api(ow.p, `/api/commitments/${dc.id}`, "POST", { action: "cancel" })).status === 400);
    await ow.ctx.close();
    const ac = await page(1280); await signIn(ac.p, acct);
    record("6 two-way", "the accountant marks it done", (await api(ac.p, `/api/commitments/${dc.id}`, "POST", { action: "done", note: "Sent by WhatsApp" })).status === 200);
    await ac.ctx.close();
    const ow2 = await page(1280); await signIn(ow2.p, owner);
    const link2 = (await api(ow2.p, "/api/retailer/links", "POST", { shopId: shopA })).body.link;
    await ow2.ctx.close();
    const r2 = await openRetailer(link2, 360);
    const rt = await r2.p.locator("main").innerText();
    record("6 two-way", "the retailer sees it as done", /Send the corrected bill for J-1/.test(rt) && /সম্পন্ন|Done/.test(rt));
    await shot(r2.p, "j6-retailer-commitments-360");
    await r2.ctx.close();
  }

  // ============ Journey 7 — Permissions ======================================
  {
    const o = await page(1280); await signIn(o.p, other);
    const did = (await q1("SELECT id FROM disputes WHERE invoice_id=$1 LIMIT 1", [I(3)])).id;
    const tries = await Promise.all([
      api(o.p, `/api/disputes/${did}`),
      api(o.p, "/api/commitments", "POST", { shopId: shopA, kind: "visit", description: "cross tenant", dueDate: plus(1) }),
      api(o.p, "/api/promises", "POST", { invoiceId: I(2), amount: 100, promisedDate: plus(2) }),
      api(o.p, "/api/proposals/" + (await q1("SELECT id FROM commitment_proposals WHERE invoice_id=$1 LIMIT 1", [I(1)])).id, "POST", { action: "withdraw" }),
      api(o.p, "/api/follow-up", "POST", { key: randomUUID(), invoiceId: I(1), version: 1, result: "missed", channel: "phone", identity: "not_verified", date: plus(1) }),
      api(o.p, `/api/shops/${shopA}/details`, "POST", { preferredContact: "phone" }),
      api(o.p, "/api/proposals/" + (await q1("SELECT id FROM commitment_proposals WHERE invoice_id=$1 LIMIT 1", [I(2)])).id + "/in-person", "POST", { decision: "decline" }),
    ]);
    record("7 permissions", "another workspace's owner is refused on every object (404)", tries.every((t) => t.status === 404), { statuses: tries.map((t) => t.status) });
    await o.p.goto(base + `/dashboard/shops/${shopA}`);
    record("7 permissions", "another workspace cannot open the retailer profile", !(await o.p.locator("body").innerText()).includes(`Rahman Store ${tag}`));
    await o.p.goto(base + `/dashboard/follow-up/${I(1)}`);
    record("7 permissions", "another workspace cannot open the follow-up page", !(await o.p.locator("body").innerText()).includes(`Rahman Store ${tag}`));
    await o.ctx.close();
    const s = await page(360); await signIn(s.p, sr);
    const srTries = await Promise.all([api(s.p, "/api/ageing"), api(s.p, "/api/commitments"), api(s.p, "/api/proposals"), api(s.p, "/api/follow-up", "POST", {})]);
    record("7 permissions", "an SR is refused by the staff APIs", srTries.every((t) => t.status === 403), { statuses: srTries.map((t) => t.status) });
    const leak = await s.p.request.get(base + `/dashboard/follow-up/${I(1)}`, { maxRedirects: 0 });
    record("7 permissions", "an SR gets no follow-up data in the redirect body", leak.status() === 307 && !(await leak.text()).includes(`Rahman Store ${tag}`));
    await s.ctx.close();
    const st = await page(1280); await signIn(st.p, staff);
    const stTries = await Promise.all([
      api(st.p, `/api/shops/${shopA}/details`, "POST", { name: "Renamed by staff" }),
      api(st.p, "/api/workspace/details", "POST", { name: "Staff rename" }),
      api(st.p, `/api/adjustments/${(await q1("SELECT id FROM invoice_adjustments WHERE invoice_id=$1 LIMIT 1", [I(3)])).id}`, "POST", { action: "approve", note: "x" }),
    ]);
    record("7 permissions", "staff cannot rename a retailer, change business details or approve a credit note", stTries.every((t) => t.status === 403), { statuses: stTries.map((t) => t.status) });
    await st.p.goto(base + "/dashboard/settings", { waitUntil: "networkidle" });
    const stNav = await st.p.locator("nav[aria-label=Main]").innerText({ timeout: 5000 }).catch(() => "");
    const stMain = await st.p.locator("main").innerText({ timeout: 5000 }).catch(() => "");
    record("7 permissions", "staff do not see Settings in the navigation, and the page refuses them", stNav.includes("Today") && !stNav.includes("Settings") && /Only the owner/.test(stMain), { url: st.p.url(), stNav: stNav.slice(0, 120), stMain: stMain.slice(0, 160) });
    await st.ctx.close();
    const ac = await page(1280); await signIn(ac.p, acct);
    await ac.p.goto(base + "/dashboard", { waitUntil: "networkidle" });
    const nav = await ac.p.locator("nav[aria-label=Main]").innerText();
    record("7 permissions", "the accountant sees Money but not Settings", nav.includes("Money") && !nav.includes("Settings"));
    await ac.ctx.close();
  }

  // ============ Journey 8 — Mobile ===========================================
  for (const width of [360, 390]) {
    const m = await page(width, 780); await signIn(m.p, owner);
    for (const route of ["/dashboard", "/dashboard/retailers", "/dashboard/queue", `/dashboard/follow-up/${I(2)}`, `/dashboard/shops/${shopA}`,
      "/dashboard/promises", "/dashboard/disputes", "/dashboard/settlement", "/dashboard/settings", "/dashboard/add-records"]) {
      await m.p.goto(base + route, { waitUntil: "networkidle" });
      record("8 mobile", `owner ${route} fits ${width}px`, await noOverflow(m.p));
    }
    await m.p.goto(base + `/dashboard/follow-up/${I(2)}`, { waitUntil: "networkidle" });
    const call = m.p.locator("a[href^='tel:']");
    if (await call.count()) {
      record("8 mobile", `the Call button is reachable and at least 44px tall at ${width}px`, ((await call.boundingBox())?.height ?? 0) >= 44);
    } else {
      // Shop A was contacted many times this week by the journeys above, so
      // the weekly limit blocks another call: the reason must be visible.
      const why = (await m.p.locator("[role=note]").allInnerTexts()).join(" | ");
      record("8 mobile", `when calling is blocked the reason is visible at ${width}px`, /Follow-up blocked|No call permission|Not now/.test(why), { why: why.slice(0, 120) });
    }
    await m.p.getByRole("tab", { name: "Shop visit" }).click();
    await m.p.getByRole("radio", { name: /not at the shop/ }).check();
    const saveBox = await m.p.getByRole("button", { name: "Save", exact: true }).boundingBox();
    record("8 mobile", `the visit outcome and Save are reachable at ${width}px`, !!saveBox && saveBox.x >= 0 && saveBox.x + saveBox.width <= width && saveBox.height >= 40);
    await m.p.goto(base + "/dashboard", { waitUntil: "networkidle" });
    const nav = m.p.locator("nav[aria-label=Main]");
    record("8 mobile", `all six destinations are reachable at ${width}px`, (await nav.locator("a").count()) === 6);
    await shot(m.p, `j8-today-${width}`);
    await m.p.goto(base + `/dashboard/follow-up/${I(2)}`, { waitUntil: "networkidle" });
    await shot(m.p, `j8-follow-up-${width}`);
    await m.ctx.close();
  }

  // ============ Journey 9 — the 13 reported defects (v0.26.0) =================
  {
    // Fixtures written directly where the state is legacy (current code
    // refuses to create it) — that is exactly what the fixes must handle.
    const mkShop = async (name, phone) => (await q1("INSERT INTO shops(distributor_id,name,phone) VALUES($1,$2,$3) RETURNING id", [D1, `${name} ${tag}`, phone])).id;
    const mkInv = async (shop, n, amount, due) => (await q1("INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date,status) VALUES($1,$2,$3,$4,$5,'OPEN') RETURNING id", [shop, D1, `${n}-${TAG}`, amount, due])).id;
    const opted = await mkShop("Opted Out Store", "01719990001");
    await mkInv(opted, "J9-OPT", 4000, plus(-12));
    await db.query("INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at,captured_by,captured_at,withdrawn_at) VALUES($1,false,'retailer-link','ai-calls',NULL,NULL,'retailer',now(),now())", [opted]);
    const legacy = await mkShop("Legacy Phone Store", "abc");
    await mkInv(legacy, "J9-ABC", 2500, plus(-9));
    const tiny = await mkInv(legacy, "J9-300", 300, plus(-3));
    await db.query("INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched,environment) VALUES($1,$2,9999,'CASH','legacy entry',false,'operational')", [tiny, legacy]);
    const bk = await mkShop("Bkash Pending Store", "01719990003");
    const invBk = await mkInv(bk, "J9-BK", 6000, plus(-4));
    await db.query("INSERT INTO payment_attempts(invoice_id,amount,bkash_payment_id,status,reserved_until,idempotency_key,environment) VALUES($1,2000,$2,'pending_verification',now()+interval '20 minutes',$3,'sandbox')", [invBk, `TR-${tag}`, `j9-${tag}`]);
    await db.query("INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched,environment) VALUES(NULL,$1,1500,'CASH','counter cash',true,'operational')", [bk]);

    const ow = await page(1280); await signIn(ow.p, owner);
    // 2 — opt-out: page, list, queue and API agree.
    await ow.p.goto(base + `/dashboard/shops/${opted}`, { waitUntil: "networkidle" });
    await ow.p.getByRole("tab", { name: /^Contact/ }).click();
    let t = await ow.p.locator("main").innerText();
    const followDisabled = await ow.p.locator('span[role=link][aria-disabled=true]', { hasText: "Follow up" }).count();
    record("9 defects", "2: opted-out shop shows the restriction and disables Follow up / Record a visit / bill link", /Asked not to be contacted/.test(t) && followDisabled === 1 && /The link cannot be made or sent/.test(t));
    await shot(ow.p, "j9-shop-opted-out-1280");
    record("9 defects", "2: the server refuses a bill link for an opted-out retailer", (await api(ow.p, "/api/retailer/links", "POST", { shopId: opted })).status === 409);
    await ow.p.goto(base + `/dashboard/retailers?show=nocontact`, { waitUntil: "networkidle" });
    record("9 defects", "2: Retailers lists them under Do not contact", (await ow.p.locator("main").innerText()).includes(`Opted Out Store ${tag}`));
    await ow.p.goto(base + `/dashboard/queue`, { waitUntil: "networkidle" });
    await ow.p.getByRole("link", { name: /All unpaid bills/ }).click(); // one list is open at a time
    t = await ow.p.locator("main").innerText();
    // v0.27.0: the group headings are sentence case now (no CSS uppercase), and
    // the summary tiles above the list use the same words — so read the list
    // itself (the container of the group <h2> headings), not the whole page.
    const list = await ow.p.evaluate(() => {
      const h = [...document.querySelectorAll("main h2")].find((e) => /^Do not ask/.test(e.textContent ?? ""));
      return h?.parentElement?.parentElement?.innerText ?? "";
    });
    const doNotAsk = list.indexOf("Do not ask"), optedAt = list.indexOf(`Opted Out Store ${tag}`);
    record("9 defects", "2/12: the queue flags them and lists them in the Do not ask group, after every bill to follow up", doNotAsk > -1 && optedAt > doNotAsk && /Asked not to be contacted/.test(t));
    const nowAt = list.indexOf("Follow up now"), waitAt = list.indexOf("Waiting — nothing to ask yet");
    record("9 defects", "12: groups appear in the stated order (now → waiting → do not ask)", nowAt > -1 && waitAt > nowAt && doNotAsk > waitAt);
    await shot(ow.p, "j9-queue-1280");
    // 8 — invalid phone: flagged, calls refused, a correction restores it without an opt-out.
    await ow.p.goto(base + `/dashboard/shops/${legacy}`, { waitUntil: "networkidle" });
    t = await ow.p.locator("main").innerText();
    record("9 defects", "8: 'abc' is shown as an invalid phone with a correction path", /Invalid phone number/.test(t) && /Correct the number/.test(t));
    const fix = await api(ow.p, "/api/shops", "PATCH", { shopId: legacy, phone: "01719990002", previousPhone: "abc", reason: "Corrected a legacy entry (journey)" });
    const perm = await q1("SELECT channel FROM shop_permissions WHERE shop_id=$1", [legacy]);
    await ow.p.reload({ waitUntil: "networkidle" });
    t = await ow.p.locator("main").innerText();
    record("9 defects", "8: correcting the number clears the flag and does not mark the retailer as opted out", fix.status === 200 && !/Invalid phone number/.test(t) && !/Asked not to be contacted/.test(t) && (!perm || perm.channel !== "retailer-link"), { fix: fix.status });
    // 7 — the 9,999 legacy entry and unallocated cash.
    await ow.p.goto(base + `/dashboard/evidence?invoice=${encodeURIComponent(`J9-300-${TAG}`)}`, { waitUntil: "networkidle" });
    t = await ow.p.locator("main").innerText();
    record("9 defects", "7: the evidence timeline flags ৳9,999 on a ৳300 invoice as needing review, never as allocated", /Needs review/.test(t) && /larger than the invoice, needs review/.test(t) && /Payment 1 of 1/.test(t));
    await shot(ow.p, "j9-evidence-9999-1280");
    await ow.p.goto(base + `/dashboard/settlement`, { waitUntil: "networkidle" });
    t = await ow.p.locator("#verify").innerText();
    record("9 defects", "7: Payments flags the over-bill entry and does not offer a confirmation that must fail", /Larger than what the bill still owes/.test(t) && /Cannot confirm — larger than the bill/.test(t));
    // 5 + 7 — bKash pending and unallocated cash on the shop page.
    await ow.p.goto(base + `/dashboard/shops/${bk}`, { waitUntil: "networkidle" });
    await ow.p.getByRole("tab", { name: /^Payments/ }).click();
    t = await ow.p.locator("main").innerText();
    record("9 defects", "5: the pending bKash attempt is visible, labelled not paid, and not counted", /Pending — not paid yet/.test(t) && /Started is not paid/.test(t) && /৳6,000/.test(t));
    record("9 defects", "5: the next step does not say 'nothing pending' while a bKash payment is in progress", !/This shop has a late bill/.test(t) && /bKash payment is in progress/.test(t));
    record("9 defects", "7: confirmed cash with no bill is shown as unallocated", /Confirmed cash not yet on a bill/i.test(t) && /৳1,500 unallocated/.test(t));
    await shot(ow.p, "j9-shop-bkash-1280");
    // 9 — copy link confirmation (inside contact hours; the server's window is open for journeys).
    await ow.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await ow.p.getByRole("tab", { name: /^Contact/ }).click();
    await ow.p.getByRole("button", { name: "Copy link" }).click();
    await ow.p.getByText(/Copied the bill link for/).waitFor({ timeout: 10000 }).catch(() => {});
    t = await ow.p.locator("main").innerText();
    const box = await ow.p.locator("input[aria-label=\"Bill link\"]").inputValue().catch(() => "");
    // Headless Chrome may refuse the clipboard; either way the panel must say
    // what really happened and show the exact link (never a false "copied").
    const copiedOk = /Copied the bill link for Bkash Pending Store/.test(t), copiedFail = /Not copied — copy it by hand/.test(t);
    record("9 defects", `9: Copy link reports the real outcome (${copiedOk ? "copied" : copiedFail ? "clipboard refused" : "none"}) and shows the exact link`, (copiedOk || copiedFail) && !(copiedOk && copiedFail) && /\/retailer\/link\?token=/.test(box), { box: box.slice(0, 40) });
    await ow.p.screenshot({ path: path.join(out, "j9-copy-link-1280.png"), fullPage: false });
    // 10 — close-out reversed dates.
    await ow.p.goto(base + `/dashboard/close-out?from=${plus(-1)}&to=${plus(-10)}`, { waitUntil: "networkidle" });
    t = await ow.p.locator("main").innerText();
    record("9 defects", "10: a reversed close-out period is refused with no summary or download", /after the end date/.test(t) && /No summary or export was produced/.test(t) && (await ow.p.getByRole("link", { name: /CSV/ }).count()) === 0);
    // 6 + 13 — Settings: contact hours and AI status; Practice agrees.
    await ow.p.goto(base + `/dashboard/settings`, { waitUntil: "networkidle" });
    t = await ow.p.locator("main").innerText();
    const aiSettings = /AI assistance\s*(Not connected|Connected, not tested|Authentication failed|Needs attention|Active)/.exec(t)?.[1];
    record("9 defects", "6: Settings shows the contact hours the server enforces", /Contact hours\s*(Open|Closed) now\s*\S/.test(t));
    await ow.p.goto(base + `/dashboard/practice`, { waitUntil: "networkidle" });
    t = await ow.p.locator("main").innerText();
    const aiPractice = /AI assistance:\s*(Not connected|Connected, not tested|Authentication failed|Needs attention|Active)/.exec(t)?.[1];
    record("9 defects", "13: Settings and Practice show the same AI state", !!aiSettings && aiSettings === aiPractice, { aiSettings, aiPractice });
    // 6 — the owner's window governs links: set 09:00–19:00 and check the server agrees with the clock.
    const set = await api(ow.p, "/api/workspace/contact-rules", "POST", { openHour: 9, closeHour: 19 });
    const h = await contactHour();
    const shouldBeOpen = h >= 9 && h < 19;
    const lk = await api(ow.p, "/api/retailer/links", "POST", { shopId: bk });
    record("9 defects", `6: with 09:00–19:00 set, a bill link at ${h}:xx Dhaka is ${shouldBeOpen ? "allowed" : "refused"}`, set.status === 200 && (shouldBeOpen ? lk.status === 200 : lk.status === 409 && /contact hours/.test(JSON.stringify(lk.body))), { link: lk.status });
    await db.query("DELETE FROM collection_policy_settings WHERE distributor_id=$1", [D1]);
    record("9 defects", "no page errors", ow.errors.length === 0, { errors: ow.errors });
    await ow.ctx.close();
  }
} catch (e) {
  record("runner", "journey script completed", false, { error: String(e?.stack ?? e).slice(0, 800) });
} finally {
  await browser.close();
  await db.end();
  const failed = results.filter((r) => !r.ok).length;
  writeFileSync(path.join(out, "journeys.json"), JSON.stringify({ ranAt: new Date().toISOString(), base, total: results.length, failed, results }, null, 1));
  console.log(`${results.length} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
