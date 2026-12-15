// Step 4 issues (v0.23.14): cash idempotency stale total, webhook tick
// scheduling + backlog, health version, Bangla positioning precision.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("step4_issues");
after(async () => { await teardownTestSchema(schema, db); });

test("idempotent cash retry reports current paid total after a later confirmed payment", async () => {
  const shop = await db.createShop("Step4 Shop", "01710000099", 50000);
  const inv = await db.createInvoice(shop, "INV-STEP4", 1000, "2027-01-01");
  const first = await db.recordCashPaymentAtomic(inv, 300, "CASH", "first", "step4-key-1");
  assert.ok(first.ok);
  if (first.ok) assert.ok((await db.confirmCashPaymentAtomic(first.paymentId)).ok);
  const later = await db.recordCashPaymentAtomic(inv, 200, "CASH", "later", "step4-key-2");
  assert.ok(later.ok);
  if (later.ok) assert.ok((await db.confirmCashPaymentAtomic(later.paymentId)).ok);
  const retry = await db.recordCashPaymentAtomic(inv, 300, "CASH", "first", "step4-key-1");
  assert.ok(retry.ok);
  if (retry.ok) {
    assert.equal(retry.duplicate, true);
    assert.equal(retry.paidTotal, 500, "retry must include the later confirmed payment");
    assert.equal(retry.remaining, 500);
  }
});

test("webhook retries ride the tick ping and backlog is countable", () => {
  const tick = readFileSync("app/api/calls/auto/tick/route.ts", "utf8");
  assert.match(tick, /deliverDueWebhooks/);
  assert.match(tick, /webhookBacklog/);
  const sender = readFileSync("lib/webhook-sender.ts", "utf8");
  assert.match(sender, /webhookDeliveryCounts/);
  assert.match(readFileSync("render.yaml", "utf8"), /Render cron jobs are paid/);
});

test("health ready reports package version; Bangla claim is precise", () => {
  assert.match(readFileSync("app/api/health/ready/route.ts", "utf8"), /version,/);
  const readme = readFileSync("README.md", "utf8");
  assert.match(readme, /Bangla-enabled retailer negotiation/);
  assert.match(readme, /staff dashboard is primarily English/);
  assert.doesNotMatch(readme, /Bangla-first trade-credit/);
});
