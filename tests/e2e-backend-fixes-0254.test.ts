// Backend/logic fixes from the v0.25.3 live E2E (items 2, 3, 4, 6, 8):
// 2  can-be-collected excludes paused/human-held bills; follow-up
//    ranking puts held bills last however overdue/large they are.
// 3  add-shop refuses a typed phone that is not a Bangladeshi mobile;
//    the duplicate-phone warning says plainly what sharing means.
// 4  bKash query backoff runs ~30s in the callback, a parked
//    pending_verification attempt auto-rechecks itself, and pending
//    bKash money is visible in Today/pending-checks data.
// 6  verified totals agree across ageing/impact/plan/today/close-out/
//    routes, settled invoices included; a sample workspace's impact
//    is excluded with honest sample wording, never shown as measured.
// 8  the only active admin cannot be disabled (server guard + UI).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("e2e_backend_fixes_0254");
const pool = db.getPool();

process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
process.env.BKASH_SANDBOX = "false";
process.env.BKASH_QUERY_RETRY_DELAYS_MS = ""; // no in-callback retries: park, then auto-recheck
process.env.BKASH_AUTO_RECHECK_DELAYS_MS = "10,50";

const auth = await import("../lib/auth.ts");
const money = await import("../lib/money.ts");
const rules = await import("../lib/rules.ts");
const phones = await import("../lib/phones.ts");
const bkashVerify = await import("../lib/bkash-verify.ts");
const impact = await import("../lib/impact.ts");
const intelligenceDb = await import("../lib/intelligence-db.ts");
const today = await import("../lib/today.ts");
const followUpCase = await import("../lib/follow-up-case.ts");
const shopProfile = await import("../lib/shop-profile.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const userIdRoute = await import("../app/api/users/[id]/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ["BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY", "BKASH_APP_SECRET",
    "BKASH_SANDBOX", "BKASH_QUERY_RETRY_DELAYS_MS", "BKASH_AUTO_RECHECK_DELAYS_MS"])
    delete process.env[k];
  await teardownTestSchema(schema, db);
});

const TODAY = "2026-12-20";
let dist = 0, sampleDist = 0, ownerId = 0, cookie = "";
let shop = 0, invLive = 0, invHuman = 0;

function cookieOf(res: Response): string {
  const raw = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0]!;
}
function req(url: string, body: unknown, method = "POST"): Request {
  const headers = new Headers({ "Content-Type": "application/json", cookie });
  return new Request(url, withCsrf({ method, headers, body: JSON.stringify(body) }));
}

test("fixtures", async () => {
  dist = Number((await pool.query(
    "INSERT INTO distributors(name) VALUES('Fixes Distributor') RETURNING id")).rows[0].id);
  sampleDist = Number((await pool.query(
    "INSERT INTO distributors(name,is_demo) VALUES('DueMate sample distributor',true) RETURNING id")).rows[0].id);
  ownerId = await db.createUser("fixes-owner", auth.hashPassword("ownerpass1"), "admin", dist);
  await db.setUserPassword(ownerId, auth.hashPassword("ownerpass1"), new Date().toISOString());
  const login = await loginRoute.POST(new Request("http://localhost/api/auth/login", withCsrf({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "fixes-owner", password: "ownerpass1" }),
  })));
  assert.equal(login.status, 200);
  cookie = cookieOf(login);
  assert.ok(cookie);

  shop = await db.createShop("Fixes Shop", "01710000401", 50000, dist);
  invLive = await db.createInvoice(shop, "FIX-LIVE", 10000, "2026-12-01");
  invHuman = await db.createInvoice(shop, "FIX-HUMAN", 20000, "2026-12-01");
  const invPartial = await db.createInvoice(shop, "FIX-PARTIAL", 8000, "2026-12-01");
  const invSettled = await db.createInvoice(shop, "FIX-SETTLED", 5000, "2026-12-01");
  await pool.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,'Retailer requested human help. Collection paused.')", [invHuman]);
  await pool.query(
    `INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched,environment,paid_at)
     VALUES($1,$2,3000,'CASH','partial',true,'operational','2026-12-10'),
           ($3,$2,5000,'CASH','settled',true,'operational','2026-12-10')`,
    [invPartial, shop, invSettled]);
  await pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [invSettled]);
});

// ---------------------------------------------------------------- item 2
test("2: can-be-collected excludes the human-held bill everywhere", async () => {
  const byShop = await money.moneyByShop(dist, TODAY);
  const m = money.totalPosition(byShop.values());
  assert.equal(m.owed, 35000, "owed still counts the held bill — never hidden");
  assert.equal(m.collectible, 15000, "held 20000 is not can-be-collected");
  assert.equal(m.on_hold, 20000);
  assert.equal(m.overdue, 15000);
  assert.equal(m.owed, m.collectible + m.disputed + m.on_hold);

  const ageing = await db.ageingReport(dist, { asOf: TODAY });
  const sum = (k: string) => ageing.reduce((a: number, r: Record<string, unknown>) => a + Number(r[k]), 0);
  assert.equal(sum("outstanding"), 15000, "ageing outstanding excludes held");
  assert.equal(sum("held"), 20000, "ageing held includes the human-held bill");
  assert.equal(sum("total_remainder"), 35000);

  const ledger = await db.exportLedgerRows(dist, TODAY);
  assert.equal(ledger.reduce((a: number, r: Record<string, unknown>) => a + Number(r.outstanding), 0), 15000);
  assert.equal(ledger.reduce((a: number, r: Record<string, unknown>) => a + Number(r.held_remainder), 0), 20000);

  const profile = await shopProfile.shopProfile(dist, shop, "admin");
  assert.equal(profile!.money.outstanding, 15000, "shop profile outstanding excludes held");
  assert.equal(profile!.money.overdue, 15000);

  const routes = await db.routeSummaries(dist, TODAY);
  assert.equal(routes.reduce((a: number, r: Record<string, unknown>) => a + Number(r.overdue_amount), 0), 15000,
    "routes overdue excludes held");

  const kase = await followUpCase.loadFollowUpCase(dist, invHuman, TODAY, false);
  assert.equal(kase!.canCollect, false, "follow-up page: nothing may be asked on a human-held bill");
  assert.equal(kase!.canCall, false);
  assert.ok(kase!.blocks.some((b) => b.key === "held" && b.blocksCollection));
});

test("2: follow-up ranking puts held bills last, however overdue or large", () => {
  const ranked = rules.prioritise([
    { amount: 999999, dueDateISO: "2026-01-01", keptPromises: 0, totalPromises: 0, disputeOpen: false, held: true },
    { amount: 100, dueDateISO: "2027-06-01", keptPromises: 0, totalPromises: 0, disputeOpen: false },
    { amount: 5000, dueDateISO: "2026-12-01", keptPromises: 0, totalPromises: 0, disputeOpen: false },
    { amount: 888888, dueDateISO: "2026-01-01", keptPromises: 0, totalPromises: 0, disputeOpen: true, held: true },
  ], TODAY);
  assert.deepEqual(ranked.map((r) => r.index), [2, 1, 0, 3],
    "every live bill outranks every held bill, even a live bill scoring 0");
  assert.match(ranked[2]!.reason, /Collection paused/);
  assert.match(ranked[3]!.reason, /Dispute open/);
  const byAmount = rules.orderQueue(
    [
      { amount: 999999, dueDateISO: "2026-01-01", disputeOpen: false, held: true },
      { amount: 100, dueDateISO: "2027-06-01", disputeOpen: false },
    ],
    rules.prioritise([
      { amount: 999999, dueDateISO: "2026-01-01", keptPromises: 0, totalPromises: 0, disputeOpen: false, held: true },
      { amount: 100, dueDateISO: "2027-06-01", keptPromises: 0, totalPromises: 0, disputeOpen: false },
    ], TODAY),
    "amount");
  assert.deepEqual(byAmount.map((r) => r.index), [1, 0], "held last in amount order too");
});

// ---------------------------------------------------------------- item 6
test("6: verified totals agree across ageing/impact/plan/today/close-out/routes, settled included", async () => {
  const ageing = await db.ageingReport(dist, { asOf: TODAY });
  assert.equal(ageing.reduce((a: number, r: Record<string, unknown>) => a + Number(r.verified_paid), 0), 8000,
    "ageing verified includes the settled invoice's 5000");

  const received = await money.verifiedReceived(dist, "2026-12-01", TODAY);
  assert.equal(received.amount, 8000, "today verified (paid_at basis)");

  const measured = await impact.measuredImpact(dist, "2026-12-01", TODAY);
  assert.equal(measured.demoExcluded, false);
  assert.equal(measured.metrics!.find((x) => x.definition.key === "verified_received")!.value, 8000,
    "impact verified for the same period");

  const plan = await intelligenceDb.impactReport(dist);
  assert.equal(Number(plan.verified_received), 8000, "plan/business verified all-time");

  const sources = await intelligenceDb.periodSources(dist, "2026-11-30", TODAY);
  assert.equal(sources.verifiedAllocations, 8000, "close-out verified for the period");

  const routes = await db.routeSummaries(dist, TODAY);
  assert.equal(routes.reduce((a: number, r: Record<string, unknown>) => a + Number(r.verified_last_30), 0), 8000,
    "routes verified last 30 days");

  const ledger = await db.exportLedgerRows(dist, TODAY);
  assert.equal(ledger.reduce((a: number, r: Record<string, unknown>) => a + Number(r.verified_paid), 0), 8000,
    "ledger export verified");
});

test("6: sample workspace impact is excluded with honest sample wording", async () => {
  const measured = await impact.measuredImpact(sampleDist, "2026-12-01", TODAY);
  assert.equal(measured.demoExcluded, true, "sample workspace on the live DB is still sample data");
  assert.equal(measured.metrics, null, "withheld, not shown as measured performance");
  assert.match(measured.demoNote ?? "", /sample/i);
  const plan = await intelligenceDb.impactReport(sampleDist);
  assert.equal(plan.demoExcluded, true);
  assert.equal(plan.verified_received, null);
  assert.match(plan.demoNote ?? "", /sample/i);
});

// ---------------------------------------------------------------- item 3
test("3: add-shop refuses a non-Bangladeshi-mobile phone, blank stays allowed", async () => {
  assert.equal(phones.isUsableBDPhone("01712345678"), true);
  assert.equal(phones.isUsableBDPhone("+8801712345678"), true);
  assert.equal(phones.isUsableBDPhone("01012345678"), false, "010 is not a BD mobile prefix");
  assert.equal(phones.isUsableBDPhone("01212345678"), false);
  for (const phone of ["12345", "01012345678", "+8801012345678", "0171234567", "017123456789"]) {
    const res = await shopsRoute.POST(req("http://localhost/api/shops",
      { name: `Bad ${phone}`, phone }));
    assert.equal(res.status, 400, `${phone} refused`);
    assert.match((await res.json()).error, /Bangladeshi mobile/);
  }
  assert.ok(!(await db.listShops(dist)).some((s) => s.name.startsWith("Bad ")),
    "no shop was created with a wrong number");
  const blank = await shopsRoute.POST(req("http://localhost/api/shops",
    { name: "No Phone Yet", phone: "" }));
  assert.equal(blank.status, 201, "blank phone is legitimate, warned only");
  assert.equal((await blank.json()).warning, phones.PHONE_WARNING);
});

test("3: duplicate-phone warning is clear about what sharing means", async () => {
  const res = await shopsRoute.POST(req("http://localhost/api/shops",
    { name: "Same Number Other Shop", phone: "+8801710000401" }));
  assert.equal(res.status, 201, "same phone, different name still creates with a warning");
  const data = await res.json();
  // v0.28.0 (AUTH-3): own workspace only, and no claim of a shared limit.
  assert.match(data.warning, /Another of your shops already uses this phone number/);
  assert.doesNotMatch(data.warning, /share one weekly limit/);
  assert.deepEqual(data.warnings, [phones.DUPLICATE_PHONE_WARNING]);
});

// ---------------------------------------------------------------- item 4
test("4: bKash callback backoff runs about 30 seconds by default", () => {
  const saved = process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  delete process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  try {
    const delays = bkashVerify.bkashQueryRetryDelaysMs();
    const total = delays.reduce((a, b) => a + b, 0);
    assert.ok(total >= 25000 && total <= 35000, `default backoff ~30s, got ${total}ms`);
    assert.ok(delays.length >= 5, "several re-queries, not one long sleep");
  } finally {
    process.env.BKASH_QUERY_RETRY_DELAYS_MS = saved;
  }
});

test("4: pending bKash money shows in Today and pending-checks data", async () => {
  const attempt = await db.createPaymentAttempt(invLive, 700);
  await pool.query("UPDATE payment_attempts SET status='pending_verification', bkash_payment_id='TR-PENDING-1' WHERE id=$1", [attempt.id]);
  try {
    const actions = await today.todayActions(dist, TODAY, ownerId);
    const item = actions.find((a) => a.key === "bkash-pending");
    assert.ok(item, "Today lists the pending bKash payment");
    assert.equal(item!.count, 1);
    assert.equal(item!.amount, 700);
    const checks = await db.pendingChecks(dist);
    assert.equal(checks.bkashPendingN, 1);
    assert.equal(checks.bkashPendingSum, 700);
    const listed = await db.listBkashAttemptsNeedingVerification(dist);
    assert.ok(listed.some((a) => a.id === attempt.id && a.status === "pending_verification"));
  } finally {
    await pool.query("UPDATE payment_attempts SET status='failed' WHERE id=$1", [attempt.id]);
  }
});

test("4: a parked attempt auto-rechecks and settles without the owner", async () => {
  const bkashDist = Number((await pool.query(
    "INSERT INTO distributors(name) VALUES('Bkash Fixes') RETURNING id")).rows[0].id);
  const bkashShop = await db.createShop("Bkash Shop", "01710000402", 50000, bkashDist);
  const inv = await db.createInvoice(bkashShop, "FIX-BKASH", 100, "2026-12-20");
  const attempt = await db.createPaymentAttempt(inv, 100);
  await pool.query("UPDATE payment_attempts SET bkash_payment_id='TR-AUTO-1' WHERE id=$1", [attempt.id]);

  let queryCalls = 0;
  globalThis.fetch = (async (url: unknown, _init?: { body?: unknown }) => {
    const u = String(url);
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) json = { id_token: "tok", statusCode: "0000" };
    else if (u.includes("/checkout/execute"))
      json = { paymentID: "TR-AUTO-1", transactionStatus: "Completed", amount: "100", trxID: "TRX-EXEC", currency: "BDT", statusCode: "0000" };
    else if (u.includes("/payment/status")) {
      queryCalls++;
      json = queryCalls === 1
        ? { statusCode: "2033", statusMessage: "Transaction not found" }
        : { paymentID: "TR-AUTO-1", transactionStatus: "Completed", amount: "100", trxID: "TRX-AUTO-1", currency: "BDT", statusCode: "0000" };
    } else json = { statusCode: "0000" };
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const fresh = await db.getPaymentAttempt(attempt.id);
    const outcome = await bkashVerify.verifyBkashAttempt(fresh!);
    assert.equal(outcome.kind, "retryable", "2033 parks, never fails");
    assert.equal((await db.getPaymentAttempt(attempt.id))?.status, "pending_verification");
    assert.equal(bkashVerify.bkashAutoRecheckScheduled(attempt.id), true, "auto-recheck is scheduled");
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline &&
           (await db.getPaymentAttempt(attempt.id))?.status !== "verified")
      await new Promise((r) => setTimeout(r, 25));
    assert.equal((await db.getPaymentAttempt(attempt.id))?.status, "verified",
      "auto-recheck settled it on the fresh Completed proof, no owner tap");
    assert.ok(queryCalls >= 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------------------------------------------------------------- item 8
test("8: the only active admin cannot be disabled; with a second admin it can", async () => {
  // Owner is currently the sole admin of dist: server guard refuses.
  assert.equal(await db.disableUserIfNotSoleAdmin(ownerId, dist), false);
  assert.equal((await db.getUserById(ownerId))?.active, 1, "sole admin still active");
  // Route: disabling your own sole-admin account is refused too.
  const self = await userIdRoute.PATCH(
    req(`http://localhost/api/users/${ownerId}`, { active: false }, "PATCH"),
    { params: Promise.resolve({ id: String(ownerId) }) });
  assert.ok(self.status >= 400, `self-disable refused (${self.status})`);
  assert.equal((await db.getUserById(ownerId))?.active, 1);

  // Add a second admin: now the second admin can be disabled, and
  // after that the owner is sole again and protected again.
  const secondId = await db.createUser("fixes-admin-2", auth.hashPassword("secondpass1"), "admin", dist);
  const ok = await userIdRoute.PATCH(
    req(`http://localhost/api/users/${secondId}`, { active: false }, "PATCH"),
    { params: Promise.resolve({ id: String(secondId) }) });
  assert.equal(ok.status, 200, "non-sole admin can be disabled");
  assert.equal((await db.getUserById(secondId))?.active, 0);
  assert.equal(await db.disableUserIfNotSoleAdmin(ownerId, dist), false,
    "sole again after the second admin is disabled");

  // UI guard: the Disable button is disabled for the sole admin.
  const panel = readFileSync(new URL("../app/admin/AdminPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /disabled=\{soleAdmin\}/, "UI disables the button for the sole admin");
  assert.match(panel, /only active admin, so it cannot be disabled/);
});
