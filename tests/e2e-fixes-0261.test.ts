// v0.26.1 — regressions for the 2026-12-21 live E2E (bKash OTP and
// Groq key excluded: provider/operator, not code).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
register("./auth-hooks.mjs", import.meta.url);
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
const { schema, db } = await setupTestSchema("e2e_fixes_0261", { disposable: true });
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { saveReview } = await import("../lib/follow-up.ts");
const { disputeDetails } = await import("../lib/disputes.ts");
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('E2E Traders') RETURNING id")).rows[0].id as number;
const boss = await db.createUser("e2e-boss", "x", "admin", D1);
const staff = await db.createUser("e2e-staff", "x", "staff", D1);
const shop = await db.createShop("E2E Store", "01711000091", 50000, D1);
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });

test("visit recorded on a bill appears in Routes field visits + today count", async () => {
  const inv = await db.createInvoice(shop, "E2E-VISIT", 1000, "2027-01-10");
  const r = await saveReview(D1, staff, { invoiceId: inv, version: 1, result: "unavailable",
    channel: "visit", identity: "not_verified", key: randomUUID(), date: "2027-01-12" });
  assert.equal(r.status, 201, JSON.stringify(r));
  const visits = await db.listFieldVisits(D1, {});
  assert.equal(visits.length, 1);
  assert.equal(visits[0].invoice_number, "E2E-VISIT");
  assert.equal(visits[0].outcome, "not_available");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });
  const routes = await db.routeSummaries(D1, today);
  assert.equal(routes.reduce((t, x) => t + Number(x.visits_today), 0), 1);
});

test("dispute amount frozen; credit cannot eat disputed part pre-decision", async () => {
  const inv = await db.createInvoice(shop, "E2E-DISP", 10000, "2027-01-10");
  const id = await db.openDispute(inv, "wrong charge on part", "WRONG_AMOUNT", undefined,
    { openedBy: "retailer", disputedAmount: 1800 });
  const big = await db.createAdjustment({ distributorId: D1, actor: { id: staff, role: "staff" },
    invoiceId: inv, category: "other", description: "credit", quantity: null, amount: 9000,
    reason: "checked", supportingRef: "", idempotencyKey: null, submit: true });
  assert.equal(big.status, 201, JSON.stringify(big));
  const bigId = (big.body.adjustment as { id: number }).id;
  const refused = await db.decideAdjustment({ distributorId: D1, actor: { id: boss, role: "admin" },
    id: bigId, decision: "approve", note: "" });
  assert.equal(refused.status, 409, JSON.stringify(refused));
  assert.match(String(refused.body.error), /undisputed part/);
  const okNote = await db.createAdjustment({ distributorId: D1, actor: { id: staff, role: "staff" },
    invoiceId: inv, category: "other", description: "credit", quantity: null, amount: 8200,
    reason: "checked", supportingRef: "", idempotencyKey: null, submit: true });
  const okId = (okNote.body.adjustment as { id: number }).id;
  assert.equal((await db.decideAdjustment({ distributorId: D1, actor: { id: boss, role: "admin" },
    id: okId, decision: "approve", note: "" })).status, 200);
  const [d] = await disputeDetails(D1, { disputeId: id });
  assert.equal(Number(d.disputed_amount), 1800, "frozen, not drifted to remaining");
  assert.equal(Number(d.remaining), 1800);
});

test("stale bKash pending/executed expire to failed after two hours", async () => {
  const inv = await db.createInvoice(shop, "E2E-BK", 100, "2027-01-10");
  const a = await db.createPaymentAttempt(inv, 100);
  await db.updatePaymentAttempt(a.id, { bkash_payment_id: "E2E-PAY-1", status: "pending_verification" });
  await pool.query("UPDATE payment_attempts SET created_at = now() - interval '3 hours' WHERE id=$1", [a.id]);
  await db.expireStaleBkashAttempts(D1);
  assert.equal((await db.getPaymentAttempt(a.id))!.status, "failed");
  const verify = read("lib/bkash-verify.ts");
  assert.match(verify, /attempt\.status === "failed"[\s\S]{0,400}stays marked failed/);
});

test("record cash preselect wiring + lows source pins", () => {
  assert.match(read("app/dashboard/shops/[id]/page.tsx"), /settlement\?shopId=\$\{p\.shop\.id\}.*invoiceId=\$\{urgent\.id\}/);
  assert.match(read("app/dashboard/settlement/page.tsx"), /initialInvoiceId=\{wantInvoice/);
  assert.match(read("app/SettlementBlocks.tsx"), /initialInvoiceId/);
  assert.match(read("app/dashboard/ageing/page.tsx"), /AGEING_BUCKET_LABEL\[m\.bucket\]/);
  assert.doesNotMatch(read("app/not-found.tsx"), /retailer sent you here/);
  assert.match(read("app/retailer/page.tsx"), /bg-vault-gold px-3 text-sm font-semibold text-white/);
  assert.match(read("app/dashboard/settings/page.tsx"), /TopBar section="settings" hideTitle/);
  assert.match(read("app/AddForms.tsx"), /onChange=\{\(\) => setWarning\(null\)\}/);
});
