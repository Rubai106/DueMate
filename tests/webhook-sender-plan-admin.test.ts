// Webhook sender worker (item 3) + plan administration (item 4).
// All HTTP is mocked through the fetchImpl seam — no live external
// calls. Covers: signed delivery success, failure + backoff retry
// with a stable Idempotency-Key and fresh signature, terminal
// failure, fail-closed without DUEMATE_PARTNER_SECRET_KEY, tenant
// scoping, disabled endpoints, SSRF/redirect refusal, concurrent
// claim safety, the opportunistic trigger, plan versioning/pricing,
// assignment + audit, plan-aware entitlement gates (caps, features,
// staff, import), approval/suspension overriding plans, AI cost
// completeness, and the platform-admin API surface.
import { test, after } from "node:test"; import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { register } from "node:module";
register("./auth-hooks.mjs", import.meta.url);
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
// Test-only encryption key (32 bytes hex) — never a real secret.
process.env.DUEMATE_PARTNER_SECRET_KEY = "0123456789abcdef".repeat(4);
delete process.env.DUEMATE_WEBHOOK_OPPORTUNISTIC;
const { schema, db } = await setupTestSchema("whplan");
const partner = await import("../lib/partner.ts");
const sender = await import("../lib/webhook-sender.ts");
const plans = await import("../lib/plans.ts");
const workspace = await import("../lib/workspace.ts");
const intel = await import("../lib/intelligence-db.ts");
after(() => teardownTestSchema(schema, db));
const pool = () => db.getPool();

async function mkDistributor(name: string, status = "approved") {
  return (await pool().query(
    "INSERT INTO distributors(name,status) VALUES($1,$2) RETURNING id", [name, status])).rows[0].id;
}
async function emitOne(distributorId: number, key: string) {
  const [d] = await partner.emitPartnerEvent({
    distributorId, event: "invoice.created",
    payload: { type: "invoice.created", distributor_id: distributorId, invoice: { id: 1 } },
    idempotencyKey: key,
  });
  return d;
}
async function deliveryRow(id: number) {
  return (await pool().query("SELECT * FROM webhook_deliveries WHERE id=$1", [id])).rows[0];
}
function mockFetch(status: number, calls: any[] = []) {
  return async (url: string, init: any) => {
    calls.push({ url, init });
    return { status, body: { cancel: async () => {} } };
  };
}
async function sessionHeaders(distributorId: number, username: string, platformAdmin = false) {
  const user = (await pool().query(
    `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at,is_platform_admin)
     VALUES($1,'x','admin',$2,now(),$3) RETURNING id`,
    [username, distributorId, platformAdmin])).rows[0];
  const token = `tok-${username}-${Math.random()}`;
  await pool().query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [user.id, createHash("sha256").update(token).digest("hex")]);
  return {
    "content-type": "application/json",
    cookie: `duemate_session=${token}; duemate_csrf=${"cd".repeat(32)}`,
    "x-csrf-token": "cd".repeat(32),
  };
}

// --- Webhook sender -------------------------------------------------------

test("sender: signed success delivery, then nothing left to send", async () => {
  const d = await mkDistributor("SendOk");
  const ep = await partner.registerWebhookEndpoint({
    distributorId: d, url: "https://partner.example/hook", createdBy: "test" });
  const { deliveryId } = await emitOne(d, "ok:1");
  const calls: any[] = [];
  const summary = await sender.deliverDueWebhooks({ fetchImpl: mockFetch(200, calls) });
  assert.equal(summary.disabled, false);
  assert.equal(summary.claimed, 1); assert.equal(summary.delivered, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://partner.example/hook");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "ok:1");
  assert.equal(calls[0].init.headers["X-DueMate-Event"], "invoice.created");
  // The signature verifies against the endpoint secret over the exact body.
  assert.equal(partner.verifyWebhookSignature(
    ep.secret, calls[0].init.body, calls[0].init.headers["X-DueMate-Signature"]), true);
  const row = await deliveryRow(deliveryId);
  assert.equal(row.status, "delivered"); assert.equal(row.attempts, 1);
  assert.equal(row.response_status, 200); assert.ok(row.delivered_at);
  // Delivered rows are never re-sent.
  const again = await sender.deliverDueWebhooks({ fetchImpl: mockFetch(200, calls) });
  assert.equal(again.claimed, 0); assert.equal(calls.length, 1);
});

test("sender: failure schedules backoff; retry reuses idempotency key, fresh signature", async () => {
  const d = await mkDistributor("SendRetry");
  const ep = await partner.registerWebhookEndpoint({
    distributorId: d, url: "https://partner.example/hook", createdBy: "test" });
  const { deliveryId } = await emitOne(d, "retry:1");
  const t0 = new Date();
  const calls: any[] = [];
  const first = await sender.deliverDueWebhooks({ fetchImpl: mockFetch(500, calls), now: t0 });
  assert.equal(first.retryScheduled, 1); assert.equal(first.delivered, 0);
  let row = await deliveryRow(deliveryId);
  assert.equal(row.status, "pending"); assert.equal(row.attempts, 1);
  assert.equal(row.response_status, 500); assert.match(row.last_error, /HTTP 500/);
  assert.ok(new Date(row.next_retry_at).getTime() > t0.getTime());
  // Not due yet: an immediate run claims nothing.
  const early = await sender.deliverDueWebhooks({ fetchImpl: mockFetch(200, calls), now: t0 });
  assert.equal(early.claimed, 0); assert.equal(calls.length, 1);
  // Due after backoff: succeeds on attempt 2.
  const t1 = new Date(t0.getTime() + 61_000);
  const second = await sender.deliverDueWebhooks({ fetchImpl: mockFetch(200, calls), now: t1 });
  assert.equal(second.delivered, 1); assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers["Idempotency-Key"], "retry:1");
  assert.notEqual(
    calls[1].init.headers["X-DueMate-Signature"],
    calls[0].init.headers["X-DueMate-Signature"]);
  assert.equal(partner.verifyWebhookSignature(
    ep.secret, calls[1].init.body, calls[1].init.headers["X-DueMate-Signature"],
    { nowSeconds: Math.floor(t1.getTime() / 1000) }), true);
  row = await deliveryRow(deliveryId);
  assert.equal(row.status, "delivered"); assert.equal(row.attempts, 2);
});

test("sender: network error and exhausted attempts end in failed", async () => {
  const d = await mkDistributor("SendFail");
  await partner.registerWebhookEndpoint({
    distributorId: d, url: "https://partner.example/hook", createdBy: "test" });
  const { deliveryId } = await emitOne(d, "fail:1");
  await pool().query("UPDATE webhook_deliveries SET attempts=4 WHERE id=$1", [deliveryId]);
  const summary = await sender.deliverDueWebhooks({
    fetchImpl: async () => { throw new Error("socket hang up"); },
  });
  assert.equal(summary.failed, 1);
  const row = await deliveryRow(deliveryId);
  assert.equal(row.status, "failed"); assert.equal(row.attempts, 5);
  assert.match(row.last_error, /network error/);
  assert.equal((await sender.deliverDueWebhooks({ fetchImpl: mockFetch(200) })).claimed, 0);
});

test("sender: fails closed without DUEMATE_PARTNER_SECRET_KEY", async () => {
  const d = await mkDistributor("SendNoKey");
  await partner.registerWebhookEndpoint({
    distributorId: d, url: "https://partner.example/hook", createdBy: "test" });
  const { deliveryId } = await emitOne(d, "nokey:1");
  const saved = process.env.DUEMATE_PARTNER_SECRET_KEY;
  delete process.env.DUEMATE_PARTNER_SECRET_KEY;
  try {
    const calls: any[] = [];
    const summary = await sender.deliverDueWebhooks({ fetchImpl: mockFetch(200, calls) });
    assert.equal(summary.disabled, true);
    assert.equal(summary.claimed, 0); assert.equal(calls.length, 0);
    const row = await deliveryRow(deliveryId);
    assert.equal(row.status, "pending"); assert.equal(row.attempts, 0);
  } finally {
    process.env.DUEMATE_PARTNER_SECRET_KEY = saved;
  }
});

test("sender: tenant-scoped drain, disabled endpoint skipped, SSRF + redirect refused", async () => {
  const d1 = await mkDistributor("SendTenantA");
  const d2 = await mkDistributor("SendTenantB");
  await partner.registerWebhookEndpoint({ distributorId: d1, url: "https://a.example/hook", createdBy: "test" });
  await partner.registerWebhookEndpoint({ distributorId: d2, url: "https://b.example/hook", createdBy: "test" });
  await emitOne(d1, "tenant:a");
  const bDelivery = await emitOne(d2, "tenant:b");
  const calls: any[] = [];
  const summary = await sender.deliverDueWebhooks({ distributorId: d1, fetchImpl: mockFetch(200, calls) });
  assert.equal(summary.delivered, 1);
  assert.deepEqual(calls.map((c) => c.url), ["https://a.example/hook"]);
  assert.equal((await deliveryRow(bDelivery.deliveryId)).status, "pending");

  // Disabled endpoint: claimed but never POSTed, no attempt burned.
  const d3 = await mkDistributor("SendDisabled");
  const ep3 = await partner.registerWebhookEndpoint({
    distributorId: d3, url: "https://c.example/hook", createdBy: "test" });
  const dis = await emitOne(d3, "disabled:1");
  await partner.disableWebhookEndpoint(d3, ep3.id);
  const skipped = await sender.deliverDueWebhooks({ distributorId: d3, fetchImpl: mockFetch(200, calls) });
  assert.equal(skipped.skipped, 1);
  assert.equal((await deliveryRow(dis.deliveryId)).attempts, 0);

  // Literal metadata/private address: refused at registration
  // (v0.23.4) AND at send time for rows planted before the check.
  const d4 = await mkDistributor("SendSsrf");
  await assert.rejects(
    partner.registerWebhookEndpoint({
      distributorId: d4, url: "https://169.254.169.254/latest/meta-data", createdBy: "test" }),
    /private address/);
  await pool().query(
    `INSERT INTO webhook_endpoints(distributor_id,url,events,secret_prefix,secret_ciphertext,created_by)
     SELECT $1,'https://169.254.169.254/latest/meta-data',events,secret_prefix,secret_ciphertext,'test'
       FROM webhook_endpoints WHERE distributor_id=$2 LIMIT 1`, [d4, d1]);
  const ssrf = await emitOne(d4, "ssrf:1");
  const before = calls.length;
  const refused = await sender.deliverDueWebhooks({ distributorId: d4, fetchImpl: mockFetch(200, calls) });
  assert.equal(calls.length, before);
  assert.equal(refused.retryScheduled, 1);
  assert.match((await deliveryRow(ssrf.deliveryId)).last_error, /private address/);
  assert.equal(sender.webhookUrlSendError("https://10.0.0.5/hook") !== null, true);
  assert.equal(sender.webhookUrlSendError("https://partner.example/hook"), null);
  assert.equal(sender.webhookUrlSendError("http://localhost:9999/hook"), null);

  // Redirects are failures, never followed.
  const d5 = await mkDistributor("SendRedirect");
  await partner.registerWebhookEndpoint({
    distributorId: d5, url: "https://r.example/hook", createdBy: "test" });
  const red = await emitOne(d5, "redirect:1");
  const redSummary = await sender.deliverDueWebhooks({ distributorId: d5, fetchImpl: mockFetch(302, calls) });
  assert.equal(redSummary.retryScheduled, 1);
  assert.match((await deliveryRow(red.deliveryId)).last_error, /HTTP 302/);
});

test("sender: concurrent runs claim a delivery exactly once", async () => {
  const d = await mkDistributor("SendRace");
  await partner.registerWebhookEndpoint({
    distributorId: d, url: "https://race.example/hook", createdBy: "test" });
  await emitOne(d, "race:1");
  let posts = 0;
  const slow = async () => {
    posts++;
    await new Promise((r) => setTimeout(r, 60));
    return { status: 200, body: { cancel: async () => {} } };
  };
  const [a, b] = await Promise.all([
    sender.deliverDueWebhooks({ distributorId: d, fetchImpl: slow }),
    sender.deliverDueWebhooks({ distributorId: d, fetchImpl: slow }),
  ]);
  assert.equal(posts, 1);
  assert.equal(a.delivered + b.delivered, 1);
});

test("sender: opportunistic trigger is off under test, on when enabled", async () => {
  const d = await mkDistributor("SendTrigger");
  await partner.registerWebhookEndpoint({
    distributorId: d, url: "https://t.example/hook", createdBy: "test" });
  const { deliveryId } = await emitOne(d, "trigger:1");
  const calls: any[] = [];
  // NODE_ENV=test and no explicit flag: no live calls from tests.
  assert.equal(await sender.triggerWebhookDeliverySafe(d, { fetchImpl: mockFetch(200, calls) }), null);
  assert.equal(calls.length, 0);
  process.env.DUEMATE_WEBHOOK_OPPORTUNISTIC = "on";
  try {
    const summary = await sender.triggerWebhookDeliverySafe(d, { fetchImpl: mockFetch(200, calls) });
    assert.equal(summary?.delivered, 1);
    assert.equal((await deliveryRow(deliveryId)).status, "delivered");
  } finally {
    delete process.env.DUEMATE_WEBHOOK_OPPORTUNISTIC;
  }
});

// --- Plan administration ----------------------------------------------------

test("plans: versioned catalogue, pricing unset or set, validation", async () => {
  const v1 = await plans.createPlanVersion({
    code: "growth", name: "Growth", maxShops: 50, maxInvoices: 500,
    maxStaff: 5, maxAiPerMonth: 100,
    features: { ai_negotiation: true, bkash_links: true },
    createdBy: "test",
  });
  assert.equal(v1.version, 1);
  assert.equal(v1.price_minor, null);
  assert.equal(plans.planPriceLabel(v1), "Pricing not yet set");
  const v2 = await plans.createPlanVersion({
    code: "growth", name: "Growth", maxShops: 60, priceMinor: 150000,
    features: { ai_negotiation: true, bkash_links: true }, createdBy: "test",
  });
  assert.equal(v2.version, 2);
  assert.equal(plans.planPriceLabel(v2), "৳1,500/month");
  const listed = await plans.listPlans();
  const growth = listed.find((p: any) => p.code === "growth");
  assert.equal(growth?.version, 2); assert.equal(growth?.versions, 2);
  // Seeded plans exist with pricing unset.
  const trial = listed.find((p: any) => p.code === "trial");
  assert.equal(trial?.max_shops, 20); assert.equal(trial?.price_minor, null);
  await assert.rejects(
    () => plans.createPlanVersion({ code: "Bad Code", name: "X", createdBy: "test" }), /plan code/);
  await assert.rejects(
    () => plans.createPlanVersion({ code: "x1", name: "X", maxShops: -1, createdBy: "test" }), /maxShops/);
  await assert.rejects(
    () => plans.createPlanVersion({ code: "x1", name: "X", features: { teleport: true }, createdBy: "test" }),
    /unknown plan feature/);
});

test("plans: assignment is audited and drives entitlement gates", async () => {
  const d = await mkDistributor("PlanCo", "approved");
  await pool().query("INSERT INTO shops(name,phone,distributor_id) VALUES('S','01712345678',$1)", [d]);
  const capped = await plans.createPlanVersion({
    code: "starter", name: "Starter", maxShops: 1, maxInvoices: 0, maxStaff: 1,
    maxAiPerMonth: 0,
    features: { ai_negotiation: false, bkash_links: false, retailer_links: false },
    createdBy: "test",
  });
  const ep = await plans.assignPlan({
    distributorId: d, planId: capped.id, actor: "platform:test", reason: "pilot terms" });
  assert.equal(ep.source, "assigned"); assert.equal(ep.plan.code, "starter");
  const history = await plans.planAssignmentHistory(d);
  assert.equal(history.length, 1);
  assert.equal(history[0].newPlan.code, "starter");
  assert.equal(history[0].oldPlan, null);
  assert.equal(history[0].actor, "platform:test");
  assert.equal(history[0].reason, "pilot terms");

  const shopGate = await workspace.shopLimitGate(d);
  assert.equal(shopGate.ok, false); assert.match(shopGate.error, /Plan limit reached: 1 shops/);
  assert.equal((await workspace.invoiceLimitGate(d)).ok, false);
  assert.equal((await workspace.staffLimitGate(d)).ok, true); // no users yet, cap 1
  await sessionHeaders(d, "plan-owner");
  assert.equal((await workspace.staffLimitGate(d)).ok, false);
  const callGate = await workspace.callingGate(d);
  assert.equal(callGate.ok, false); assert.match(callGate.error, /not included in this workspace's plan/);
  assert.equal((await workspace.callLimitGate(d)).ok, false);
  const bkash = await workspace.bkashGate(d);
  assert.equal(bkash.ok, false);
  assert.match(bkash.error, /pay the distributor directly/); // retailer-safe, no plan name
  assert.ok(!bkash.error.includes("Starter"));
  assert.equal((await workspace.retailerLinkGate(d)).ok, false);
  const limits = await workspace.importPlanLimits(d);
  assert.deepEqual([limits.maxShops, limits.maxInvoices, limits.label], [1, 0, "Plan limit reached"]);
  // Import path enforces the same caps atomically.
  await assert.rejects(
    () => db.confirmImportAtomic(
      [{ shopName: "New Shop", number: "IMP-1", amount: 100, dueDate: "2027-01-01" }],
      d, limits),
    /Plan limit reached/);
});

test("plans: approval and suspension override any assigned plan", async () => {
  const generous = await plans.createPlanVersion({
    code: "generous", name: "Generous", maxShops: 5,
    features: { ai_negotiation: true, bkash_links: true, retailer_links: true },
    createdBy: "test",
  });
  const trialD = await mkDistributor("PlanTrial", "trial");
  await plans.assignPlan({ distributorId: trialD, planId: generous.id, actor: "platform:test" });
  // Caps come from the plan…
  assert.equal((await workspace.shopLimitGate(trialD, 6)).ok, false);
  assert.equal((await workspace.shopLimitGate(trialD, 5)).ok, true);
  // …but AI/bKash stay locked until approval, plan features or not.
  const callGate = await workspace.callingGate(trialD);
  assert.equal(callGate.ok, false); assert.match(callGate.error, /unlocks after your workspace is approved/);
  assert.match((await workspace.bkashGate(trialD)).error, /unlock after this workspace is approved/);

  const suspD = await mkDistributor("PlanSuspended", "suspended");
  await plans.assignPlan({ distributorId: suspD, planId: generous.id, actor: "platform:test" });
  assert.equal((await workspace.callingGate(suspD)).ok, false);
  assert.equal((await workspace.bkashGate(suspD)).ok, false);
  assert.equal((await workspace.retailerLinkGate(suspD)).ok, false);
});

test("plans: unassigned workspaces keep the pre-plan behaviour", async () => {
  const trialD = await mkDistributor("PlainTrial", "trial");
  const ep = await plans.effectivePlan(trialD);
  assert.equal(ep.source, "status"); assert.equal(ep.plan.code, "trial");
  assert.match((await workspace.shopLimitGate(trialD, 21)).error, /Trial limit reached: 20 shops/);
  assert.equal((await workspace.shopLimitGate(trialD, 20)).ok, true);
  assert.match((await workspace.invoiceLimitGate(trialD, 101)).error, /Trial limit reached: 100 invoices/);
  assert.equal((await workspace.retailerLinkGate(trialD)).ok, true);
  const approvedD = await mkDistributor("PlainApproved", "approved");
  assert.equal((await plans.effectivePlan(approvedD)).plan.code, "approved");
  assert.equal((await workspace.shopLimitGate(approvedD, 1000)).ok, true);
  assert.equal((await workspace.callingGate(approvedD)).ok, true);
  assert.equal((await workspace.bkashGate(approvedD)).ok, true);
  assert.equal((await workspace.staffLimitGate(approvedD, { adding: 1000 })).ok, true);
});

test("ai cost: unpriced stays unknown, rate card prices new usage, free is labelled", async () => {
  const d = await mkDistributor("CostCo");
  const other = await mkDistributor("CostOther");
  // Usage before any rate card: metered but unpriced.
  await intel.recordUsage({
    distributorId: d, provider: "groq", model: "openai/gpt-oss-120b",
    feature: "browser_negotiation", requestType: "chat", success: true,
    inputTokens: 1_000_000, outputTokens: 500_000, idempotencyKey: "cost-1",
  });
  let report = await plans.aiCostReport({ distributorId: d });
  assert.equal(report.totalEvents, 1);
  assert.equal(report.pricedEvents, 0); assert.equal(report.unpricedEvents, 1);
  assert.equal(report.complete, false);
  assert.deepEqual(report.totalsByCurrency, []);

  // Configure pricing (operator-entered, sourced), then meter again.
  const card = await plans.createRateCard({
    provider: "groq", model: "openai/gpt-oss-120b", currency: "USD",
    source: "Provider pricing page checked in test fixture",
    inputPerMillionMinor: 50, outputPerMillionMinor: 100, createdBy: "test",
  });
  assert.equal(card.version, 1);
  await intel.recordUsage({
    distributorId: d, provider: "groq", model: "openai/gpt-oss-120b",
    feature: "browser_negotiation", requestType: "chat", success: true,
    inputTokens: 1_000_000, outputTokens: 500_000, idempotencyKey: "cost-2",
  });
  // Failed turn with unknown tokens + known-free TTS + another tenant.
  await intel.recordUsage({
    distributorId: d, provider: "groq", model: "openai/gpt-oss-120b",
    feature: "browser_negotiation", requestType: "chat", success: false,
    inputTokens: null, outputTokens: null, idempotencyKey: "cost-3",
  });
  await intel.recordUsage({
    distributorId: d, provider: "gtts", model: "gtts",
    feature: "browser_negotiation", requestType: "tts", success: true,
    idempotencyKey: "cost-4",
  });
  await intel.recordUsage({
    distributorId: other, provider: "groq", model: "openai/gpt-oss-120b",
    feature: "browser_negotiation", requestType: "chat", success: true,
    inputTokens: 1_000_000, outputTokens: 0, idempotencyKey: "cost-5",
  });
  report = await plans.aiCostReport({ distributorId: d });
  assert.equal(report.totalEvents, 4); // other tenant excluded
  assert.equal(report.pricedEvents, 1);
  assert.equal(report.unpricedEvents, 2); // pre-card event + failed unknown-token event
  assert.equal(report.knownFreeEvents, 1);
  assert.equal(report.unknownTokenEvents, 1);
  assert.equal(report.failedEvents, 1);
  assert.equal(report.complete, false);
  // 1M input × 50 + 0.5M output × 100 = 100 minor USD.
  assert.deepEqual(report.totalsByCurrency, [{ currency: "USD", costMinor: 100 }]);
  const chat = report.byProviderModel.find((r: any) => r.requestType === "chat");
  assert.equal(chat?.events, 3); assert.equal(chat?.costMinor, 100);

  // ASR pricing by audio hour.
  await plans.createRateCard({
    provider: "groq", model: "whisper-large-v3", currency: "USD",
    source: "Provider pricing page checked in test fixture",
    audioPerHourMinor: 36, createdBy: "test",
  });
  await intel.recordUsage({
    distributorId: d, provider: "groq", model: "whisper-large-v3",
    feature: "browser_negotiation", requestType: "asr", success: true,
    audioSeconds: 1800, idempotencyKey: "cost-6",
  });
  report = await plans.aiCostReport({ distributorId: d });
  assert.deepEqual(report.totalsByCurrency, [{ currency: "USD", costMinor: 118 }]);
  await assert.rejects(
    () => plans.createRateCard({ provider: "groq", model: "m", source: "", createdBy: "test" }),
    /source is required/);
});

test("platform API: plan admin is platform-admin only; assignment + staff cap enforced", async () => {
  const platformD = await mkDistributor("PlatformHome");
  const targetD = await mkDistributor("ApiTarget", "approved");
  const adminHeaders = await sessionHeaders(platformD, "platform-admin-x", true);
  const ownerHeaders = await sessionHeaders(targetD, "api-owner-x", false);

  const plansRoute = await import("../app/api/platform/plans/route.ts");
  const assignRoute = await import("../app/api/platform/workspaces/[id]/plan/route.ts");
  const rateRoute = await import("../app/api/platform/rate-cards/route.ts");
  const ctx = { params: Promise.resolve({ id: String(targetD) }) };

  // Anonymous and workspace-owner (non-platform) are refused.
  assert.equal((await plansRoute.GET(new Request("http://x/api/platform/plans"))).status, 401);
  assert.notEqual(
    (await plansRoute.GET(new Request("http://x/api/platform/plans", { headers: ownerHeaders }))).status, 200);
  assert.notEqual(
    (await assignRoute.POST(new Request(`http://x/api/platform/workspaces/${targetD}/plan`, {
      method: "POST", headers: ownerHeaders, body: JSON.stringify({ planCode: "trial" }),
    }), ctx)).status, 200);

  // Platform admin creates a capped plan and assigns it.
  const created = await plansRoute.POST(new Request("http://x/api/platform/plans", {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({
      code: "apiplan", name: "API Plan", maxStaff: 1, priceMinor: null,
      features: { ai_negotiation: true, bkash_links: true, retailer_links: true },
    }),
  }));
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.plan.priceLabel, "Pricing not yet set");
  const assigned = await assignRoute.POST(new Request(`http://x/api/platform/workspaces/${targetD}/plan`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ planId: createdBody.plan.id, reason: "api test" }),
  }), ctx);
  assert.equal(assigned.status, 200);
  const assignedBody = await assigned.json();
  assert.equal(assignedBody.source, "assigned");
  assert.equal(assignedBody.plan.code, "apiplan");
  const view = await assignRoute.GET(
    new Request(`http://x/api/platform/workspaces/${targetD}/plan`, { headers: adminHeaders }), ctx);
  assert.equal(view.status, 200);
  const viewBody = await view.json();
  assert.equal(viewBody.history.length, 1);
  assert.ok(viewBody.aiCost); assert.ok(viewBody.usage);

  const rate = await rateRoute.POST(new Request("http://x/api/platform/rate-cards", {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({
      provider: "groq", model: "api-model", currency: "USD",
      source: "Provider pricing page checked in test fixture",
      inputPerMillionMinor: 10,
    }),
  }));
  assert.equal(rate.status, 201);

  // Staff cap (1) already reached by the owner: direct create and
  // invite creation are both refused server-side.
  const usersRoute = await import("../app/api/users/route.ts");
  const userRes = await usersRoute.POST(new Request("http://x/api/users", {
    method: "POST", headers: ownerHeaders,
    body: JSON.stringify({ username: "second-staff", password: "password-123", role: "staff" }),
  }));
  assert.equal(userRes.status, 403);
  assert.match((await userRes.json()).error, /Plan limit reached: 1 staff accounts/);
  const invitesRoute = await import("../app/api/invites/route.ts");
  const inviteRes = await invitesRoute.POST(new Request("http://x/api/invites", {
    method: "POST", headers: ownerHeaders,
    body: JSON.stringify({ mobile: "01712345678", role: "staff" }),
  }));
  assert.equal(inviteRes.status, 403);
});
