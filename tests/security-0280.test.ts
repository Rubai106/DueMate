// v0.28.0 — security, consent, evidence and SR-visit regressions.
// Each test names the audit id it pins (AUTH-*, F*, T1).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { deflateSync, crc32 } from "node:zlib";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "00:00";
const evidenceDir = mkdtempSync(path.join(tmpdir(), "dm-sec-0280-"));
process.env.DUEMATE_EVIDENCE_DIR = evidenceDir;
const { schema, db } = await setupTestSchema("security_0280");
after(async () => { await teardownTestSchema(schema, db); rmSync(evidenceDir, { recursive: true, force: true }); });
const pool = db.getPool();
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const auth = await import("../lib/auth.ts");
const dates = await import("../lib/dates.ts");
const { dhakaTodayISO } = dates;
const links = await import("../lib/retailer-links.ts");
const { contactStatusForShops, buildContactStatus } = await import("../lib/contact-status.ts");
const { evaluateCollectionPolicy, policyStatesForInvoices } = await import("../lib/intelligence-db.ts");
const { loadFollowUpCase } = await import("../lib/follow-up-case.ts");
const { saveReview } = await import("../lib/follow-up.ts");
const { practiceConsentGate, hasCallConsent } = await import("../lib/consent.ts");
const { buildInvoiceEvidence: _evidence } = await import("../lib/evidence.ts");
const receipts = await import("../lib/receipts.ts");
const { saveEvidencePhoto } = await import("../lib/delivery-evidence.ts");
const { createDistributorCommitment, updateDistributorCommitment } = await import("../lib/commitments.ts");
const phones = await import("../lib/phones.ts");
void _evidence;

type Handler = (r: Request, c?: unknown) => Promise<Response>;
type Out = { s: number; b: Record<string, any> };
async function call(route: string, method: string, cookie: string | null, body?: unknown,
  o: { params?: Record<string, string>; headers?: Record<string, string>; url?: string } = {}): Promise<Out> {
  const m = await import(`../app/api/${route}/route.ts`) as Record<string, Handler>;
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await m[method]!(new Request(o.url ?? `http://localhost/api/${route}`,
    withCsrf({ method, headers, body: body === undefined ? undefined : JSON.stringify(body) })),
    o.params ? { params: Promise.resolve(o.params) } : undefined);
  return { s: r.status, b: await r.json().catch(() => ({})) };
}
async function session(name: string, role: string, dist = 1) {
  const hash = auth.hashPassword("passw0rd1");
  const id = await db.createUser(name, hash, role, dist);
  await db.setUserPassword(id, hash, new Date().toISOString());
  const t = auth.newSessionToken();
  await db.createSession(id, auth.hashToken(t), new Date(Date.now() + 8 * 3600e3).toISOString());
  return { id, cookie: `${auth.SESSION_COOKIE}=${t}` };
}
const retailerCookie = async (shop: number) => links.retailerSessionCookie(await links.createRetailerSessionToken(shop)).split(";")[0]!;
const D = (n: number) => { const d = new Date(dhakaTodayISO() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let seq = 0;
async function shopWithBill(amount = 5000, dist = 1) {
  seq++;
  const shop = await db.createShop(`Sec Shop ${seq}`, `017110${String(seq).padStart(5, "0")}`, 900000, dist);
  const invoice = await db.createInvoice(shop, `SEC-${seq}`, amount, D(-5));
  return { shop, invoice };
}
const optedOut = async (shop: number) => (await contactStatusForShops(1, [shop])).get(shop)!.optedOut;
const permRow = async (shop: number) => (await pool.query("SELECT * FROM shop_permissions WHERE shop_id=$1", [shop])).rows[0];
const eventCount = async (shop: number) => Number((await pool.query("SELECT count(*) n FROM consent_events WHERE shop_id=$1", [shop])).rows[0].n);

const owner = await session("sec-owner", "admin");
const staff = await session("sec-staff", "staff");
const sr = await session("sec-sr", "sr");

// --- AUTH-1 / F1 / AUTH-5 / F13 ----------------------------------------------
test("AUTH-1: a staff switch never overwrites a retailer's own opt-out, in either direction", async () => {
  const { shop } = await shopWithBill();
  const rc = await retailerCookie(shop);
  assert.equal((await call("retailer/consent", "POST", rc, { allowed: false })).s, 200);
  const before = await permRow(shop), events = await eventCount(shop);

  for (const who of [staff, owner]) {
    const on = await call("permissions", "POST", who.cookie, { shopId: shop, allowed: true });
    assert.equal(on.s, 409, "the switch cannot lift it, not even for the owner");
    assert.match(on.b.error, /retailer/i);
  }
  const off = await call("permissions", "POST", staff.cookie, { shopId: shop, allowed: false });
  assert.equal(off.s, 200, "OFF on an opted-out shop is already true");
  assert.equal(off.b.channel, "retailer-link", "and reports the record that stands");
  assert.deepEqual(await permRow(shop), before, "nothing was rewritten");
  assert.equal(await eventCount(shop), events);
  assert.equal(await optedOut(shop), true);
  assert.equal((await call("retailer/links", "POST", staff.cookie, { shopId: shop })).s, 409, "bill link still refused");
});

test("AUTH-1/AUTH-5: only the owner may record an attested re-consent, and the evidence is kept", async () => {
  const { shop } = await shopWithBill();
  await db.setPermission(shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  const body = { shopId: shop, allowed: true, attestedChannel: "retailer-in-person", evidence: "Karim said yes at the counter, 22 Dec" };
  assert.equal((await call("permissions", "POST", staff.cookie, body)).s, 403);
  assert.equal(await optedOut(shop), true);
  assert.equal((await call("permissions", "POST", owner.cookie, { ...body, evidence: "yes" })).s, 400, "evidence is required");
  const ok = await call("permissions", "POST", owner.cookie, body);
  assert.equal(ok.s, 200);
  assert.equal(await optedOut(shop), false);
  const ev = (await pool.query("SELECT * FROM consent_events WHERE shop_id=$1 ORDER BY id", [shop])).rows;
  assert.equal(ev.at(-1).evidence, body.evidence);
  assert.equal(ev.at(-1).actor, "sec-owner");
  assert.equal(ev[0].evidence, null, "events without evidence stay NULL");
  // The evidence does not leak into the next consent event.
  await db.setPermission(shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  assert.equal((await pool.query("SELECT evidence FROM consent_events WHERE shop_id=$1 ORDER BY id DESC LIMIT 1", [shop])).rows[0].evidence, null);
});

test("AUTH-1: the retailer can always grant again on their own link; staff attestation still works for a shop that never opted out", async () => {
  const { shop } = await shopWithBill();
  const rc = await retailerCookie(shop);
  await call("retailer/consent", "POST", rc, { allowed: false });
  assert.equal((await call("retailer/consent", "POST", rc, { allowed: true })).s, 200);
  assert.equal(await optedOut(shop), false);
  assert.equal(hasCallConsent(await db.permissionForShop(shop)), true);
  const fresh = await shopWithBill();
  assert.equal((await call("permissions", "POST", staff.cookie, { shopId: fresh.shop, allowed: true, attestedChannel: "retailer-phone", evidence: "Agreed on a call she started" })).s, 200);
});

test("AUTH-1: a race between the retailer's opt-out and a staff switch always ends opted out", async () => {
  for (let i = 0; i < 4; i++) {
    const { shop } = await shopWithBill();
    const rc = await retailerCookie(shop);
    await Promise.all([
      call("permissions", "POST", staff.cookie, { shopId: shop, allowed: true }),
      call("retailer/consent", "POST", rc, { allowed: false }),
      call("permissions", "POST", staff.cookie, { shopId: shop, allowed: false }),
    ]);
    assert.equal(await optedOut(shop), true);
  }
});

test("F13: a staff switch-off blocks calls only; links and visits stay open, and every screen agrees", async () => {
  const { shop, invoice } = await shopWithBill();
  assert.equal((await call("permissions", "POST", staff.cookie, { shopId: shop, allowed: false })).s, 200);
  const cs = (await contactStatusForShops(1, [shop])).get(shop)!;
  assert.equal(cs.optedOut, false);
  assert.equal(cs.canReach, true);
  assert.equal(hasCallConsent(await db.permissionForShop(shop)), false, "calls stay blocked");
  assert.equal((await policyStatesForInvoices(1, [{ invoiceId: invoice, shopId: shop }])).get(invoice)!.allowed, true);
  assert.equal((await call("retailer/links", "POST", staff.cookie, { shopId: shop })).s, 200);
  const visit = await saveReview(1, staff.id, { invoiceId: invoice, version: 1, key: randomUUID(), result: "missed", date: D(2), channel: "visit", identity: "not_verified" });
  assert.equal(visit.status, 201);
  const phone = await saveReview(1, staff.id, { invoiceId: invoice, version: 1, key: randomUUID(), result: "missed", date: D(2), channel: "phone", identity: "not_verified" });
  assert.equal(phone.status, 403, "a call we started is still refused");
});

test("F13: an OFF row of unknown origin stays blocked, and contact status says so too", async () => {
  const { shop, invoice } = await shopWithBill();
  await db.setPermission(shop, false, { capturedBy: "legacy-import", channel: "old-system" });
  assert.equal(await optedOut(shop), true);
  assert.equal((await policyStatesForInvoices(1, [{ invoiceId: invoice, shopId: shop }])).get(invoice)!.allowed, false);
  assert.equal((await evaluateCollectionPolicy({ distributorId: 1, shopId: shop, actor: "t", channel: "retailer_link", record: false })).allowed, false);
  assert.equal((await loadFollowUpCase(1, invoice, dhakaTodayISO(), false))!.consent, "withdrawn");
});

test("F13: an opt-out that a staff OFF switch relabelled before v0.28.0 is still an opt-out", async () => {
  const { shop, invoice } = await shopWithBill();
  // Exactly what the old route wrote: retailer refusal, then staff-toggle OFF over it.
  await db.setPermission(shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  await db.setPermission(shop, false, { capturedBy: "sec-staff", channel: "staff-toggle" });
  assert.equal(await optedOut(shop), true);
  assert.equal((await policyStatesForInvoices(1, [{ invoiceId: invoice, shopId: shop }])).get(invoice)!.allowed, false);
  assert.equal((await call("retailer/links", "POST", staff.cookie, { shopId: shop })).s, 409);
  assert.equal((await call("permissions", "POST", staff.cookie, { shopId: shop, allowed: true })).s, 409);
  // A retailer grant followed by a staff OFF is only a switch-off.
  const other = await shopWithBill();
  await db.setPermission(other.shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  await db.setPermission(other.shop, false, { capturedBy: "sec-staff", channel: "staff-toggle" });
  assert.equal(await optedOut(other.shop), false);
});

test("AUTH-1: ledger-review lists overwritten opt-outs read-only, with ids only", async () => {
  const hit = await shopWithBill(), regranted = await shopWithBill(), standing = await shopWithBill(), never = await shopWithBill();
  const out = (s: number) => db.setPermission(s, false, { capturedBy: "retailer", channel: "retailer-link" });
  const toggle = (s: number) => db.setPermission(s, true, { capturedBy: "sec-staff", channel: "staff-toggle" });
  await out(hit.shop); await toggle(hit.shop);
  await out(regranted.shop); await toggle(regranted.shop); await db.setPermission(regranted.shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  await out(standing.shop);
  await toggle(never.shop);
  const before = (await pool.query("SELECT count(*) n FROM consent_events")).rows[0].n;
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set("options", `-c search_path=${schema}`);
  const r = spawnSync(process.execPath, ["scripts/ledger-review.mjs"], { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const list = JSON.parse(r.stdout).optOutsOverwrittenByStaff;
  const ids = list.shops.map((x: { shop: number }) => x.shop);
  assert.equal(list.count, ids.length);
  assert.ok(ids.includes(hit.shop));
  for (const s of [regranted, standing, never]) assert.ok(!ids.includes(s.shop));
  assert.ok(!JSON.stringify(list).includes("Sec Shop") && !/01711/.test(JSON.stringify(list)), "no names or phones");
  assert.equal((await pool.query("SELECT count(*) n FROM consent_events")).rows[0].n, before);
});

// --- AUTH-2 -------------------------------------------------------------------
const login = (username: string, password: string, ip: string) =>
  call("auth/login", "POST", null, { username, password }, { headers: { "x-forwarded-for": ip } });

test("AUTH-2: parallel wrong passwords are counted one by one", async () => {
  await db.createUser("burst-user", auth.hashPassword("right-pass-1"), "staff", 1);
  const rs = await Promise.all(Array.from({ length: 30 }, (_, k) => login("burst-user", `bad-${k}`, "9.9.9.9")));
  assert.ok(rs.filter((r) => r.s === 401).length <= 4, "at most four guesses are answered 401");
  assert.equal(rs.filter((r) => r.s === 429).length, 30 - rs.filter((r) => r.s === 401).length);
  assert.ok((await db.getLoginAttempt("burst-user", "9.9.9.9"))!.locked_until);
  assert.equal((await login("burst-user", "right-pass-1", "9.9.9.9")).s, 429, "locked, even with the right password");
});

test("AUTH-2: the fifth attempt with the right password works, and success clears the count", async () => {
  await db.createUser("fifth-user", auth.hashPassword("right-pass-1"), "staff", 1);
  for (let i = 0; i < 4; i++) assert.equal((await login("fifth-user", "bad", "9.9.9.1")).s, 401);
  assert.equal((await login("fifth-user", "right-pass-1", "9.9.9.1")).s, 200);
  assert.equal(await db.getLoginAttempt("fifth-user", "9.9.9.1"), null);
});

test("AUTH-2: a right password on a suspended workspace is not a failed attempt", async () => {
  const dist = (await pool.query("INSERT INTO distributors(name,status) VALUES('Suspended Co','suspended') RETURNING id")).rows[0].id;
  await db.createUser("susp-user", auth.hashPassword("right-pass-1"), "staff", dist);
  for (let i = 0; i < 7; i++) assert.equal((await login("susp-user", "right-pass-1", "9.9.9.2")).s, 403);
  assert.equal(await db.getLoginAttempt("susp-user", "9.9.9.2"), null);
});

test("AUTH-2: an expired lock restarts the count at one", async () => {
  await pool.query("INSERT INTO login_attempts(username,client_ip,failures,locked_until) VALUES('expired-user','9.9.9.3',9,now()-interval '1 minute')");
  assert.equal((await login("expired-user", "bad", "9.9.9.3")).s, 401);
  const row = (await db.getLoginAttempt("expired-user", "9.9.9.3"))!;
  assert.equal(row.failures, 1);
  assert.equal(row.locked_until, null);
});

// --- AUTH-3 -------------------------------------------------------------------
test("AUTH-3: the duplicate-phone warning never speaks about another workspace", async () => {
  const dist = (await pool.query("INSERT INTO distributors(name,status) VALUES('Rival Co','approved') RETURNING id")).rows[0].id;
  const rival = await session("rival-owner", "admin", dist);
  await db.createShop("Private customer", "01755555555", 50000, 1);
  const probe = await call("shops", "POST", rival.cookie, { name: "probe", phone: "01755555555" });
  assert.equal(probe.s, 201);
  assert.equal(probe.b.warning, null);
  const own = await call("shops", "POST", rival.cookie, { name: "second", phone: "+8801755555555" });
  assert.equal(own.b.warning, phones.DUPLICATE_PHONE_WARNING, "a duplicate in the caller's own workspace still warns");
  assert.doesNotMatch(phones.DUPLICATE_PHONE_WARNING, /share|weekly limit/i, "no shared limit exists");
});

// --- AUTH-4 -------------------------------------------------------------------
test("AUTH-4: preflight and retention need the platform admin, not a workspace owner", async () => {
  assert.equal((await call("admin/preflight", "GET", owner.cookie)).s, 403);
  assert.equal((await call("admin/retention/run", "POST", owner.cookie)).s, 403);
  const plat = await session("sec-platform", "admin");
  await pool.query("UPDATE users SET is_platform_admin=true WHERE id=$1", [plat.id]);
  assert.equal((await call("admin/retention/run", "POST", plat.cookie)).s, 200);
});

// --- AUTH-6 -------------------------------------------------------------------
function png(v: number): Buffer {
  const chunk = (t: string, b: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); const tb = Buffer.concat([Buffer.from(t), b]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc32(tb)); return Buffer.concat([l, tb, c]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(1, 0); h.writeUInt32BE(1, 4); h[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", h), chunk("IDAT", deflateSync(Buffer.from([0, v]))), chunk("IEND", Buffer.alloc(0))]);
}
async function delivery() {
  const { invoice } = await shopWithBill();
  const p = (await pool.query("INSERT INTO promises(invoice_id,amount,promised_date,status,confirmation_source) VALUES($1,100,$2,'LOCKED','retailer-link') RETURNING id", [invoice, D(3)])).rows[0].id;
  return Number((await pool.query("INSERT INTO deliveries(promise_id,delivery_date,products,price,evidence) VALUES($1,$2,'x',1,'') RETURNING id", [p, D(-1)])).rows[0].id);
}
async function upload(cookie: string, id: number, bytes: Buffer): Promise<Out> {
  const m = await import("../app/api/deliveries/[id]/photo/route.ts");
  const f = new FormData(); f.set("photo", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "a.png");
  const r = await m.POST(new Request(`http://localhost/api/deliveries/${id}/photo`, withCsrf({ method: "POST", headers: { cookie }, body: f })), { params: Promise.resolve({ id: String(id) }) });
  return { s: r.status, b: await r.json() };
}
test("AUTH-6: a delivery photo is never replaced; the same photo again is a success", async () => {
  const d = await delivery();
  assert.equal((await upload(owner.cookie, d, png(10))).s, 201);
  const again = await upload(owner.cookie, d, png(10));
  assert.equal(again.s, 200);
  assert.equal(again.b.duplicate, true);
  assert.equal((await upload(staff.cookie, d, png(200))).s, 409);
  assert.ok((await pool.query("SELECT png FROM delivery_photos WHERE delivery_id=$1", [d])).rows[0].png.equals(png(10)));
});
test("AUTH-6: parallel different photos keep exactly one", async () => {
  const d = await delivery();
  const rs = await Promise.all([1, 2, 3].map((v) => upload(staff.cookie, d, png(v))));
  assert.deepEqual(rs.map((r) => r.s).sort(), [201, 409, 409]);
});
test("AUTH-6: a new upload never hides an original photo kept as a file", async () => {
  const d = await delivery();
  const ref = saveEvidencePhoto(d, png(7));
  await pool.query("UPDATE deliveries SET evidence_type='photo', evidence_photo_path=$2 WHERE id=$1", [d, ref]);
  assert.equal((await upload(staff.cookie, d, png(8))).s, 409);
  assert.equal((await upload(staff.cookie, d, png(7))).s, 200);
  assert.equal((await pool.query("SELECT 1 FROM delivery_photos WHERE delivery_id=$1", [d])).rowCount, 0);
  assert.equal((await pool.query("SELECT evidence_photo_path p FROM deliveries WHERE id=$1", [d])).rows[0].p, ref);
});

// --- AUTH-7 / F5 ---------------------------------------------------------------
test("AUTH-7: a mobile username is stored in its 01 form and can sign in with any spelling", async () => {
  const c = await call("users", "POST", owner.cookie, { username: "+8801744444444", password: "temp-password-1", role: "staff" });
  assert.equal(c.s, 201);
  assert.equal(c.b.user.username, "01744444444", "the owner sees the stored name");
  for (const u of ["8801744444444", "01744444444", "+8801744444444"]) assert.equal((await login(u, "temp-password-1", "9.9.9.4")).s, 200, u);
  assert.equal((await call("users", "POST", owner.cookie, { username: "8801744444444", password: "temp-password-1" })).s, 409);
});
test("AUTH-7: an account already stored as 880… can sign in, with one shared lockout counter", async () => {
  await db.createUser("8801744444455", auth.hashPassword("temp-password-1"), "staff", 1);
  assert.equal((await login("8801744444455", "temp-password-1", "9.9.9.5")).s, 200);
  assert.equal((await login("8801744444455", "bad", "9.9.9.5")).s, 401);
  assert.ok(await db.getLoginAttempt("01744444455", "9.9.9.5"), "counted on the canonical name");
  assert.equal(await db.getLoginAttempt("8801744444455", "9.9.9.5"), null);
  assert.equal((await call("users", "POST", owner.cookie, { username: "01744444455", password: "temp-password-1" })).s, 409,
    "the 01 form is taken by the older 880 row; a second account would shadow it");
});

// --- AUTH-8 … AUTH-11 ------------------------------------------------------------
test("AUTH-8: snapshots follow the office-report role, like ageing", async () => {
  assert.equal((await call("snapshots", "GET", staff.cookie)).s, 403);
  assert.equal((await call("snapshots", "GET", owner.cookie)).s, 200);
});

test("AUTH-9: suspending or releasing a workspace ends retailer sessions and links for good", async () => {
  for (const action of ["suspend", "release_mobile"] as const) {
    const mobile = action === "suspend" ? "01799000001" : "01799000002";
    const dist = (await pool.query("INSERT INTO distributors(name,status,owner_mobile) VALUES($1,'trial',$2) RETURNING id", ["WS " + action, mobile])).rows[0].id;
    await db.createUser(mobile, auth.hashPassword("passw0rd1"), "admin", dist);
    const { shop } = await shopWithBill(5000, dist);
    const other = await shopWithBill();
    await links.createRetailerSessionToken(shop);
    await links.createRetailerSessionToken(other.shop);
    const { token } = await links.mintRetailerLink(shop);
    await db.decideWorkspace({ distributorId: dist, actorUserId: owner.id, action, reason: "testing" });
    assert.equal((await pool.query("SELECT 1 FROM retailer_sessions WHERE shop_id=$1", [shop])).rowCount, 0);
    assert.equal((await pool.query("SELECT 1 FROM retailer_sessions WHERE shop_id=$1", [other.shop])).rowCount, 1, "other workspaces are untouched");
    await db.decideWorkspace({ distributorId: dist, actorUserId: owner.id, action: "unsuspend", reason: "testing" });
    assert.equal(await links.peekRetailerLinkToken(token), null, action);
  }
});

test("AUTH-10: a made-up first X-Forwarded-For hop does not buy a fresh receipt-check budget", () => {
  receipts.resetReceiptVerifyRateLimiter();
  const hit = (xff: string) => receipts.checkReceiptVerifyRateLimit(receipts.receiptVerifyClientKey(new Request("http://x/", { headers: { "x-forwarded-for": xff } }))).allowed;
  for (let k = 0; k < receipts.RECEIPT_VERIFY_RATE_LIMIT_MAX; k++) assert.equal(hit("5.5.5.5"), true);
  for (let k = 0; k < 20; k++) assert.equal(hit(`1.1.1.${k}, 5.5.5.5`), false);
  receipts.resetReceiptVerifyRateLimiter();
});
test("AUTH-10: the receipt-check counter map is pruned and bounded", () => {
  receipts.resetReceiptVerifyRateLimiter();
  const t0 = 1_000_000;
  for (let k = 0; k < receipts.RECEIPT_VERIFY_MAX_CLIENTS + 50; k++) receipts.checkReceiptVerifyRateLimit("c" + k, t0);
  assert.ok(receipts.receiptVerifyClientCount() <= receipts.RECEIPT_VERIFY_MAX_CLIENTS);
  receipts.checkReceiptVerifyRateLimit("later", t0 + receipts.RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS + 1);
  assert.equal(receipts.receiptVerifyClientCount(), 1, "expired clients are dropped");
  receipts.resetReceiptVerifyRateLimiter();
});

test("AUTH-11: a malformed dispute id is 404, never some other dispute", async () => {
  const { invoice } = await shopWithBill();
  await db.openDispute(invoice, "goods missing", "OTHER");
  const id = (await pool.query("SELECT id FROM disputes WHERE invoice_id=$1", [invoice])).rows[0].id;
  for (const bad of ["abc", "0", "-1", "1.5", "99999999999"]) assert.equal((await call("disputes/[id]", "GET", owner.cookie, undefined, { params: { id: bad } })).s, 404, bad);
  assert.equal((await call("disputes/[id]", "GET", owner.cookie, undefined, { params: { id: String(id) } })).b.id, id);
});

// --- F4 / F12 --------------------------------------------------------------------
test("F4: a 300-character contact note is saved from both forms", async () => {
  const { shop, invoice } = await shopWithBill();
  const note = "ন".repeat(300);
  assert.equal((await call("shops/[id]/details", "POST", staff.cookie, { contactNote: note }, { params: { id: String(shop) } })).s, 200);
  assert.equal((await call("shops/[id]/details", "POST", staff.cookie, { contactNote: note + "x" }, { params: { id: String(shop) } })).s, 400);
  const r = await saveReview(1, staff.id, { invoiceId: invoice, version: 1, key: randomUUID(), result: "contact_changed", preferredContact: "whatsapp",
    channel: "in_person", identity: "verified", initiatedBy: "retailer", note: "n".repeat(300) });
  assert.equal(r.status, 201);
});
test("F12: rescheduling our commitment to an impossible date is a plain 400", async () => {
  const { shop } = await shopWithBill();
  const c = await createDistributorCommitment(1, owner.id, { shopId: shop, kind: "visit", description: "Visit the shop", dueDate: D(3) });
  for (const bad of ["2026-02-31", "2026-13-01", "tomorrow"])
    assert.equal((await updateDistributorCommitment(1, owner.id, Number(c.id), { action: "reschedule", dueDate: bad, note: "van broke" })).status, 400, bad);
  assert.equal((await updateDistributorCommitment(1, owner.id, Number(c.id), { action: "reschedule", dueDate: D(5), note: "van broke" })).status, 200);
});

// --- F16 ---------------------------------------------------------------------------
test("F16: timestamps are dated on the Dhaka calendar; plain dates are left alone", () => {
  assert.equal(dates.dhakaDateOf("2026-12-21T20:30:00.000Z"), "2026-12-22");
  assert.equal(dates.dhakaDateOf(new Date("2026-12-21T17:59:59Z")), "2026-12-21");
  assert.equal(dates.dhakaDateOf("2026-12-21 20:30:00.123+00"), "2026-12-22", "Postgres text form");
  assert.equal(dates.dhakaDateOf("2026-12-21"), "2026-12-21");
  assert.equal(dates.dhakaDateOf(null), "");
  assert.equal(dates.dhakaDateOf("not a date"), "not a date");
  const at = "2026-12-21T20:30:00.000Z";
  const s = buildContactStatus({ shopId: 1, phone: "01711000000", optedOutAt: at, window: { openMin: 0, closeMin: 1440 } as never, now: new Date() });
  assert.match(s.blocks[0]!.detail, /2026-12-22/);
  assert.match(practiceConsentGate({ calls_allowed: 0, channel: "retailer-link", withdrawn_at: at }).reason, /2026-12-22/);
});

// --- F17 / F18 -----------------------------------------------------------------------
test("F17: an SR's proposed date must be today or later and the amount within the bill", async () => {
  const { shop, invoice } = await shopWithBill(5000);
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'SEC-X',2000,$2)", [shop, D(-1)]);
  const route = await db.createRoute(1, "Sec route", sr.id);
  await db.assignShopsToRoute(1, route, [shop]);
  const visit = (b: object) => call("sr/visits", "POST", sr.cookie, { shopId: shop, invoiceId: invoice, outcome: "proposed_date", proposedAmount: 1000, proposedDate: D(2), ...b });
  assert.equal((await visit({ proposedDate: "2020-01-01" })).s, 400);
  const over = await visit({ proposedAmount: 9999999 });
  assert.equal(over.s, 400);
  assert.match(over.b.error, /5,000/);
  assert.equal((await visit({ invoiceId: null, proposedAmount: 7001 })).s, 400, "no bill chosen: capped at the shop's total");
  assert.equal((await visit({ invoiceId: null, proposedAmount: 7000 })).s, 201);
  assert.equal((await visit({ proposedDate: D(0), proposedAmount: 5000 })).s, 201);
  assert.equal((await visit({ outcome: "refused", proposedAmount: null, proposedDate: null })).s, 201);

  // F18: a retry with the same key returns the first visit and one contact.
  const events = async () => Number((await pool.query("SELECT count(*) n FROM contact_events WHERE shop_id=$1 AND event_type='sr_visit'", [shop])).rows[0].n);
  const start = await events(), key = randomUUID();
  const first = await visit({ idempotencyKey: key });
  const second = await visit({ idempotencyKey: key });
  assert.equal(first.s, 201);
  assert.equal(second.s, 200);
  assert.equal(second.b.id, first.b.id);
  assert.equal(second.b.duplicate, true);
  assert.equal(await events(), start + 1);
  assert.equal((await visit({ idempotencyKey: key, proposedAmount: 900 })).s, 409, "one key, one visit");
  const race = randomUUID();
  const rs = await Promise.all([1, 2, 3].map(() => visit({ idempotencyKey: race })));
  assert.equal(new Set(rs.map((r) => r.b.id)).size, 1);
  assert.equal(await events(), start + 2);
});

// --- T1 ----------------------------------------------------------------------------
test("T1: provider keys of the machine never reach a test", () => {
  const run = (args: string[]) => spawnSync(process.execPath, args, { env: { ...process.env, GROQ_API_KEY: "machine-key", TWILIO_AUTH_TOKEN: "machine-token" }, encoding: "utf8" });
  const probe = "console.log(JSON.stringify([process.env.GROQ_API_KEY ?? null, process.env.TWILIO_AUTH_TOKEN ?? null]))";
  assert.equal(run(["--import", "./tests/no-provider-env.mjs", "-e", probe]).stdout.trim(), "[null,null]");
  assert.match(src("tests/pg-test-setup.mjs"), /import "\.\/no-provider-env\.mjs"/);
  assert.match(JSON.parse(src("package.json")).scripts.test, /--import \.\/tests\/no-provider-env\.mjs/);
});

// --- pre-merge review of v0.28.0 -------------------------------------------------
test("CONSENT-1: an opt-out that a staff switch overwrote before v0.28.0 is respected again, until the retailer says yes", async () => {
  for (const on of [true, false]) {
    const { shop } = await shopWithBill();
    await db.setPermission(shop, false, { capturedBy: "retailer", channel: "retailer-link" });
    await db.setPermission(shop, on, { capturedBy: "sec-staff", channel: "staff-toggle" }); // what the old route wrote
    assert.equal(await optedOut(shop), true);
    assert.equal((await call("retailer/links", "POST", staff.cookie, { shopId: shop })).s, 409);
    const attested = { shopId: shop, allowed: true, attestedChannel: "retailer-in-person", evidence: "Said yes at the counter, 22 Dec" };
    assert.equal((await call("permissions", "POST", staff.cookie, attested)).s, 403);
    assert.equal((await call("permissions", "POST", owner.cookie, attested)).s, 200);
    assert.equal(await optedOut(shop), false);
  }
  const never = await shopWithBill();
  await db.setPermission(never.shop, true, { capturedBy: "sec-staff", channel: "staff-toggle" });
  assert.equal(await optedOut(never.shop), false, "a plain staff switch on a shop that never refused is not an opt-out");
});
test("OPS-B: a restored opt-out shows the day the retailer refused, not the day staff switched calls on", async () => {
  const { contactStatusForShops } = await import("../lib/contact-status.ts"), { shop } = await shopWithBill();
  await db.setPermission(shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  const said = (await pool.query("SELECT recorded_at FROM consent_events WHERE shop_id=$1 AND NOT allowed ORDER BY id DESC LIMIT 1", [shop])).rows[0].recorded_at;
  await db.setPermission(shop, true, { capturedBy: "sec-staff", channel: "staff-toggle" });
  await pool.query("UPDATE shop_permissions SET captured_at=now()+interval '30 days' WHERE shop_id=$1", [shop]);
  const tenant = (await pool.query("SELECT distributor_id AS d FROM shops WHERE id=$1", [shop])).rows[0].d;
  const s = (await contactStatusForShops(tenant, [shop])).get(shop)!;
  assert.deepEqual([s.optedOut, s.optedOutAt], [true, new Date(said).toISOString()]);
});
test("CONSENT-2: an in-person answer is refused for every opted-out retailer, relabelled ones included", async () => {
  const { shop, invoice } = await shopWithBill();
  const id = (await pool.query("INSERT INTO commitment_proposals(distributor_id,shop_id,invoice_id,amount,promised_date,proposed_by,request_key,channel,recorded_by,balance_version) VALUES(1,$1,$2,1000,$3,'distributor',$5,'visit',$4,1) RETURNING id",
    [shop, invoice, D(3), staff.id, (await import("node:crypto")).randomUUID()])).rows[0].id;
  await db.setPermission(shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  await db.setPermission(shop, false, { capturedBy: "sec-staff", channel: "staff-toggle" });
  const mod = await import("../app/api/proposals/[id]/in-person/route.ts");
  const res = await mod.POST(new Request("http://localhost/x", withCsrf({ method: "POST", headers: { "Content-Type": "application/json", cookie: staff.cookie }, body: JSON.stringify({ decision: "confirm", typedAmount: "1000" }) })), { params: Promise.resolve({ id: String(id) }) });
  assert.equal(res.status, 403);
  assert.equal((await pool.query("SELECT count(*)::int n FROM promises WHERE invoice_id=$1", [invoice])).rows[0].n, 0);
});
