// v0.24.0 overhaul code fixes — regression tests.
// 1. Legacy dispute-resolve omitting outcome skipped outcome+reason.
// 2. Legacy follow-up omitting channel stored dispute/proposal
//    outcomes with no identity check.
// 3. Staff could record "Withdrawn by retailer" with no retailer act.
// 4. Bookkeeping gate missing on the new mutations.
// 5. Evidence uploads uncapped (body bytes + per-dispute totals).
// 6. TTS HMAC fell back to a known constant.
// DB tests use an isolated schema and skip when DATABASE_URL is unset;
// the pure tests run either way.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
// saveReview enforces quiet hours server-side; keep the window open.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";

const hasDb = Boolean(process.env.DATABASE_URL);
let schema: string | undefined;
let db: typeof import("../lib/db.ts");
if (hasDb) {
  const setup = await import("./pg-test-setup.mjs");
  ({ schema, db } = await setup.setupTestSchema("overhaul_fixes_0240"));
}
const dbTest = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !hasDb && "DATABASE_URL not set" }, fn);

const D = await import("../lib/disputes.ts");
const tts = await import("../lib/tts-audio.ts");

// --- 6: TTS HMAC fallback ---------------------------------------------------
test("6: TTS audio id never uses the known fallback constant", () => {
  const prev = process.env.RETAILER_LINK_SECRET;
  try {
    delete process.env.RETAILER_LINK_SECRET;
    const id = tts.audioIdForText("বাকি ৩০,০০০ টাকা");
    const knownConstant = createHmac("sha256", "duemate-tts-local")
      .update("বাকি ৩০,০০০ টাকা").digest("hex").slice(0, 16);
    assert.notEqual(id, knownConstant, "anyone could recompute the old constant");
    assert.equal(tts.audioIdForText("বাকি ৩০,০০০ টাকা"), id, "stable within the process");
    process.env.RETAILER_LINK_SECRET = "test-secret-for-tts";
    assert.equal(
      tts.audioIdForText("বাকি ৩০,০০০ টাকা"),
      createHmac("sha256", "test-secret-for-tts").update("বাকি ৩০,০০০ টাকা").digest("hex").slice(0, 16),
      "configured secret keys the id");
  } finally {
    if (prev === undefined) delete process.env.RETAILER_LINK_SECRET;
    else process.env.RETAILER_LINK_SECRET = prev;
  }
});

// --- 5a: capped body read ---------------------------------------------------
test("5: evidence body cap holds without a Content-Length header", async () => {
  const chunk = new Uint8Array(64 * 1024).fill(7);
  const stream = new ReadableStream({
    start(c) { for (let i = 0; i < 40; i++) c.enqueue(chunk); c.close(); },
  });
  const req = new Request("http://localhost/api/disputes/1/evidence", {
    method: "POST", body: stream, duplex: "half",
  } as RequestInit);
  assert.equal(req.headers.get("content-length"), null);
  assert.equal(await D.readCappedBody(req), null, "2.5 MB streamed body is refused, not buffered");

  const small = new Request("http://localhost/api/disputes/1/evidence", {
    method: "POST", body: "note=hello",
  });
  assert.equal((await D.readCappedBody(small))?.toString(), "note=hello");
});

// --- 4 (source pin): every new mutation wires the gate ----------------------
test("4: new v0.24 mutations wire bookkeepingGate (source pin)", () => {
  const routes = [
    "commitments/route.ts", "commitments/[id]/route.ts",
    "proposals/[id]/route.ts", "disputes/[id]/route.ts",
    "disputes/[id]/evidence/route.ts",
    "retailer/disputes/[id]/evidence/route.ts",
  ];
  for (const r of routes) {
    const src = readFileSync(new URL(`../app/api/${r}`, import.meta.url), "utf8");
    assert.match(src, /bookkeepingGate\(/, `${r} must gate bookkeeping`);
  }
});

// --- DB fixtures --------------------------------------------------------------
// Resolve the pool per query: closeDb() during imports can end a captured pool (Node 22).
const pool = hasDb ? { query: (...a: unknown[]) => (db.getPool().query as (...x: unknown[]) => Promise<never>)(...a) } : null;
const { hashPassword } = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const plus = (n: number) => {
  const d = new Date(dhakaTodayISO() + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const json = (url: string, cookie: string, body?: unknown) =>
  new Request(url, withCsrf({ method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }));
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

async function fixture(slug: string) {
  const loginRoute = await import("../app/api/auth/login/route.ts");
  const dist = (await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [slug])).rows[0].id as number;
  const mkUser = async (username: string, role: string) => {
    const id = (await pool.query(
      "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,$4,now()) RETURNING id",
      [username, hashPassword("pass-" + username), role, dist])).rows[0].id as number;
    const r = await loginRoute.POST(json("http://localhost/api/auth/login", "", { username, password: "pass-" + username }));
    assert.equal(r.status, 200, `login ${username}`);
    const g = (r.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const cookie = (g?.call(r.headers)?.[0] ?? r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    return { id, role, cookie };
  };
  const owner = await mkUser(slug + "-owner", "admin");
  const staff = await mkUser(slug + "-staff", "staff");
  const shop = await db.createShop(slug + " Store", "01711" + String(100000 + dist).slice(-6), 60000, dist);
  const inv = (n: string, amount = 10000) => db.createInvoice(shop, n, amount, plus(10));
  return { dist, owner, staff, shop, inv };
}
const versionOf = async (invoiceId: number) =>
  Number((await pool.query("SELECT balance_version FROM invoice_financial_state WHERE id=$1", [invoiceId])).rows[0].balance_version);
const disputeStatus = async (id: number) =>
  (await pool.query("SELECT status FROM disputes WHERE id=$1", [id])).rows[0].status;

// --- 1 + 3: dispute decision --------------------------------------------------
dbTest("1: resolve route without outcome or reason decides nothing; with both it records the decision", async () => {
  const f = await fixture("fix1");
  const resolveRoute = await import("../app/api/disputes/resolve/route.ts");
  const i = await f.inv("FIX1-1");
  const id = await db.openDispute(i, "two cartons short", "DAMAGED_OR_MISSING", undefined, { openedBy: "retailer" });
  const post = (body: unknown) => resolveRoute.POST(json("http://localhost/api/disputes/resolve", f.owner.cookie, body));

  assert.equal((await post({ invoiceId: i, note: "agreed to deduct the short cartons" })).status, 400, "no outcome, no decision");
  assert.equal((await post({ invoiceId: i, outcome: "partly_upheld" })).status, 400, "no reason, no decision");
  assert.equal((await post({ invoiceId: i, outcome: "partly_upheld", note: "short" })).status, 400, "reason too short");
  assert.equal(await disputeStatus(id), "OPEN", "the bypass attempts left the case open");
  assert.equal(Number((await pool.query("SELECT count(*) FROM dispute_decisions WHERE dispute_id=$1", [id])).rows[0].count), 0);

  const ok = await post({ invoiceId: i, outcome: "partly_upheld", note: "Two cartons were short — deducting them" });
  assert.equal(ok.status, 200);
  const dec = (await pool.query("SELECT outcome, decision FROM dispute_decisions WHERE dispute_id=$1", [id])).rows[0];
  assert.equal(dec.outcome, "partly_upheld");
  assert.match(dec.decision, /Two cartons were short/);
});

dbTest("3: staff cannot record 'Withdrawn by retailer'", async () => {
  const f = await fixture("fix3");
  const i = await f.inv("FIX3-1");
  const id = await db.openDispute(i, "charged twice", "DUPLICATE_INVOICE", undefined, { openedBy: "retailer" });
  const r = await D.decideDispute(f.dist, f.owner, id, { outcome: "withdrawn", reason: "Retailer told us on the phone" });
  assert.equal(r.status, 403);
  assert.match(String(r.error), /Only the retailer can withdraw/);
  assert.equal(await disputeStatus(id), "OPEN");
  // The honest staff outcomes still work.
  assert.equal((await D.decideDispute(f.dist, f.owner, id, { outcome: "not_upheld", reason: "Invoice copy shows one charge" })).status, 200);
});

// --- 2: legacy follow-up --------------------------------------------------------
dbTest("2: legacy follow-up (no channel) cannot store dispute/proposal outcomes", async () => {
  const f = await fixture("fix2");
  const { saveReview } = await import("../lib/follow-up.ts");
  const i = await f.inv("FIX2-1");
  const v = await versionOf(i);
  const legacyDispute = await saveReview(f.dist, f.staff.id, {
    key: randomUUID(), invoiceId: i, version: v, result: "dispute", category: "OTHER", detail: "missing goods",
  });
  assert.equal(legacyDispute.status, 400, "dispute without channel+identity is refused");
  const legacyProposal = await saveReview(f.dist, f.staff.id, {
    key: randomUUID(), invoiceId: i, version: v, result: "proposal",
  });
  assert.equal(legacyProposal.status, 400, "proposal without channel+identity is refused");
  assert.equal(Number((await pool.query("SELECT count(*) FROM disputes WHERE invoice_id=$1", [i])).rows[0].count), 0, "no case opened");
  assert.equal(Number((await pool.query("SELECT count(*) FROM follow_up_reviews WHERE invoice_id=$1", [i])).rows[0].count), 0, "nothing stored");

  // Legacy non-account outcomes and the modern verified dispute still work.
  // (v0.25.0: the modern phone record needs the retailer's call permission.)
  await pool.query("INSERT INTO shop_permissions(shop_id,calls_allowed,channel,scope,consent_version,consent_granted_at,captured_by,captured_at) SELECT shop_id,true,'retailer-link','ai-calls','1',now(),'retailer',now() FROM invoices WHERE id=$1 ON CONFLICT (shop_id) DO NOTHING", [i]);
  assert.equal((await saveReview(f.dist, f.staff.id, {
    key: randomUUID(), invoiceId: i, version: v, result: "callback", date: plus(2),
  })).status, 201);
  assert.equal((await saveReview(f.dist, f.staff.id, {
    key: randomUUID(), invoiceId: i, version: await versionOf(i), result: "dispute",
    channel: "phone", identity: "verified", category: "OTHER", detail: "missing goods",
  })).status, 201);
  assert.equal(Number((await pool.query("SELECT count(*) FROM disputes WHERE invoice_id=$1 AND status='OPEN'", [i])).rows[0].count), 1);
});

// --- 4: bookkeeping gate on new mutations ---------------------------------------
dbTest("4: plan with bookkeeping off refuses the new mutations", async () => {
  const f = await fixture("fix4");
  const C = await import("../lib/commitments.ts");
  const plans = await import("../lib/plans.ts");
  const i = await f.inv("FIX4-1");
  const disputeId = await db.openDispute(i, "wrong price", "WRONG_AMOUNT", undefined, { openedBy: "retailer" });
  const i2 = await f.inv("FIX4-2");
  const proposal = await C.recordProposal(f.dist, f.staff.id, { invoiceId: i2, amount: 2000, date: plus(3), proposedBy: "distributor", channel: "visit" });
  assert.equal(proposal.status, 201);
  const commitment = await C.createDistributorCommitment(f.dist, f.staff.id, {
    shopId: f.shop, kind: "visit", description: "visit the shop", dueDate: plus(2),
  });
  assert.equal(commitment.status, 201);

  const plan = await plans.createPlanVersion({
    code: "fix4-no-bookkeeping", name: "No Bookkeeping",
    features: { bookkeeping: false, retailer_links: true, ai_negotiation: true, bkash_links: true },
    createdBy: "test",
  });
  await plans.assignPlan({ distributorId: f.dist, planId: plan.id, actor: "platform:test" });

  const commitmentsRoute = await import("../app/api/commitments/route.ts");
  const commitmentIdRoute = await import("../app/api/commitments/[id]/route.ts");
  const proposalIdRoute = await import("../app/api/proposals/[id]/route.ts");
  const disputeIdRoute = await import("../app/api/disputes/[id]/route.ts");
  const evidenceRoute = await import("../app/api/disputes/[id]/evidence/route.ts");

  const attempts: [string, Response][] = [
    ["commitment create", await commitmentsRoute.POST(json("http://localhost/api/commitments", f.staff.cookie,
      { shopId: f.shop, kind: "visit", description: "another visit", dueDate: plus(2) }))],
    ["commitment update", await commitmentIdRoute.POST(json(`http://localhost/api/commitments/${commitment.id}`, f.staff.cookie,
      { action: "done", note: "done" }), ctx(Number(commitment.id)))],
    ["proposal withdraw", await proposalIdRoute.POST(json(`http://localhost/api/proposals/${proposal.proposalId}`, f.staff.cookie,
      { action: "withdraw" }), ctx(Number(proposal.proposalId)))],
    ["dispute assign", await disputeIdRoute.POST(json(`http://localhost/api/disputes/${disputeId}`, f.owner.cookie,
      { action: "assign", userId: f.owner.id }), ctx(disputeId))],
    ["dispute evidence note", await disputeIdRoute.POST(json(`http://localhost/api/disputes/${disputeId}`, f.staff.cookie,
      { action: "evidence", note: "a note" }), ctx(disputeId))],
  ];
  const form = new FormData();
  form.set("note", "photo note");
  attempts.push(["dispute evidence upload", await evidenceRoute.POST(
    new Request(`http://localhost/api/disputes/${disputeId}/evidence`,
      withCsrf({ method: "POST", headers: { cookie: f.staff.cookie }, body: form })), ctx(disputeId))]);

  for (const [name, res] of attempts) assert.equal(res.status, 403, `${name} is gated`);
  assert.equal(await disputeStatus(disputeId), "OPEN", "nothing mutated behind the gate");
});

// --- 5b: per-dispute evidence caps ------------------------------------------------
dbTest("5: per-dispute evidence caps bound items and photos", async () => {
  const f = await fixture("fix5");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

  const i = await f.inv("FIX5-1");
  const id = await db.openDispute(i, "delivery missing", "DELIVERY", undefined, { openedBy: "retailer" });
  for (let n = 0; n < D.EVIDENCE_MAX_PHOTOS; n++)
    assert.equal((await D.addDisputeEvidence({ tenant: f.dist, actor: "staff:1" }, id, "", png)).status, 201);
  const overPhoto = await D.addDisputeEvidence({ tenant: f.dist, actor: "staff:1" }, id, "", png);
  assert.equal(overPhoto.status, 409, "photo cap reached");
  assert.equal((await D.addDisputeEvidence({ tenant: f.dist, actor: "staff:1" }, id, "a written note still fits", null)).status, 201);

  const i2 = await f.inv("FIX5-2");
  const id2 = await db.openDispute(i2, "wrong goods", "OTHER", undefined, { openedBy: "retailer" });
  await pool.query(
    `INSERT INTO dispute_evidence(dispute_id, added_by, note)
     SELECT $1, 'retailer', 'note ' || g FROM generate_series(1, $2) g`,
    [id2, D.EVIDENCE_MAX_ITEMS]);
  const overItem = await D.addDisputeEvidence({ tenant: f.dist, actor: "staff:1" }, id2, "one note too many", null);
  assert.equal(overItem.status, 409, "item cap reached");
});

// --- UI/API follow-through -------------------------------------------------
test("7: staff-attested consent is recordable with evidence; decline is visible", () => {
  const perm = readFileSync(new URL("../app/api/permissions/route.ts", import.meta.url), "utf8");
  assert.match(perm, /attestedChannel/);
  assert.match(perm, /retailer-in-person/);
  assert.match(perm, /evidence\.length < 8/);
  const panel = readFileSync(new URL("../app/PolicyPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /Record retailer agreed \(attested\)/);
  const card = readFileSync(new URL("../app/DisputeResolveCard.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(card, /\["withdrawn", "Retailer withdrew the dispute"\],\n\];/);
  const call = readFileSync(new URL("../app/CallPanel.tsx", import.meta.url), "utf8");
  // Sample-script panel is practice material: no live dispute controls.
  assert.doesNotMatch(call, /\/api\/disputes/);
  assert.match(call, /Practice only/);
});

// Registered last: Node 22 can run early tests + after hooks while the
// module is still evaluating top-level awaits, dropping the schema early.
if (hasDb) after(async () => { const setup = await import("./pg-test-setup.mjs"); await setup.teardownTestSchema(schema!, db); });
