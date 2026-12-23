// SUPERSEDED (v0.25.0): these are the v0.24.0 journeys; v0.25.0 renamed the
// destinations and follow-up flow, so selectors/copy here abort on current
// UI. Use scripts/journeys-0250.mjs. Kept for history, not deleted.
// v0.24.0 — the brief's seven end-to-end browser journeys, against a
// production build and a DISPOSABLE database whose name ends in _demo.
//
//   DATABASE_URL=postgres://…/duemate_j_demo BASE=http://localhost:3450 \
//   node scripts/journeys-0240.mjs
//
// It creates its own synthetic workspaces (names say "synthetic"), drives
// a real Chrome through the UI for each journey, and checks every
// financial and consent effect in the database. Results and screenshots go
// to docs/evidence/journeys/. Nothing leaves the machine: the browser is
// blocked from every origin but BASE.
import { chromium } from "playwright-core";
import pg from "pg";
import { randomBytes, scryptSync, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";

const base = process.env.BASE ?? "http://localhost:3450";
const url = process.env.DATABASE_URL ?? "";
if (!/_demo$/.test(new URL(url).pathname)) throw new Error("refusing: use a disposable database whose name ends in _demo");
const out = path.join(process.cwd(), "docs", "evidence", "journeys");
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

// ---- synthetic fixtures ------------------------------------------------------
const hash = (p) => { const s = randomBytes(16); return s.toString("hex") + ":" + scryptSync(p, s, 64).toString("hex"); };
const tag = randomUUID().slice(0, 6);
const D1 = (await q1("INSERT INTO distributors(name) VALUES($1) RETURNING id", [`Journey Traders ${tag} (synthetic)`])).id;
const D2 = (await q1("INSERT INTO distributors(name) VALUES($1) RETURNING id", [`Other Traders ${tag} (synthetic)`])).id;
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

try {
  // ============ Journey 1 — Distributor =====================================
  {
    const { ctx, p, errors } = await page(1280);
    record("1 distributor", "owner signs in", (await signIn(p, owner)) === 200);
    const s1 = await api(p, "/api/shops", "POST", { name: `Rahman Store ${tag}`, phone: "01711" + String(Date.now()).slice(-6), weeklyCap: 60000 });
    const s2 = await api(p, "/api/shops", "POST", { name: `Karim Traders ${tag}`, phone: "01811" + String(Date.now()).slice(-6), weeklyCap: 60000 });
    record("1 distributor", "adds two retailers", s1.status === 201 && s2.status === 201, { s1: s1.status, s2: s2.status });
    const shopA = s1.body.id ?? s1.body.shopId, shopB = s2.body.id ?? s2.body.shopId;
    await q1("INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at) VALUES($1,true,'retailer-link','ai-calls','1',now()) ON CONFLICT (shop_id) DO NOTHING", [shopA]);
    // Import invoices through the Add Records panel (Bangla headings, any order).
    await p.goto(base + "/dashboard/add-records", { waitUntil: "networkidle" });
    const csv = `দোকানের নাম,মেমো নং,টাকা,বকেয়ার তারিখ\r\nRahman Store ${tag},J-${tag}-1,12000,${plus(-12)}\r\nRahman Store ${tag},J-${tag}-2,8000,${plus(5)}\r\nKarim Traders ${tag},J-${tag}-3,15000,${plus(-3)}\r\n`;
    await p.locator("input[type=file]").first().setInputFiles({ name: "daily.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await p.waitForTimeout(600);
    const [imp] = await Promise.all([p.waitForResponse((r) => r.url().includes("/api/import/confirm")), p.getByRole("button", { name: /Confirm — save to the ledger/ }).click()]);
    const impBody = await imp.json().catch(() => ({}));
    record("1 distributor", "imports 3 invoices from a CSV with Bangla headings", imp.status() === 200 && Number(impBody.created) === 3, { status: imp.status(), created: impBody.created });
    const [again] = await Promise.all([p.waitForResponse((r) => r.url().includes("/api/import/confirm")), (async () => {
      await p.locator("input[type=file]").first().setInputFiles({ name: "daily.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await p.waitForTimeout(600); await p.getByRole("button", { name: /Confirm — save to the ledger/ }).click(); })()]);
    record("1 distributor", "re-importing the same file creates no duplicates", again.status() === 409, { status: again.status() });
    // Imported invoice numbers are stored upper-case; key them both ways.
    const inv = Object.fromEntries((await db.query("SELECT number,id FROM invoices WHERE distributor_id=$1", [D1])).rows
      .flatMap((r) => [[r.number, r.id], [r.number.replace(/^J-([0-9A-F]+)-/, (_m, t) => `J-${t.toLowerCase()}-`), r.id]]));
    // Ledger → retailer profile.
    await p.goto(base + "/dashboard/ledger", { waitUntil: "networkidle" });
    await p.getByText(`Rahman Store ${tag}`).first().click();
    await p.getByRole("link", { name: /Open retailer profile/ }).click();
    await p.waitForURL(/\/dashboard\/shops\/\d+/);
    const profileText = await p.locator("main").innerText();
    record("1 distributor", "ledger opens the retailer profile with money split by certainty", /Outstanding \(undisputed\)/.test(profileText) && /Reported, not verified/.test(profileText) && /What happened, newest first/.test(profileText));
    // Assign a follow-up: our own commitment to the retailer.
    await p.getByRole("button", { name: "Add something we will do" }).click();
    await p.locator("select[name=kind]").selectOption("statement");
    await p.locator("input[name=dueDate]").fill(plus(2));
    await p.locator("input[name=description]").fill("Send the November statement");
    await p.locator("select[name=assignedTo]").selectOption(String(acct.id));
    await p.getByRole("button", { name: "Save", exact: true }).click();
    await p.getByText("Send the November statement").first().waitFor();
    const dc = await q1("SELECT * FROM distributor_commitments WHERE shop_id=$1", [shopA]);
    record("1 distributor", "assigns a follow-up (distributor commitment) to the accountant", dc?.assigned_to === acct.id && dc.status === "open");
    await shot(p, "j1-retailer-profile-1280");
    // Verified payment: staff-recorded cash counts only after the owner confirms.
    const cash = await api(p, "/api/payments/cash", "POST", { invoiceId: inv[`J-${tag}-1`], amount: 5000, idempotencyKey: randomUUID() });
    const before = await state(inv[`J-${tag}-1`]);
    record("1 distributor", "recorded cash is pending, not collected", cash.status === 200 && Number(before.allocated_total) === 0 && Number(before.pending_declarations) === 5000, { status: cash.status });
    const pay = await q1("SELECT id FROM payments WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [inv[`J-${tag}-1`]]);
    const conf = await api(p, "/api/payments/cash/confirm", "POST", { paymentId: pay.id });
    const after = await state(inv[`J-${tag}-1`]);
    record("1 distributor", "owner verifies the payment; balance falls by exactly 5,000", conf.status === 200 && Number(after.allocated_total) === 5000 && Number(after.collectible) === 7000, { status: conf.status });
    // Reports: ageing total equals the ledger.
    await p.goto(base + "/dashboard/ageing", { waitUntil: "networkidle" });
    const ageing = await api(p, "/api/ageing");
    const totalOutstanding = ageing.body.summary.reduce((a, r) => a + Number(r.outstanding), 0);
    const ledger = await q1("SELECT sum(collectible)::int AS n FROM invoice_financial_state f JOIN invoices i ON i.id=f.id WHERE i.distributor_id=$1 AND f.status='OPEN'", [D1]);
    record("1 distributor", "ageing report equals the ledger's outstanding total", totalOutstanding === ledger.n, { totalOutstanding, ledger: ledger.n });
    await shot(p, "j1-ageing-1280");
    record("1 distributor", "no page errors", errors.length === 0, { errors });
    await ctx.close();
    globalThis.J = { shopA, shopB, inv };
  }
  const { shopA, shopB, inv } = globalThis.J;

  // ============ Journey 2 — Field representative / staff follow-up ==========
  {
    // SR on a phone: their route only.
    const route = await q1("INSERT INTO routes(distributor_id,name,sr_user_id) VALUES($1,$2,$3) RETURNING id", [D1, `Route ${tag}`, sr.id]);
    await db.query("UPDATE shops SET route_id=$1 WHERE id=$2", [route.id, shopA]);
    const { ctx, p } = await page(360, 780);
    await signIn(p, sr);
    await p.goto(base + "/dashboard", { waitUntil: "networkidle" });
    record("2 field", "SR lands in the field workspace", new URL(p.url()).pathname === "/sr");
    const text = await p.locator("main").innerText();
    record("2 field", "SR sees only the shop on their route", text.includes(`Rahman Store ${tag}`) && !text.includes(`Karim Traders ${tag}`));
    await p.locator("section[aria-label] button[aria-expanded]").first().click();
    await p.getByRole("button", { name: "Record visit" }).click();
    await p.getByLabel("What happened").selectOption("proposed_date");
    await p.getByLabel("Amount the retailer said (৳)").fill("3000");
    await p.getByLabel("Date the retailer said").fill(plus(4));
    const [v] = await Promise.all([p.waitForResponse((r) => r.url().includes("/api/sr/visits")), p.getByRole("button", { name: "Save visit" }).click()]);
    record("2 field", "SR records the visit as staff-entered (no commitment)", v.status() === 201 &&
      Number((await q1("SELECT count(*)::int AS n FROM promises WHERE invoice_id=ANY($1::int[])", [[inv[`J-${tag}-1`], inv[`J-${tag}-2`]]])).n) === 0);
    record("2 field", "SR workspace fits 360px", await noOverflow(p));
    await shot(p, "j2-sr-360");
    await ctx.close();
    // Staff with the Call Companion: phone handoff, identity first, proposal.
    const s = await page(390, 900);
    await signIn(s.p, staff);
    await s.p.goto(base + `/dashboard/queue?find=J-${tag.toUpperCase()}-1`, { waitUntil: "networkidle" });
    await s.p.locator("summary").filter({ hasText: "Call companion" }).first().press("Enter");
    const before = await s.p.locator("details[open]").first().innerText();
    await s.p.getByRole("button", { name: "On my phone" }).click();
    const tel = await s.p.locator("a[href^='tel:']").first().getAttribute("href");
    record("2 field", "phone handoff is a tel: link to the device dialler, with no claim of call tracking", /^tel:\+?8801/.test(tel ?? "") && /cannot see whether it connects/.test(await s.p.locator("details[open]").first().innerText()), { tel });
    record("2 field", "no balance script before identity is confirmed", !/বাকি আছে/.test(before));
    await s.p.getByLabel("Could not confirm who it is").check();
    const blocked = await s.p.locator("details[open] select").first().locator("option").allInnerTexts();
    record("2 field", "unverified identity offers no account outcomes", !blocked.some((o) => /proposed|Terms discussed|Payment reported|Dispute raised/.test(o)), { blocked });
    await s.p.getByLabel("Owner or authorised person — confirmed").check();
    await s.p.getByLabel("Yes", { exact: true }).check();
    const disclosed = await s.p.locator("details[open]").first().innerText();
    record("2 field", "after identity and consent to talk, the bill and balance appear", /বাকি আছে/.test(disclosed));
    await s.p.locator("details[open] select").first().selectOption("accepted");
    await s.p.locator("details[open] input[name=amount]").fill("4000");
    await s.p.locator("details[open] input[name=proposedDate]").fill(plus(6));
    const [fu] = await Promise.all([s.p.waitForResponse((r) => r.url().endsWith("/api/follow-up")), s.p.getByRole("button", { name: "Save outcome" }).click()]);
    const prop = await q1("SELECT * FROM commitment_proposals WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [inv[`J-${tag}-1`]]);
    record("2 field", "\"retailer said yes\" is saved as a proposal awaiting the retailer, not a commitment",
      fu.status() === 201 && prop?.status === "awaiting_retailer" && prop.retailer_said_yes === true &&
      Number((await q1("SELECT count(*)::int AS n FROM promises WHERE invoice_id=$1", [inv[`J-${tag}-1`]])).n) === 0, { status: fu.status() });
    record("2 field", "Call Companion fits 390px", await noOverflow(s.p));
    await shot(s.p, "j2-call-companion-390");
    await s.ctx.close();
  }

  // ============ Journey 3 — Retailer agreement ===============================
  {
    const staffPage = await page(1280);
    await signIn(staffPage.p, owner);
    const second = await api(staffPage.p, "/api/promises", "POST", { invoiceId: inv[`J-${tag}-2`], amount: 2000, promisedDate: plus(3), idempotencyKey: randomUUID() });
    record("3 retailer", "a dashboard proposal is recorded as awaiting the retailer", second.status === 201 && second.body.state === "awaiting_retailer");
    const link = await api(staffPage.p, "/api/retailer/links", "POST", { shopId: shopA });
    await staffPage.ctx.close();
    const r = await page(360, 800);
    await r.p.goto(link.body.link, { waitUntil: "networkidle" });
    await r.p.getByRole("button", { name: /Open your bills/ }).click();
    await r.p.waitForURL(/\/retailer$/);
    const rText = await r.p.locator("main").innerText();
    record("3 retailer", "the retailer sees proposals waiting for their answer, in Bangla", /আপনার উত্তরের অপেক্ষায়/.test(rText) || /Waiting for your answer/.test(rText));
    record("3 retailer", "the retailer sees what the distributor will do", /পরিবেশক আপনাকে যা করবেন বলেছেন|What your distributor will do/.test(rText));
    await shot(r.p, "j3-retailer-proposals-360");
    const items = r.p.locator("section[aria-labelledby=ret-proposals] li");
    record("3 retailer", "both proposals are listed", (await items.count()) === 2, { count: await items.count() });
    // Decline the J-2 proposal, confirm the J-1 proposal.
    const j2 = items.filter({ hasText: `J-${tag.toUpperCase()}-2` });
    const [dec] = await Promise.all([r.p.waitForResponse((x) => x.url().endsWith("/api/retailer/proposals")), j2.getByRole("button", { name: /না, এটা ঠিক না|No, this is not right/ }).click()]);
    await r.p.waitForTimeout(1500); await r.p.waitForLoadState("networkidle");
    record("3 retailer", "declining creates no agreement", dec.status() === 200 && Number((await q1("SELECT count(*)::int AS n FROM promises WHERE invoice_id=$1", [inv[`J-${tag}-2`]])).n) === 0);
    const j1 = r.p.locator("section[aria-labelledby=ret-proposals] li").filter({ hasText: `J-${tag.toUpperCase()}-1` });
    const [conf] = await Promise.all([r.p.waitForResponse((x) => x.url().endsWith("/api/retailer/proposals")), j1.getByRole("button", { name: /হ্যাঁ, নিশ্চিত করছি|Yes, I confirm/ }).click()]);
    const promise = await q1("SELECT * FROM promises WHERE invoice_id=$1", [inv[`J-${tag}-1`]]);
    record("3 retailer", "confirming creates the commitment, attributed to the retailer's link", conf.status() === 201 && promise?.status === "LOCKED" && promise.confirmation_source === "retailer-link" && promise.amount === 4000);
    const st = await state(inv[`J-${tag}-1`]);
    record("3 retailer", "the commitment is not a payment", Number(st.allocated_total) === 5000 && Number(st.collectible) === 7000);
    record("3 retailer", "retailer page fits 360px", await noOverflow(r.p));
    await r.ctx.close();
  }

  // ============ Journey 4 — Dispute ==========================================
  {
    const ownerPage = await page(1280);
    await signIn(ownerPage.p, owner);
    const link = await api(ownerPage.p, "/api/retailer/links", "POST", { shopId: shopB });
    const r = await page(390, 900);
    await r.p.goto(link.body.link, { waitUntil: "networkidle" });
    await r.p.getByRole("button", { name: /Open your bills/ }).click();
    await r.p.waitForURL(/\/retailer$/);
    const card = r.p.locator("main").locator("div").filter({ hasText: `J-${tag.toUpperCase()}-3` }).filter({ has: r.p.locator("select") }).last();
    await card.locator("select").first().selectOption("DAMAGED_OR_MISSING");
    await card.locator("input").filter({ hasNot: r.p.locator("[inputmode]") }).first().fill("3 cartons arrived crushed");
    await card.locator("input[inputmode=numeric]").last().fill("2500");
    const [dr] = await Promise.all([r.p.waitForResponse((x) => x.url().endsWith("/api/retailer/dispute")), card.getByRole("button", { name: /জানান|Report it/ }).click()]);
    const dispute = await q1("SELECT * FROM disputes WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [inv[`J-${tag}-3`]]);
    record("4 dispute", "retailer raises a partial dispute (৳2,500 of ৳15,000)", dr.status() === 201 && dispute?.disputed_amount === 2500 && dispute.opened_by === "retailer", { status: dr.status() });
    await r.p.reload({ waitUntil: "networkidle" });
    const ev = r.p.locator("section[aria-labelledby=ret-disputes] form").first();
    await ev.locator("textarea").fill("Delivery man signed for 7 cartons, invoice says 10");
    const [er] = await Promise.all([r.p.waitForResponse((x) => /\/api\/retailer\/disputes\/\d+\/evidence/.test(x.url())), ev.getByRole("button", { name: /যোগ করুন|^Add$/ }).click()]);
    record("4 dispute", "retailer adds evidence to their dispute", er.status() === 201);
    // Staff cannot decide; the owner assigns the accountant, who decides.
    const st = await page(1280); await signIn(st.p, staff);
    const sDecide = await api(st.p, `/api/disputes/${dispute.id}`, "POST", { action: "decide", outcome: "upheld", reason: "Trying as staff member" });
    record("4 dispute", "staff cannot decide a dispute", sDecide.status === 403);
    await st.ctx.close();
    await ownerPage.p.goto(base + "/dashboard/disputes", { waitUntil: "networkidle" });
    const caseCard = ownerPage.p.locator(`article[aria-label="Dispute ${dispute.reference}"]`);
    await caseCard.getByLabel("Assign reviewer").selectOption(String(acct.id));
    await ownerPage.p.waitForTimeout(800);
    await ownerPage.ctx.close();
    const ac = await page(1280); await signIn(ac.p, acct);
    await ac.p.goto(base + "/dashboard/disputes", { waitUntil: "networkidle" });
    const c2 = ac.p.locator(`article[aria-label="Dispute ${dispute.reference}"]`);
    const caseText = await c2.innerText();
    record("4 dispute", "the case shows reference, partial amount and the retailer's evidence", caseText.includes(dispute.reference) && /2,500 disputed of/.test(caseText.replace(/৳\s?/g, "")) && /Evidence \(1\)/.test(caseText), { caseText: caseText.slice(0, 300) });
    await c2.getByLabel(/Partly right/).check();
    await c2.getByLabel(/Reason — the retailer will see this/).fill("Delivery note confirms 3 cartons short; balance to be corrected by credit note");
    await Promise.all([ac.p.waitForResponse((x) => x.url().endsWith(`/api/disputes/${dispute.id}`)), c2.getByRole("button", { name: "Record decision" }).click()]);
    const decision = await q1("SELECT * FROM dispute_decisions WHERE dispute_id=$1", [dispute.id]);
    record("4 dispute", "the accountant's decision is recorded with outcome and reason", decision?.outcome === "partly_upheld" && decision.actor_id === acct.id);
    const s3 = await state(inv[`J-${tag}-3`]);
    record("4 dispute", "the decision does not move money", Number(s3.allocated_total) === 0 && Number(s3.credited_total) === 0 && s3.status === "OPEN");
    await ac.p.reload({ waitUntil: "networkidle" });
    await shot(ac.p, "j4-dispute-decided-1280");
    await ac.ctx.close();
    // Reopen: the earlier decision stays on record.
    const again = await page(1280); await signIn(again.p, owner);
    const reopen = await api(again.p, "/api/disputes", "POST", { invoiceId: inv[`J-${tag}-3`], reason: "Retailer now says 4 cartons", category: "DAMAGED_OR_MISSING" });
    const latest = await q1("SELECT * FROM disputes WHERE invoice_id=$1 ORDER BY id DESC LIMIT 1", [inv[`J-${tag}-3`]]);
    record("4 dispute", "reopening links the new case to the old one, whose decision is unchanged", reopen.status === 201 && latest.reopens_id === dispute.id &&
      (await q1("SELECT outcome FROM dispute_decisions WHERE dispute_id=$1", [dispute.id])).outcome === "partly_upheld");
    await again.ctx.close();
    await r.ctx.close();
  }

  // ============ Journey 5 — Payment ==========================================
  {
    const ac = await page(1280); await signIn(ac.p, acct);
    const id = inv[`J-${tag}-2`];
    const key = randomUUID();
    const a = await api(ac.p, "/api/payments/cash", "POST", { invoiceId: id, amount: 3000, idempotencyKey: key });
    const b = await api(ac.p, "/api/payments/cash", "POST", { invoiceId: id, amount: 3000, idempotencyKey: key });
    const n = (await q1("SELECT count(*)::int AS n FROM payments WHERE invoice_id=$1", [id])).n;
    record("5 payment", "a retried cash report is recorded once", a.status === 200 && b.status === 200 && b.body?.duplicate === true && n === 1, { a: a.status, b: b.status, n });
    const acctConfirm = await api(ac.p, "/api/payments/cash/confirm", "POST", { paymentId: (await q1("SELECT id FROM payments WHERE invoice_id=$1", [id])).id });
    record("5 payment", "the accountant cannot verify cash (owner only)", acctConfirm.status === 403);
    await ac.ctx.close();
    const ow = await page(1280); await signIn(ow.p, owner);
    const pid = (await q1("SELECT id FROM payments WHERE invoice_id=$1", [id])).id;
    const c1 = await api(ow.p, "/api/payments/cash/confirm", "POST", { paymentId: pid });
    const c2 = await api(ow.p, "/api/payments/cash/confirm", "POST", { paymentId: pid });
    const s = await state(id);
    record("5 payment", "owner verification counts once; balance 8,000 − 3,000 = 5,000", c1.status === 200 && c2.status !== 500 && Number(s.allocated_total) === 3000 && Number(s.collectible) === 5000, { c1: c1.status, c2: c2.status });
    await ow.p.goto(base + "/dashboard/settlement", { waitUntil: "networkidle" });
    record("5 payment", "settlement page renders", /Settlement|settle/i.test(await ow.p.locator("main").innerText()));
    await ow.ctx.close();
  }

  // ============ Journey 6 — Permissions ======================================
  {
    const o = await page(1280); await signIn(o.p, other);
    const tries = await Promise.all([
      api(o.p, `/api/disputes/${(await q1("SELECT id FROM disputes WHERE invoice_id=$1 LIMIT 1", [inv[`J-${tag}-3`]])).id}`),
      api(o.p, "/api/commitments", "POST", { shopId: shopA, kind: "visit", description: "cross tenant", dueDate: plus(1) }),
      api(o.p, "/api/promises", "POST", { invoiceId: inv[`J-${tag}-2`], amount: 100, promisedDate: plus(2) }),
      api(o.p, "/api/proposals/" + (await q1("SELECT id FROM commitment_proposals WHERE invoice_id=$1 LIMIT 1", [inv[`J-${tag}-1`]])).id, "POST", { action: "withdraw" }),
    ]);
    record("6 permissions", "another workspace's owner is refused on every object", tries.every((t) => t.status === 404), { statuses: tries.map((t) => t.status) });
    await o.p.goto(base + `/dashboard/shops/${shopA}`);
    record("6 permissions", "another workspace cannot open the retailer profile", !(await o.p.locator("body").innerText()).includes(`Rahman Store ${tag}`));
    await o.ctx.close();
    const s = await page(360); await signIn(s.p, sr);
    const srTries = await Promise.all([api(s.p, "/api/ageing"), api(s.p, "/api/commitments"), api(s.p, "/api/proposals"), api(s.p, "/api/disputes/1")]);
    record("6 permissions", "an SR is refused by the staff APIs", srTries.every((t) => t.status === 403), { statuses: srTries.map((t) => t.status) });
    const leak = await s.p.request.get(base + `/dashboard/shops/${shopA}`, { maxRedirects: 0 });
    record("6 permissions", "an SR gets no profile data in the redirect body", leak.status() === 307 && !(await leak.text()).includes(`Rahman Store ${tag}`));
    await s.ctx.close();
    const st = await page(1280); await signIn(st.p, staff);
    const pid = (await q1("SELECT id FROM commitment_proposals WHERE invoice_id=$1 AND status='awaiting_retailer' LIMIT 1", [inv[`J-${tag}-2`]]))?.id ?? 1;
    const conf = await api(st.p, `/api/proposals/${pid}`, "POST", { action: "confirm" });
    record("6 permissions", "staff cannot confirm a proposal for the retailer", conf.status === 403);
    await st.ctx.close();
  }

  // ============ Journey 7 — Mobile ===========================================
  {
    const m = await page(360, 760); await signIn(m.p, owner);
    for (const route of ["/dashboard", "/dashboard/queue", `/dashboard/shops/${shopA}`, "/dashboard/disputes", "/dashboard/promises", "/dashboard/ageing"]) {
      await m.p.goto(base + route, { waitUntil: "networkidle" });
      record("7 mobile", `owner ${route} fits 360px`, await noOverflow(m.p));
    }
    await shot(m.p, "j7-ageing-360");
    await m.p.goto(base + "/dashboard/promises", { waitUntil: "networkidle" });
    await shot(m.p, "j7-promises-360");
    await m.ctx.close();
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
void readFileSync;
