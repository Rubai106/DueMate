// Second-overhaul backend/security fixes (batch A) — regression tests.
// 1. Weekly-limit figure: owner only (profile + payloads), never staff.
// 2. Practice on real records mutates nothing (consent/dispute/pause/commit).
// 3. Contact-rule bypasses: legacy payloads, in-person after do-not-contact,
//    retailer-initiated labelled as staff-asserted in the audit record.
// 4. Policy blocks (quiet hours / attempt cap / pending verification)
//    enforced in saveReview, not only in the screen.
// 6. Role gates server-side for office/owner pages and APIs.
// 7. Consent labelled by actual source (staff toggle ≠ retailer grant).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("fixes_a_0250");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { saveReview } = await import("../lib/follow-up.ts");
const { shopProfile } = await import("../lib/shop-profile.ts");
const { consentKind } = await import("../lib/consent.ts");
const { browserTurn } = await import("../lib/browser-turns.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const ageingRoute = await import("../app/api/ageing/route.ts");
const closeOutRoute = await import("../app/api/close-out/route.ts");
const partnerWebhooks = await import("../app/api/partner/v1/webhooks/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");

const plus = (n: number) => { const d = new Date(dhakaTodayISO() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};
const req = (url: string, cookie: string) =>
  new Request(url, withCsrf({ method: "GET", headers: { cookie } }));
async function user(username: string, role: string) {
  const id = (await pool.query(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,1,now()) RETURNING id",
    [username, hashPassword("pass-" + username), role])).rows[0].id as number;
  const r = await loginRoute.POST(new Request("http://localhost/api/auth/login",
    withCsrf({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password: "pass-" + username }) })));
  assert.equal(r.status, 200, `login ${username}`);
  return { id, role, cookie: cookieOf(r) };
}
const owner = await user("fx-owner", "admin");
const accountant = await user("fx-accountant", "accountant");
const staff = await user("fx-staff", "staff");
let seq = 0;
async function fixture(consent = true) {
  seq += 1;
  const shop = await db.createShop(`Fix Store ${seq}`, `017100001${String(seq).padStart(2, "0")}`, 50000);
  const invoiceId = await db.createInvoice(shop, `FIX-${seq}`, 10000, plus(10));
  if (consent) await db.setPermission(shop, true, { channel: "retailer-link", capturedBy: "retailer" });
  const version = Number((await pool.query("SELECT balance_version FROM invoices WHERE id=$1", [invoiceId])).rows[0].balance_version);
  return { shop, invoiceId, version };
}
const openHours = () => { process.env.CALL_HOURS_START = "00:00"; process.env.CALL_HOURS_END = "23:59"; };
openHours();
const review = (f: { invoiceId: number; version: number }, fields: Record<string, unknown>) =>
  saveReview(1, staff.id, { key: randomUUID(), invoiceId: f.invoiceId, version: f.version, channel: "phone", identity: "verified", result: "discussed", ...fields });

// --- 1: weekly limit -------------------------------------------------------
test("1: weekly-limit figure is owner-only in the profile and shop payloads", async () => {
  const f = await fixture();
  assert.equal((await shopProfile(1, f.shop, "admin"))?.shop.weekly_cap, 50000, "owner may see it");
  assert.equal((await shopProfile(1, f.shop, "accountant"))?.shop.weekly_cap, null, "accountant never sees the figure");
  assert.equal((await shopProfile(1, f.shop, "staff"))?.shop.weekly_cap, null, "staff never sees the figure");
  assert.equal((await shopProfile(1, f.shop))?.shop.weekly_cap, null, "no role = no figure");
  const list = await (await shopsRoute.GET(req("http://localhost/api/shops", staff.cookie))).json();
  assert.ok(!JSON.stringify(list).includes("weekly"), "shops API carries no cap field");
  const addRecords = readFileSync(new URL("../app/dashboard/add-records/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(addRecords, /<AddInvoiceForm shops=\{shops\} \/>/, "full shop rows (with cap) must not cross to the client");
  const profilePage = readFileSync(new URL("../app/dashboard/shops/[id]/page.tsx", import.meta.url), "utf8");
  // v0.26.0 wording: the non-owner sees "Owner only" instead of the figure.
  assert.match(profilePage, /role === "admin" \? \(p\.shop\.weekly_cap/);
  assert.match(profilePage, /"Owner only"/);
});

// --- 7: consent label source ------------------------------------------------
test("7: a staff-toggle grant is labelled by its actual source, never as retailer consent", async () => {
  const f = await fixture(false);
  await db.setPermission(f.shop, true, { capturedBy: "fx-staff", channel: "staff-toggle" });
  const p = await shopProfile(1, f.shop, "staff");
  assert.equal(p?.shop.contact.channel, "staff-toggle");
  const kind = consentKind({ calls_allowed: 1, channel: p!.shop.contact.channel!, scope: p!.shop.contact.scope ?? undefined,
    consent_version: p!.shop.contact.consent_version, consent_granted_at: p!.shop.contact.consent_granted_at });
  assert.equal(kind, "unverified", "staff toggle does not authorise calls");
  const profilePage = readFileSync(new URL("../app/dashboard/shops/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(profilePage, /Staff switch only — calls blocked/); // v0.26.0 wording, same meaning
  assert.doesNotMatch(profilePage, /permission === "allowed" \? "allowed by the retailer"/);
});

// --- 2: practice non-mutating ------------------------------------------------
test("2: practice stop/dispute/help/decline change nothing on real records", async () => {
  const cases: [string, string][] = [
    ["stop", "আর কল করবেন না"],
    ["dispute", "বিলটা ভুল আছে"],
    ["human", "মানুষের সাহায্য চাই"],
    ["decline", "এখন দিতে পারব না"],
  ];
  for (const [detail, text] of cases) {
    const f = await fixture();
    const r = await browserTurn({ id: staff.id, distributorId: 1 }, f.invoiceId, "", 0, text, false, { practice: true }) as
      { status?: number; action?: { type: string; detail?: string }; practice?: boolean };
    assert.equal(r.action?.type, "STOP", detail);
    assert.equal(r.action?.detail, detail);
    assert.equal(r.practice, true);
    const perm = (await pool.query("SELECT calls_allowed, withdrawn_at FROM shop_permissions WHERE shop_id=$1", [f.shop])).rows[0];
    assert.equal(perm.calls_allowed, true, `${detail}: permission untouched`);
    assert.equal(perm.withdrawn_at, null, `${detail}: no withdrawal recorded`);
    assert.equal((await pool.query("SELECT status FROM invoices WHERE id=$1", [f.invoiceId])).rows[0].status, "OPEN", `${detail}: no pause/dispute status`);
    assert.equal(Number((await pool.query("SELECT count(*) FROM disputes WHERE invoice_id=$1", [f.invoiceId])).rows[0].count), 0);
    assert.equal(Number((await pool.query("SELECT count(*) FROM escalations WHERE invoice_id=$1", [f.invoiceId])).rows[0].count), 0);
    assert.equal(Number((await pool.query("SELECT count(*) FROM contact_events WHERE shop_id=$1", [f.shop])).rows[0].count), 0,
      `${detail}: no contact attempt consumed`);
  }
});

test("2: practice agreement cannot commit; sample-script panel has no live dispute controls", async () => {
  const f = await fixture();
  const start = await browserTurn({ id: staff.id, distributorId: 1 }, f.invoiceId, "", 0, "৫০০০ টাকা আগামীকাল দেব", false, { practice: true }) as
    { conversation?: string; revision?: number };
  assert.ok(start.conversation);
  const yes = await browserTurn({ id: staff.id, distributorId: 1 }, f.invoiceId, start.conversation!, start.revision!, "হ্যাঁ", false, { practice: true }) as
    { conversation?: string; revision?: number; action?: { type: string } };
  assert.equal(yes.action?.type, "PROMISE");
  const commit = await browserTurn({ id: staff.id, distributorId: 1 }, f.invoiceId, yes.conversation!, yes.revision!, "", true, { practice: true });
  assert.equal(commit.status, 403, "practice commit refused server-side");
  assert.equal(Number((await pool.query("SELECT count(*) FROM promises WHERE invoice_id=$1", [f.invoiceId])).rows[0].count), 0);
  for (const file of ["../app/CallPanel.tsx", "../app/LiveCall.tsx"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(src, /\/api\/disputes/, `${file} must not call the live disputes API`);
  }
  const respond = readFileSync(new URL("../app/api/call/respond/route.ts", import.meta.url), "utf8");
  assert.match(respond, /const practice = true; \/\/ always non-mutating/, "route is always practice (v0.25.7), never client-decided");
});

// --- 3: contact bypasses ------------------------------------------------------
test("3: legacy no-channel payload records no contact without permission; legacy stop sticks", async () => {
  const f = await fixture(false); // no permission on record
  const legacy = (result: string, extra: Record<string, unknown> = {}) =>
    saveReview(1, staff.id, { key: randomUUID(), invoiceId: f.invoiceId, version: f.version, result, ...extra });
  assert.equal((await legacy("missed", { date: plus(2) })).status, 403, "legacy missed needs call permission");
  assert.equal((await legacy("callback", { date: plus(2) })).status, 403, "legacy callback needs call permission");
  assert.equal((await legacy("help")).status, 403, "legacy help needs call permission");
  assert.equal(Number((await pool.query("SELECT count(*) FROM follow_up_reviews WHERE invoice_id=$1", [f.invoiceId])).rows[0].count), 0, "nothing recorded");
  assert.equal((await legacy("stop")).status, 201, "stop is always recordable");
  const perm = (await pool.query("SELECT channel, withdrawn_at FROM shop_permissions WHERE shop_id=$1", [f.shop])).rows[0];
  assert.equal(perm.channel, "retailer-phone", "legacy stop is the retailer's withdrawal, not a staff toggle");
  assert.ok(perm.withdrawn_at);
  // After do-not-contact, staff-initiated contact is refused on every channel.
  assert.equal((await review(f, { channel: "visit" })).status, 403);
  assert.equal((await review(f, { channel: "in_person" })).status, 403, "staff-initiated in-person after DNC refused");
  const inbound = await review(f, { channel: "in_person", initiatedBy: "retailer" }) as { status: number; retailerInitiatedUnverified?: boolean };
  assert.equal(inbound.status, 201, "retailer coming to us still records");
  assert.equal(inbound.retailerInitiatedUnverified, true);
  const audit = (await pool.query(
    "SELECT policy_result FROM contact_events WHERE shop_id=$1 AND event_type='follow_up' ORDER BY id DESC LIMIT 1", [f.shop])).rows[0];
  assert.match(audit.policy_result, /retailer-initiated as recorded by staff — not independently verified/,
    "audit record carries the unverified-assertion caveat");
});

// --- 4: policy enforcement ------------------------------------------------------
test("4: quiet hours refuse a staff-initiated collection outcome in saveReview", async () => {
  const f = await fixture();
  // Quiet window covering now (Dhaka): quietWindow inverts CALL_HOURS,
  // so END = an hour ago, START = an hour from now.
  const dhaka = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Dhaka" }));
  const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  process.env.CALL_HOURS_END = hhmm(new Date(dhaka.getTime() - 3600_000));
  process.env.CALL_HOURS_START = hhmm(new Date(dhaka.getTime() + 3600_000));
  try {
    const blocked = await review(f, {}) as { status: number; error?: string };
    assert.equal(blocked.status, 403);
    assert.match(String(blocked.error), /contact hours/); // v0.26.0 wording
    assert.equal((await review(f, { initiatedBy: "retailer" })).status, 201, "retailer-initiated is not quiet-hours contact");
  } finally { openHours(); }
});

test("4: 7-day attempt cap refuses the next staff-initiated outcome; protective still records", async () => {
  const f = await fixture();
  for (let i = 0; i < 3; i++) assert.equal((await review(f, {})).status, 201, `attempt ${i + 1}`);
  const blocked = await review(f, {}) as { status: number; error?: string };
  assert.equal(blocked.status, 403);
  assert.match(String(blocked.error), /Contact-frequency limit/);
  const dispute = await review(f, { result: "dispute", category: "OTHER", detail: "goods were damaged" });
  assert.equal(dispute.status, 201, "a dispute is protection, never cap-blocked");
});

test("4: pending verification blocks collection outcomes server-side", async () => {
  const f = await fixture();
  await pool.query("INSERT INTO payments(invoice_id,shop_id,amount,source,matched) VALUES($1,$2,3000,'CASH',false)", [f.invoiceId, f.shop]);
  const blocked = await review(f, {}) as { status: number; error?: string };
  assert.equal(blocked.status, 409);
  assert.match(String(blocked.error), /Waiting for verification/);
  assert.equal((await review(f, { result: "proposed", amount: 5000, proposedDate: plus(3), initiatedBy: "retailer" })).status, 409,
    "even retailer-initiated proposals wait for verification");
  assert.equal((await review(f, { result: "missed", identity: "not_verified", date: plus(2) })).status, 201,
    "no-contact outcomes still record");
});

// --- 6: role gates ---------------------------------------------------------------
test("6: office/owner APIs refuse staff directly; pages gate before loading data", async () => {
  assert.equal((await ageingRoute.GET(req("http://localhost/api/ageing", staff.cookie))).status, 403, "staff ageing API");
  assert.equal((await ageingRoute.GET(req("http://localhost/api/ageing", accountant.cookie))).status, 200, "accountant ageing API");
  assert.equal((await ageingRoute.GET(req("http://localhost/api/ageing", owner.cookie))).status, 200, "owner ageing API");
  assert.equal((await closeOutRoute.GET(req("http://localhost/api/close-out", staff.cookie))).status, 403, "staff close-out API");
  assert.equal((await partnerWebhooks.GET(req("http://localhost/api/partner/v1/webhooks", staff.cookie))).status, 403, "staff partner API");
  assert.equal((await partnerWebhooks.GET(req("http://localhost/api/partner/v1/webhooks", accountant.cookie))).status, 403, "accountant partner API (owner only)");
  const pages: [string, RegExp][] = [
    ["../app/dashboard/business/page.tsx", /isOwner\(role\)/],
    ["../app/dashboard/impact/page.tsx", /isOwner\(role\)/],
    ["../app/dashboard/partner/page.tsx", /isOwner\(role\)/],
    ["../app/dashboard/evidence/page.tsx", /canViewOfficeReports\(role\)/],
    ["../app/dashboard/ageing/page.tsx", /canViewOfficeReports\(role\)/],
    ["../app/dashboard/close-out/page.tsx", /canViewOfficeReports\(role\)/],
  ];
  for (const [file, gate] of pages) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(src, gate, `${file} gates on role server-side`);
    assert.ok(src.indexOf("dashboardSession()") < src.search(gate), `${file} reads session before the gate`);
  }
});
