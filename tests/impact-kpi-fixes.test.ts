// Impact KPI fixes: same-cohort confirmation rate (never >100%),
// policy-block rate over policy-gated attempts only, dispute
// resolved_at (migration 0023, provable-only backfill, honest
// unknown resolution time), and business-dashboard impactReport
// demo-data suppression matching the impact page.
//
// Fixtures pass through the real upgrade path: schema at migration
// 0022, legacy disputes seeded, then 0023 applied on top.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createTestSchema, dropTestSchema, testDatabaseUrl } from "./pg-isolated-schema.mjs";
import { runMigrations } from "../scripts/migrate.mjs";
import type { ImpactCounts } from "../lib/impact.ts";

const schema = await createTestSchema("impact_kpi", 22);
const seedPool = new pg.Pool({
  connectionString: testDatabaseUrl(), max: 3,
  options: `-c search_path=${schema}`,
});
const q = async (sql: string, p: unknown[] = []) => (await seedPool.query(sql, p)).rows;

const legacyDist = (await q("INSERT INTO distributors(name) VALUES('Legacy KPI') RETURNING id"))[0].id;
const legacyShop = (await q(
  "INSERT INTO shops(name,distributor_id) VALUES('Legacy Shop',$1) RETURNING id", [legacyDist]))[0].id;
async function legacyInvoice(number: string) {
  return (await q(
    `INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date,status,created_at)
     VALUES($1,$2,$3,10000,'2026-12-01','OPEN','2026-10-20T10:00:00+06:00') RETURNING id`,
    [legacyShop, legacyDist, number]))[0].id;
}
async function legacyDispute(invoiceId: number, status: string, createdAt: string) {
  return (await q(
    "INSERT INTO disputes(invoice_id,reason,status,created_at) VALUES($1,'legacy',$2,$3) RETURNING id",
    [invoiceId, status, createdAt]))[0].id;
}
async function exitDisputedEvent(invoiceId: number, at: string) {
  await q(
    `INSERT INTO invoice_events(invoice_id,actor,kind,details,effective_at)
     VALUES($1,'system','invoice transition','{"priorStatus":"DISPUTED","status":"OPEN"}',$2)`,
    [invoiceId, at]);
}
// A: one dispute, resolved, exactly one exit transition -> provable.
const invA = await legacyInvoice("KPI-A");
const dispA = await legacyDispute(invA, "RESOLVED", "2026-11-01T10:00:00+06:00");
await exitDisputedEvent(invA, "2026-11-04T10:00:00+06:00");
// B: resolved, no audit transition -> unknown.
const invB = await legacyInvoice("KPI-B");
const dispB = await legacyDispute(invB, "RESOLVED", "2026-11-01T10:00:00+06:00");
// C: two resolved disputes, two exits -> mapping ambiguous -> unknown.
const invC = await legacyInvoice("KPI-C");
const dispC1 = await legacyDispute(invC, "RESOLVED", "2026-11-01T10:00:00+06:00");
const dispC2 = await legacyDispute(invC, "RESOLVED", "2026-11-10T10:00:00+06:00");
await exitDisputedEvent(invC, "2026-11-04T10:00:00+06:00");
await exitDisputedEvent(invC, "2026-11-12T10:00:00+06:00");
// D: still open -> never stamped.
const invD = await legacyInvoice("KPI-D");
const dispD = await legacyDispute(invD, "OPEN", "2026-11-01T10:00:00+06:00");
await exitDisputedEvent(invD, "2026-11-04T10:00:00+06:00");
// E: one resolved dispute but two exits -> ambiguous -> unknown.
const invE = await legacyInvoice("KPI-E");
const dispE = await legacyDispute(invE, "RESOLVED", "2026-11-01T10:00:00+06:00");
await exitDisputedEvent(invE, "2026-11-04T10:00:00+06:00");
await exitDisputedEvent(invE, "2026-11-06T10:00:00+06:00");

await runMigrations({ databaseUrl: testDatabaseUrl(), schema });
await q("UPDATE dataset_settings SET disposable=false");
await seedPool.end();

process.env.DUEMATE_TEST_SCHEMA = schema;
process.env.DUEMATE_PG_POOL_MAX = "3";
delete process.env.DUEMATE_DEMO_DATASET;
const db = await import("../lib/db.ts");
const impact = await import("../lib/impact.ts");
const { impactReport } = await import("../lib/intelligence-db.ts");
const pool = db.getPool();
after(async () => {
  delete process.env.DUEMATE_DEMO_DATASET;
  await db.closeDb();
  await dropTestSchema(schema);
});

// Operational workspace, period 2026-12-01..2026-12-31 (Dhaka).
const dist = (await pool.query("INSERT INTO distributors(name) VALUES('KPI Workspace') RETURNING id")).rows[0].id;
const shop = (await pool.query(
  "INSERT INTO shops(name,distributor_id) VALUES('KPI Shop',$1) RETURNING id", [dist])).rows[0].id;
async function invoice(number: string, createdAt: string, status = "OPEN") {
  return (await pool.query(
    `INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date,status,created_at)
     VALUES($1,$2,$3,10000,'2027-01-15',$4,$5) RETURNING id`,
    [shop, dist, number, status, createdAt])).rows[0].id;
}
async function confirm(invoiceId: number, at: string) {
  await pool.query("INSERT INTO confirmations(invoice_id,amount,created_at) VALUES($1,10000,$2)", [invoiceId, at]);
}
// Five pre-period invoices confirmed in the period: the old formula
// counted these in the numerator only and exceeded 100%.
for (let i = 1; i <= 5; i++) {
  const old = await invoice(`KPI-OLD-${i}`, "2026-11-15T10:00:00+06:00");
  await confirm(old, "2026-12-05T10:00:00+06:00");
}
// Period cohort of 4: one confirmed in period, one confirmed after
// the period, two never confirmed.
const p1 = await invoice("KPI-P1", "2026-12-02T10:00:00+06:00");
await confirm(p1, "2026-12-06T10:00:00+06:00");
const p2 = await invoice("KPI-P2", "2026-12-03T10:00:00+06:00");
await confirm(p2, "2027-01-05T10:00:00+06:00");
await invoice("KPI-P3", "2026-12-04T10:00:00+06:00");
await invoice("KPI-P4", "2026-12-04T11:00:00+06:00");

// Contact events in period: 5 policy-gated (2 blocked), plus
// non-gated records that must enter neither side.
async function contact(type: string, outcome: string) {
  await pool.query(
    `INSERT INTO contact_events(distributor_id,shop_id,event_type,actor,outcome,created_at)
     VALUES($1,$2,$3,'test',$4,'2026-12-10T10:00:00+06:00')`, [dist, shop, type, outcome]);
}
await contact("phone_call", "allowed");
await contact("phone_call", "allowed");
await contact("phone_call", "blocked");
await contact("retailer_link", "blocked");
await contact("auto_call", "unreached");
await contact("sr_visit", "allowed");
await contact("sr_visit", "allowed");
await contact("sr_visit", "allowed");
await contact("contact_withdrawn", "blocked");
await contact("contact_withdrawn", "blocked");
await contact("human_help", "blocked");
await contact("follow_up_blocked", "blocked");

// Period disputes: resolved in 2d, resolved in 4d, resolved with
// unknown time, still open. Plus a pre-period dispute (excluded).
async function dispute(invoiceId: number, status: string, createdAt: string, resolvedAt: string | null) {
  await pool.query(
    "INSERT INTO disputes(invoice_id,reason,status,created_at,resolved_at) VALUES($1,'kpi',$2,$3,$4)",
    [invoiceId, status, createdAt, resolvedAt]);
}
await dispute(p1, "RESOLVED", "2026-12-05T10:00:00+06:00", "2026-12-07T10:00:00+06:00");
await dispute(p2, "RESOLVED", "2026-12-05T10:00:00+06:00", "2026-12-09T10:00:00+06:00");
await dispute(p1, "RESOLVED", "2026-12-06T10:00:00+06:00", null);
await dispute(p2, "OPEN", "2026-12-07T10:00:00+06:00", null);
await dispute(p1, "RESOLVED", "2026-11-05T10:00:00+06:00", "2026-11-06T10:00:00+06:00");

// Verified money: operational counts, sandbox never does.
await pool.query(
  `INSERT INTO payments(invoice_id,shop_id,amount,source,matched,environment,paid_at)
   VALUES($1,$2,10000,'CASH',true,'operational','2026-12-08'),($1,$2,7777,'CASH',true,'sandbox','2026-12-08')`,
  [p1, shop]);

test("migration 0023 backfills resolved_at only where the audit trail proves it", async () => {
  const rows = (await pool.query(
    "SELECT id, resolved_at FROM disputes WHERE id = ANY($1::int[]) ORDER BY id",
    [[dispA, dispB, dispC1, dispC2, dispD, dispE]])).rows;
  const byId = new Map(rows.map((r: any) => [Number(r.id), r.resolved_at]));
  assert.equal(new Date(byId.get(dispA)).toISOString(),
    new Date("2026-11-04T10:00:00+06:00").toISOString(), "provable resolution moment backfilled");
  for (const id of [dispB, dispC1, dispC2, dispD, dispE])
    assert.equal(byId.get(id), null, `dispute ${id} resolved_at must stay unknown, not invented`);
});

test("compute: resolution time is honest unknown, never zero", () => {
  const base: ImpactCounts = {
    promisesKept: 0, promisesDecided: 0, verifiedReceived: 0, confirmedInvoices: 0,
    invoicesIssued: 0, disputesOpened: 2, disputesResolved: 2,
    disputesResolvedKnownTime: 0, disputeResolutionMedianDays: null,
    pendingCash: 0, pendingCashCount: 0, creditNotesApproved: 0, creditNotesDecided: 0,
    reversals: 0, verifiedPayments: 0, contactBlocked: 0, contactPolicyGated: 0,
    fieldVisitsReviewed: 0, fieldVisits: 0, overdueOutstanding: 0, overdueInvoices: 0,
  };
  const unknown = impact.computeImpactMetrics(base).find((m) => m.definition.key === "dispute_resolution_time")!;
  assert.equal(unknown.value, null);
  assert.match(unknown.note ?? "", /unknown for all 2/);
  const known = impact.computeImpactMetrics({
    ...base, disputesResolvedKnownTime: 1, disputeResolutionMedianDays: 2,
  }).find((m) => m.definition.key === "dispute_resolution_time")!;
  assert.equal(known.value, 2);
  assert.match(known.note ?? "", /1 of 2/);
  assert.ok(impact.IMPACT_METRICS.some((d) => d.key === "dispute_resolution_time" && d.unit === "days"));
});

test("measuredImpact: confirmation same cohort/period, policy-gated denominator, resolution median", async () => {
  const report = await impact.measuredImpact(dist, "2026-12-01", "2026-12-31");
  assert.equal(report.demoExcluded, false);
  const byKey = Object.fromEntries(report.metrics!.map((m) => [m.definition.key, m]));

  const conf = byKey.balance_confirmation_rate;
  assert.equal(conf.numerator, 1, "only period invoices confirmed in the period");
  assert.equal(conf.denominator, 4);
  assert.equal(conf.value, 25);
  assert.ok(conf.value! <= 100);

  const policy = byKey.contact_policy_block_rate;
  assert.equal(policy.numerator, 2, "only gated blocked attempts");
  assert.equal(policy.denominator, 5, "only gated attempts (allowed+blocked+unreached)");
  assert.equal(policy.value, 40);

  assert.equal(byKey.dispute_resolved_share.value, 75);
  const resTime = byKey.dispute_resolution_time;
  assert.equal(resTime.value, 3, "median of 2d and 4d");
  assert.equal(resTime.numerator, 2);
  assert.equal(resTime.denominator, 3);
  assert.match(resTime.note ?? "", /2 of 3/);
});

test("impactReport: gated blocked count and operational-only verified money", async () => {
  const r = await impactReport(dist);
  assert.equal(r.demoExcluded, false);
  assert.equal(r.blocked, 2, "withdrawals/human-help/intent stops are not policy blocks");
  assert.equal(r.withdrawals, 2);
  assert.equal(Number(r.verified_received), 10000, "sandbox payment excluded");
  assert.equal(r.confirmed_balances, 7);
});

test("resolveDispute stamps resolved_at", async () => {
  const inv = await invoice("KPI-RESOLVE", "2026-12-08T10:00:00+06:00", "DISPUTED");
  await pool.query("INSERT INTO disputes(invoice_id,reason,status) VALUES($1,'kpi','OPEN')", [inv]);
  await db.resolveDispute(inv, "agreed");
  const row = (await pool.query(
    "SELECT status, resolved_at FROM disputes WHERE invoice_id=$1", [inv])).rows[0];
  assert.equal(row.status, "RESOLVED");
  assert.ok(row.resolved_at, "resolved_at stamped at resolution");
});

test("impactReport suppresses demo data exactly like the impact page", async () => {
  await pool.query("UPDATE dataset_settings SET disposable=true");
  process.env.DUEMATE_DEMO_DATASET = "true";
  try {
    const r = await impactReport(dist);
    assert.equal(r.demoExcluded, true);
    assert.equal(r.confirmed_balances, null, "withheld, not zero");
    assert.equal(r.verified_received, null);
    assert.equal(r.blocked, null);
    assert.ok(r.demoNote);
    const page = await impact.measuredImpact(dist, "2026-12-01", "2026-12-31");
    assert.equal(page.demoExcluded, true);
    assert.equal(page.metrics, null);
  } finally {
    delete process.env.DUEMATE_DEMO_DATASET;
    await pool.query("UPDATE dataset_settings SET disposable=false");
  }
  const restored = await impactReport(dist);
  assert.equal(restored.demoExcluded, false);
  assert.equal(restored.blocked, 2);
});
