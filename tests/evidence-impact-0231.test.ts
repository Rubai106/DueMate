// v0.23.0 follow-up: Invoice Resolution Evidence Timeline, impact
// framework, and the guarded synthetic demo scenario.
//
// Pure parts (builder, impact compute, demo guard) need no database
// rows; the DB parts prove tenant isolation of the evidence queries,
// that the seeded 12-step scenario explains itself correctly through
// the real query layer, and that demo data is excluded from impact.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { buildInvoiceEvidence, type EvidenceRecords } from "../lib/evidence.ts";
import { IMPACT_METRICS, computeImpactMetrics } from "../lib/impact.ts";
// @ts-expect-error plain-JS script, no type declarations
import { demoScenarioGuard, seedDemoScenario, DEMO_INVOICE_NUMBER, DEMO_INVOICE2_NUMBER } from "../scripts/demo-scenario.mjs";

const { schema, db } = await setupTestSchema("evidence", { disposable: true });
const evidenceDb = await import("../lib/evidence-db.ts");
const impact = await import("../lib/impact.ts");
after(() => teardownTestSchema(schema, db));

const emptyRecords = (): EvidenceRecords => ({
  invoiceEvents: [], confirmations: [], disputes: [], promises: [],
  payments: [], cashAssignments: [], reversals: [], adjustments: [],
  fieldVisits: [], contactEvents: [],
});

test("evidence builder: original, verified, credit, pending, promised, reversed", () => {
  const records = emptyRecords();
  records.confirmations.push({ id: 1, amount: 50000, note: "", balanceVersion: 1, createdAt: "2026-12-01T10:00:00Z" });
  records.promises.push(
    { id: 1, amount: 20000, promisedDate: "2026-12-05", status: "KEPT", expiredAt: null, originalPromisedDate: null, confirmationSource: "retailer-link", createdAt: "2026-12-01T11:00:00Z" },
    { id: 2, amount: 25000, promisedDate: "2026-12-20", status: "LOCKED", expiredAt: null, originalPromisedDate: null, confirmationSource: "retailer-link", createdAt: "2026-12-10T10:00:00Z" }
  );
  records.payments.push(
    { id: 1, amount: 20000, source: "CASH", reference: "receipt 1", matched: true, environment: "operational", paidAt: "2026-12-05", createdAt: "2026-12-05T10:00:00Z", allocated: true, reversed: false },
    { id: 2, amount: 10000, source: "CASH", reference: "", matched: false, environment: "operational", paidAt: "2026-12-13", createdAt: "2026-12-13T10:00:00Z", allocated: false, reversed: false },
    { id: 3, amount: 8000, source: "CASH", reference: "", matched: false, environment: "operational", paidAt: "2026-12-06", createdAt: "2026-12-06T10:00:00Z", allocated: false, reversed: true }
  );
  records.reversals.push({ paymentId: 3, actorName: "owner", reason: "Wrong invoice.", originalAmount: 8000, createdAt: "2026-12-08T10:00:00Z" });
  records.adjustments.push(
    { id: 1, reference: "CN-1", category: "damaged", description: "Damaged goods", amount: 5000, reason: "Agreed with shop", status: "approved", createdAt: "2026-12-07T09:00:00Z", decidedAt: "2026-12-07T14:00:00Z", decisionNote: "" },
    { id: 2, reference: "CN-2", category: "return", description: "Returns", amount: 3000, reason: "Goods returned", status: "submitted", createdAt: "2026-12-12T09:00:00Z", decidedAt: null, decisionNote: "" }
  );
  records.disputes.push({ id: 1, reason: "Damaged delivery", category: "DAMAGED_GOODS", status: "RESOLVED", resolutionNote: "Credited CN-1", createdAt: "2026-12-06T12:00:00Z" });

  const { timeline, summary } = buildInvoiceEvidence(
    { id: 9, number: "INV-9", shopName: "Shop", amount: 50000, dueDate: "2026-11-30", status: "OPEN", createdAt: "2026-11-23T10:00:00Z", creditedTotal: 5000 },
    records
  );

  assert.equal(summary.original, 50000);
  assert.equal(summary.verifiedReceived, 20000);
  assert.equal(summary.approvedCredits, 5000);
  assert.equal(summary.stillOwed, 25000);
  assert.equal(summary.pendingCash, 10000);
  assert.equal(summary.pendingCredits, 3000);
  assert.equal(summary.promisedOpen, 25000);
  assert.equal(summary.promisedTotal, 45000);
  assert.equal(summary.reversedTotal, 8000);
  assert.equal(summary.creditsMatchRecorded, true);
  assert.match(summary.explanation, /still owed/);
  assert.ok(summary.notCounted.some((l) => /not yet owner-confirmed/.test(l)));
  assert.ok(summary.notCounted.some((l) => /promise is not money/.test(l)));

  // Timeline is chronological, invoice first; the reversed pair
  // reduces then restores and cancels out of the running balance.
  assert.equal(timeline[0].kind, "invoice");
  const ats = timeline.map((e) => e.at);
  assert.deepEqual(ats, [...ats].sort());
  const reversedPayment = timeline.find((e) => e.key === "payment-3")!;
  const reversal = timeline.find((e) => e.key === "reversal-3")!;
  assert.equal(reversedPayment.effect, "reduces");
  assert.equal(reversal.effect, "restores");
  // 50,000 −20,000 verified −8,000 later-reversed −5,000 credit
  // +8,000 restored = 25,000: the reversed pair cancels out.
  assert.equal(reversal.balanceAfter, 25000);
  const pending = timeline.find((e) => e.key === "payment-2")!;
  assert.equal(pending.effect, "pending");
  assert.equal(pending.balanceAfter, null);
  const lastMoving = [...timeline].reverse().find((e) => e.balanceAfter !== null)!;
  assert.equal(lastMoving.balanceAfter, summary.stillOwed);
  // Every entry names its canonical source table; no invented reasons.
  assert.ok(timeline.every((e) => e.source.length > 0));
  assert.match(timeline.find((e) => e.key === "dispute-1")!.detail, /Damaged delivery/);
});

test("evidence builder: credited_total mismatch is flagged, not hidden", () => {
  const records = emptyRecords();
  records.adjustments.push({ id: 1, reference: "CN-1", category: "return", description: "x", amount: 4000, reason: "y", status: "approved", createdAt: "2026-12-01T10:00:00Z", decidedAt: "2026-12-01T12:00:00Z", decisionNote: "" });
  const { summary } = buildInvoiceEvidence(
    { id: 1, number: "INV-1", shopName: "S", amount: 10000, dueDate: "2026-12-01", status: "OPEN", createdAt: "2026-11-01T10:00:00Z", creditedTotal: 0 },
    records
  );
  assert.equal(summary.creditsMatchRecorded, false);
  assert.equal(summary.recordedCreditedTotal, 0);
});

test("impact definitions are complete and compute handles zero denominators", () => {
  for (const def of IMPACT_METRICS) {
    assert.ok(def.formula && def.numerator && def.period && def.source, def.key);
    assert.ok(def.exclusions && def.limitations, def.key);
    assert.ok(def.denominator === null || def.denominator.length > 0, def.key);
  }
  const zero = computeImpactMetrics({
    promisesKept: 0, promisesDecided: 0, verifiedReceived: 0, confirmedInvoices: 0,
    invoicesIssued: 0, disputesOpened: 0, disputesResolved: 0, disputesResolvedKnownTime: 0,
    disputeResolutionMedianDays: null, pendingCash: 0,
    pendingCashCount: 0, creditNotesApproved: 0, creditNotesDecided: 0,
    reversals: 0, verifiedPayments: 0, contactBlocked: 0, contactPolicyGated: 0,
    fieldVisitsReviewed: 0, fieldVisits: 0, overdueOutstanding: 0, overdueInvoices: 0,
  });
  for (const m of zero.filter((x) => x.definition.unit === "percent"))
    assert.equal(m.value, null, `${m.definition.key} must be not-measured, not 0%`);

  const some = computeImpactMetrics({
    promisesKept: 3, promisesDecided: 4, verifiedReceived: 70000, confirmedInvoices: 2,
    invoicesIssued: 5, disputesOpened: 1, disputesResolved: 1, disputesResolvedKnownTime: 1,
    disputeResolutionMedianDays: 3.5, pendingCash: 10000,
    pendingCashCount: 1, creditNotesApproved: 1, creditNotesDecided: 2,
    reversals: 1, verifiedPayments: 4, contactBlocked: 1, contactPolicyGated: 4,
    fieldVisitsReviewed: 1, fieldVisits: 2, overdueOutstanding: 25000, overdueInvoices: 1,
  });
  const byKey = Object.fromEntries(some.map((m) => [m.definition.key, m]));
  assert.equal(byKey.promise_kept_rate.value, 75);
  assert.equal(byKey.verified_received.value, 70000);
  assert.equal(byKey.verified_received.denominator, null);
  assert.equal(byKey.contact_policy_block_rate.value, 25);
  assert.equal(byKey.dispute_resolution_time.value, 3.5);
});

test("demo scenario guard refuses live/remote/non-demo environments", () => {
  const ok = {
    DUEMATE_DEMO_SCENARIO: "true", DUEMATE_DEMO_DATASET: "true",
    DATABASE_URL: "postgresql://u@127.0.0.1:5432/duemate_demo",
  };
  assert.deepEqual(demoScenarioGuard(ok), []);
  assert.ok(demoScenarioGuard({ ...ok, DUEMATE_DEMO_SCENARIO: "" }).length > 0);
  assert.ok(demoScenarioGuard({ ...ok, DUEMATE_DEMO_DATASET: "false" }).length > 0);
  assert.ok(demoScenarioGuard({ ...ok, DATABASE_URL: "postgresql://u@db.example.com:5432/duemate_demo" })
    .some((r: string) => /not local/.test(r)));
  assert.ok(demoScenarioGuard({ ...ok, DATABASE_URL: "postgresql://u@127.0.0.1:5432/duemate" })
    .some((r: string) => /_demo/.test(r)));
  assert.ok(demoScenarioGuard({ ...ok, DATABASE_URL: "" }).length > 0);
  assert.ok(demoScenarioGuard({}).length >= 3);
});

test("evidence queries are tenant-scoped (same invoice number, two workspaces)", async () => {
  const pool = db.getPool();
  const d = (await pool.query("INSERT INTO distributors(name) VALUES('Evidence A'),('Evidence B') RETURNING id")).rows;
  const shopA = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Shop A',$1) RETURNING id", [d[0].id])).rows[0];
  const shopB = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Shop B',$1) RETURNING id", [d[1].id])).rows[0];
  const invA = (await pool.query(
    "INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'INV-1',50000,'2026-12-01') RETURNING id", [shopA.id])).rows[0];
  await pool.query(
    "INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'INV-1',99999,'2026-12-01')", [shopB.id]);
  await pool.query(
    "INSERT INTO payments(invoice_id,shop_id,amount,source,matched) VALUES($1,$2,20000,'CASH',true)",
    [invA.id, shopA.id]);

  const a = await evidenceDb.getInvoiceEvidence(d[0].id, "INV-1");
  assert.ok(a);
  assert.equal(a.evidence.invoice.shopName, "Shop A");
  assert.equal(a.evidence.summary.original, 50000);
  assert.equal(a.evidence.summary.verifiedReceived, 20000);
  assert.equal(a.evidence.summary.stillOwed, 30000);

  const b = await evidenceDb.getInvoiceEvidence(d[1].id, "INV-1");
  assert.ok(b);
  assert.equal(b.evidence.invoice.shopName, "Shop B");
  assert.equal(b.evidence.summary.stillOwed, 99999);

  assert.equal(await evidenceDb.getInvoiceEvidence(d[0].id, "INV-DOES-NOT-EXIST"), null);
  const foundA = await evidenceDb.searchInvoicesForEvidence(d[0].id, "INV-1");
  assert.equal(foundA.length, 1);
  assert.equal(foundA[0].shopName, "Shop A");
  const foundShopBFromA = await evidenceDb.searchInvoicesForEvidence(d[0].id, "Shop B");
  assert.equal(foundShopBFromA.length, 0);
});

test("seeded 12-step demo scenario explains itself; impact excludes demo", async () => {
  const pool = db.getPool();
  const client = await pool.connect();
  let seeded: any;
  try {
    await client.query("BEGIN");
    seeded = await seedDemoScenario(client);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  const main = await evidenceDb.getInvoiceEvidence(seeded.distributorId, DEMO_INVOICE_NUMBER);
  assert.ok(main);
  const s = main.evidence.summary;
  assert.equal(s.original, 50000);
  assert.equal(s.verifiedReceived, 20000);
  assert.equal(s.approvedCredits, 5000);
  assert.equal(s.stillOwed, 25000);
  assert.equal(s.promisedOpen, 25000);
  assert.equal(s.pendingCash, 10000);
  assert.equal(s.creditsMatchRecorded, true);
  const kinds = new Set(main.evidence.timeline.map((e) => e.kind));
  for (const kind of ["invoice", "contact", "field_visit", "confirmation", "promise", "payment", "cash_assignment", "dispute", "adjustment"])
    assert.ok(kinds.has(kind as never), `timeline should include ${kind}`);
  assert.ok(main.evidence.timeline.some((e) => /blocked/.test(e.title)));

  const second = await evidenceDb.getInvoiceEvidence(seeded.distributorId, DEMO_INVOICE2_NUMBER);
  assert.ok(second);
  assert.equal(second.evidence.summary.reversedTotal, 8000);
  assert.equal(second.evidence.summary.verifiedReceived, 0);
  assert.equal(second.evidence.summary.stillOwed, 8000);
  assert.equal(second.evidence.invoice.status, "ALLOCATION_REVIEW");

  // Disposable demo dataset: impact values are excluded, definitions remain.
  const report = await impact.measuredImpact(seeded.distributorId, "2026-01-01", "2026-12-31");
  assert.equal(report.demoExcluded, true);
  assert.equal(report.metrics, null);
  assert.equal(report.definitions.length, IMPACT_METRICS.length);
});
