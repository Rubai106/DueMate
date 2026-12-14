import { test, after } from "node:test"; import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { register } from "node:module";
register("./auth-hooks.mjs", import.meta.url);
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
// Test-only encryption key (32 bytes hex) — never a real secret.
process.env.DUEMATE_PARTNER_SECRET_KEY = "0123456789abcdef".repeat(4);
const { schema, db } = await setupTestSchema("partner0231");
const market = await import("../lib/market.ts");
const partner = await import("../lib/partner.ts");
const funnel = await import("../lib/funnel.ts");
after(() => teardownTestSchema(schema, db));
const pool = () => db.getPool();
async function mkDistributor(name: string) {
  return (await pool().query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [name])).rows[0].id;
}
async function mkShopInvoice(distributorId: number, number: string, amount: number) {
  const shop = (await pool().query(
    "INSERT INTO shops(name,phone,distributor_id) VALUES('S','01712345678',$1) RETURNING id", [distributorId])).rows[0];
  const inv = (await pool().query(
    "INSERT INTO invoices(shop_id,number,amount,due_date,distributor_id) VALUES($1,$2,$3,'2027-01-15',$4) RETURNING id",
    [shop.id, number, amount, distributorId])).rows[0];
  return { shopId: shop.id, invoiceId: inv.id };
}

// --- Market adapter ----------------------------------------------------
test("market: BD enabled (BDT/Dhaka/+880/en+bn), others defined-but-disabled", () => {
  const bd = market.getEnabledMarket("BD");
  assert.equal(bd.currency, "BDT"); assert.equal(bd.timeZone, "Asia/Dhaka");
  assert.equal(bd.phoneCountryCode, "+880"); assert.deepEqual([...bd.languages], ["en", "bn"]);
  assert.deepEqual(market.enabledMarkets().map((m: any) => m.code), ["BD"]);
  for (const code of ["IN", "PK", "NP", "LK"]) {
    assert.equal(market.getMarket(code).enabled, false);
    assert.throws(() => market.getEnabledMarket(code), /not enabled/);
  }
  assert.throws(() => market.getMarket("XX"), /unknown market/);
  assert.equal(market.isValidMarketPhone("+8801712345678"), true);
  assert.equal(market.isValidMarketPhone("01712345678"), true);
  assert.equal(market.isValidMarketPhone("+911234567890"), false);
});
test("market: integer minor-unit guardrails + cross-currency refusal", () => {
  assert.equal(market.wholeMajorToMinor(50000), 5000000);
  assert.equal(market.minorToWholeMajorExact(5000000), 50000);
  assert.throws(() => market.wholeMajorToMinor(10.5), /integer/);
  assert.throws(() => market.money(10.5, "BDT"), /integer/);
  assert.throws(() => market.money(Number.MAX_SAFE_INTEGER + 1, "BDT"), /integer/);
  assert.throws(() => market.minorToWholeMajorExact(150), /not a whole/);
  const a = market.money(100, "BDT"), b = market.money(250, "BDT"), inr = market.money(100, "INR");
  assert.equal(market.addMoney(a, b).amountMinor, 350);
  assert.equal(market.sumMoney([a, b], "BDT").amountMinor, 350);
  assert.throws(() => market.addMoney(a, inr), /refusing to aggregate/);
  assert.throws(() => market.sumMoney([a, inr], "BDT"), /refusing to aggregate/);
  assert.equal(market.formatMoney(market.money(10000000, "BDT")), "৳1,00,000");
  assert.equal(market.formatMoney(market.money(150, "BDT")), "৳1.50");
});

// --- Partner keys --------------------------------------------------------
test("partner keys: hashed at rest, tenant-scoped, revocable, read-only scopes", async () => {
  const d1 = await mkDistributor("PartnerA"), d2 = await mkDistributor("PartnerB");
  const issued = await partner.issuePartnerKey({ distributorId: d1, label: "acct", createdBy: "test" });
  assert.match(issued.key, /^dm_live_/);
  const stored = (await pool().query("SELECT key_hash FROM partner_keys WHERE id=$1", [issued.id])).rows[0];
  assert.notEqual(stored.key_hash, issued.key);
  assert.equal(stored.key_hash, createHash("sha256").update(issued.key).digest("hex"));
  const verified = await partner.verifyPartnerKey(issued.key);
  assert.equal(verified?.distributorId, d1); assert.deepEqual(verified?.scopes, ["invoices:read"]);
  assert.equal(await partner.verifyPartnerKey("dm_live_" + "0".repeat(48)), null);
  assert.equal(await partner.verifyPartnerKey(""), null);
  // No write scope exists to grant.
  await assert.rejects(() => partner.issuePartnerKey({ distributorId: d1, scopes: ["invoices:write"] }), /read-only/);
  // Cross-tenant revoke answers false and does not revoke.
  assert.equal(await partner.revokePartnerKey(d2, issued.id), false);
  assert.ok(await partner.verifyPartnerKey(issued.key));
  assert.equal(await partner.revokePartnerKey(d1, issued.id), true);
  assert.equal(await partner.verifyPartnerKey(issued.key), null);
  const listed: any[] = await partner.listPartnerKeys(d1);
  assert.equal(listed.length, 1); assert.equal("key_hash" in listed[0], false);
});

// --- Webhooks ------------------------------------------------------------
test("webhooks: register (encrypted secret), sign/verify, replay window, tamper", async () => {
  const d = await mkDistributor("HookCo");
  const ep = await partner.registerWebhookEndpoint({ distributorId: d, url: "https://partner.example/hook", createdBy: "test" });
  assert.match(ep.secret, /^whsec_/);
  const stored = (await pool().query("SELECT secret_ciphertext FROM webhook_endpoints WHERE id=$1", [ep.id])).rows[0];
  assert.ok(!stored.secret_ciphertext.includes(ep.secret));
  await assert.rejects(() => partner.registerWebhookEndpoint({ distributorId: d, url: "http://partner.example/hook" }), /https/);
  await assert.rejects(() => partner.registerWebhookEndpoint({ distributorId: d, url: "https://u:p@partner.example/hook" }), /credentials/);
  await assert.rejects(() => partner.registerWebhookEndpoint({ distributorId: d, url: "https://partner.example/h", events: ["invoice.paid"] }), /unknown partner event/);
  const body = JSON.stringify({ type: "invoice.created" });
  const now = Math.floor(Date.now() / 1000);
  const header = partner.signWebhookPayload(ep.secret, body, now);
  assert.equal(partner.verifyWebhookSignature(ep.secret, body, header, { nowSeconds: now }), true);
  assert.equal(partner.verifyWebhookSignature(ep.secret, body + " ", header, { nowSeconds: now }), false);
  assert.equal(partner.verifyWebhookSignature("whsec_wrong", body, header, { nowSeconds: now }), false);
  // Replay: same valid signature outside the 300s window is refused.
  assert.equal(partner.verifyWebhookSignature(ep.secret, body, header, { nowSeconds: now + 301 }), false);
  // Fail closed without the server encryption key.
  const saved = process.env.DUEMATE_PARTNER_SECRET_KEY;
  delete process.env.DUEMATE_PARTNER_SECRET_KEY;
  await assert.rejects(() => partner.registerWebhookEndpoint({ distributorId: d, url: "https://partner.example/h2" }), /DUEMATE_PARTNER_SECRET_KEY/);
  process.env.DUEMATE_PARTNER_SECRET_KEY = saved;
});
test("webhooks: emit is idempotent, delivery retry status, payload has no PII", async () => {
  const d = await mkDistributor("EmitCo");
  const { shopId, invoiceId } = await mkShopInvoice(d, "EMIT-1", 50000);
  await partner.registerWebhookEndpoint({ distributorId: d, url: "https://partner.example/hook", createdBy: "test" });
  const payload = partner.invoiceCreatedPayload({
    distributorId: d,
    invoice: { id: invoiceId, number: "EMIT-1", shop_id: shopId, amount: 50000, due_date: "2027-01-15", status: "OPEN" },
  });
  assert.equal((payload.invoice as any).amount_minor, 5000000);
  assert.equal((payload.invoice as any).currency, "BDT");
  assert.ok(!JSON.stringify(payload).includes("01712345678"));
  const input = { distributorId: d, event: "invoice.created" as const, payload, idempotencyKey: `invoice.created:${d}:${invoiceId}` };
  const first = await partner.emitPartnerEvent(input);
  const again = await partner.emitPartnerEvent(input);
  assert.equal(first.length, 1); assert.equal(first[0].created, true);
  assert.equal(again[0].created, false); assert.equal(again[0].deliveryId, first[0].deliveryId);
  const req = await partner.buildDeliveryRequest(d, first[0].deliveryId);
  assert.ok(req); assert.equal(req!.headers["Idempotency-Key"], input.idempotencyKey);
  // Signature on the built request verifies against the endpoint secret
  // indirectly: tampering the body must break it (secret unknown here).
  assert.match(req!.headers["X-DueMate-Signature"], /^t=\d+,v1=[0-9a-f]{64}$/);
  assert.equal(await partner.buildDeliveryRequest(d + 99999, first[0].deliveryId), null);
  const fail = await partner.markDeliveryResult({ distributorId: d, deliveryId: first[0].deliveryId, ok: false, responseStatus: 500, error: "boom" });
  assert.equal(fail?.status, "pending"); assert.equal(fail?.attempts, 1); assert.ok(fail?.nextRetryAt);
  const ok = await partner.markDeliveryResult({ distributorId: d, deliveryId: first[0].deliveryId, ok: true, responseStatus: 200 });
  assert.equal(ok?.status, "delivered"); assert.equal(ok?.attempts, 2);
  // Terminal: further results are refused, ledger untouched throughout.
  assert.equal(await partner.markDeliveryResult({ distributorId: d, deliveryId: first[0].deliveryId, ok: true }), null);
  const inv = (await pool().query("SELECT amount,status FROM invoices WHERE id=$1", [invoiceId])).rows[0];
  assert.equal(inv.amount, 50000); assert.equal(inv.status, "OPEN");
});

// --- Partner API routes ----------------------------------------------------
test("partner invoices route: key auth, tenant scope, minor units, read-only", async () => {
  const d1 = await mkDistributor("ApiA"), d2 = await mkDistributor("ApiB");
  await mkShopInvoice(d1, "API-A1", 12000);
  await mkShopInvoice(d2, "API-B1", 99000);
  const { key } = await partner.issuePartnerKey({ distributorId: d1, createdBy: "test" });
  const route = await import("../app/api/partner/v1/invoices/route.ts");
  assert.equal((route as any).POST, undefined); // no write verb exists
  const noKey = await route.GET(new Request("http://x/api/partner/v1/invoices"));
  assert.equal(noKey.status, 401);
  const res = await route.GET(new Request("http://x/api/partner/v1/invoices", {
    headers: { authorization: `Bearer ${key}` },
  }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.market, "BD"); assert.equal(body.page.total, 1);
  assert.equal(body.data[0].number, "API-A1");
  assert.equal(body.data[0].amount_minor, 1200000);
  assert.equal(body.data[0].currency, "BDT");
  assert.ok(!JSON.stringify(body).includes("API-B1"));
});
test("webhooks route: owner-auth only; invoice POST wires funnel + emit", async () => {
  const d = await mkDistributor("OwnerCo");
  const { shopId } = await mkShopInvoice(d, "OWN-SEED", 1000);
  const hooks = await import("../app/api/partner/v1/webhooks/route.ts");
  const anon = await hooks.POST(new Request("http://x/api/partner/v1/webhooks", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://partner.example/hook" }),
  }));
  assert.equal(anon.status, 401);
  // Owner session fixture.
  const user = (await pool().query(
    `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at)
     VALUES('01799999999','x','admin',$1,now()) RETURNING id`, [d])).rows[0];
  const token = "test-session-token-0231";
  await pool().query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [user.id, createHash("sha256").update(token).digest("hex")]);
  const ownerHeaders = {
    "content-type": "application/json",
    cookie: `duemate_session=${token}; duemate_csrf=${"ab".repeat(32)}`,
    "x-csrf-token": "ab".repeat(32),
  };
  const reg = await hooks.POST(new Request("http://x/api/partner/v1/webhooks", {
    method: "POST", headers: ownerHeaders,
    body: JSON.stringify({ url: "https://partner.example/hook", events: ["invoice.created"] }),
  }));
  assert.equal(reg.status, 201);
  const regBody = await reg.json();
  assert.match(regBody.secret, /^whsec_/); assert.equal(regBody.secretShownOnce, true);
  const list = await hooks.GET(new Request("http://x/api/partner/v1/webhooks", { headers: ownerHeaders }));
  const listBody = await list.json();
  assert.equal(listBody.data.length, 1);
  assert.ok(!JSON.stringify(listBody).includes(regBody.secret));
  // Invoice creation through the staff route records first_invoice and
  // emits exactly one pending delivery (idempotent key per invoice).
  const invoices = await import("../app/api/invoices/route.ts");
  const created = await invoices.POST(new Request("http://x/api/invoices", {
    method: "POST", headers: ownerHeaders,
    body: JSON.stringify({ shopId, number: "OWN-1", amount: 7500, dueDate: "2027-02-01" }),
  }));
  assert.equal(created.status, 201);
  const deliveries: any[] = await partner.listDeliveries(d);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].status, "pending");
  assert.match(deliveries[0].idempotency_key, /^invoice\.created:/);
  const funnelRows = (await pool().query(
    "SELECT event_type FROM funnel_events WHERE distributor_id=$1", [d])).rows;
  assert.deepEqual(funnelRows.map((r: any) => r.event_type), ["first_invoice"]);
});

// --- Funnel ----------------------------------------------------------------
test("funnel: first-only idempotent, aggregate counts, no PII columns", async () => {
  const d = await mkDistributor("FunnelCo");
  assert.equal(await funnel.recordFunnelEvent(d, "workspace_created"), true);
  assert.equal(await funnel.recordFunnelEvent(d, "workspace_created"), false);
  assert.equal(await funnel.recordFunnelEvent(d, "first_shop"), true);
  await assert.rejects(() => funnel.recordFunnelEvent(d, "signed_up" as any), /unknown funnel event/);
  const agg = await funnel.funnelAggregate();
  assert.ok(agg.counts.workspace_created >= 1);
  assert.ok(agg.counts.first_shop >= 1);
  assert.ok((agg.conversionFromWorkspaceCreated.first_shop ?? 0) <= 1);
  const cols = (await pool().query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema=current_schema() AND table_name='funnel_events'`)).rows
    .map((r: any) => r.column_name).sort();
  assert.deepEqual(cols, ["distributor_id", "event_type", "id", "occurred_at", "source"]);
});
test("migration 0022 down() refuses", async () => {
  const mig = (await import("../migrations/0022_partner_integrations.js")).default;
  assert.throws(() => mig.down(), /must be retained/);
});
