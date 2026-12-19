// Retest residuals (v0.23.9, 15 Dec): fairness panel double-shift,
// dispute badge ignoring human-review escalations, evidence/ledger
// due date with no original shown after a late-delivery shift.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { fairnessDates } from "../lib/rules.ts";
import { buildInvoiceEvidence, type EvidenceRecords } from "../lib/evidence.ts";

const { schema, db } = await setupTestSchema("retest_residuals_0239");
after(() => teardownTestSchema(schema, db));
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const rule = { shiftPerLateDay: 1, maxShiftDays: 7 };

test("1: fairness dates never double-shift an already-moved promise", () => {
  // Live retest: locked 18 Dec, delivery 4 days late moved it to
  // 22 Dec; panel showed 22 PROMISED / 26 ADJUSTED.
  assert.deepEqual(
    fairnessDates({ promisedDate: "2026-12-22", originalPromisedDate: "2026-12-18", deliveryLateDays: 4, rule }),
    { promised: "2026-12-18", adjusted: "2026-12-22", shiftDays: 4 }
  );
  // No recorded original: rule applies to the promised date once.
  assert.deepEqual(
    fairnessDates({ promisedDate: "2026-12-18", originalPromisedDate: null, deliveryLateDays: 4, rule }),
    { promised: "2026-12-18", adjusted: "2026-12-22", shiftDays: 4 }
  );
  assert.deepEqual(
    fairnessDates({ promisedDate: "2026-12-18", deliveryLateDays: 0, rule }),
    { promised: "2026-12-18", adjusted: "2026-12-18", shiftDays: 0 }
  );
  const panel = src("app/PromisePanel.tsx");
  assert.match(panel, /fairnessDates\(/);
  assert.match(panel, /originalPromisedDate/);
  assert.doesNotMatch(panel, /shiftDueDate\(prom\.promisedDate/);
});

test("2: dispute count includes human-review escalations, once per invoice", async () => {
  const shop = await db.createShop("RR Shop", "01710000401", 100000);
  const invA = await db.createInvoice(shop, "RR-A", 500, "2027-01-01");
  const invB = await db.createInvoice(shop, "RR-B", 500, "2027-01-01");
  assert.equal((await db.sidebarCounts(1)).disputes, 0);
  // Escalated but not DISPUTED: badge must not read 0 open.
  await db.createEscalation(invA, "needs a person", "");
  assert.equal((await db.sidebarCounts(1)).disputes, 1);
  // Second escalation on the same invoice still counts once.
  await db.createEscalation(invA, "again", "");
  assert.equal((await db.sidebarCounts(1)).disputes, 1);
  // A disputed invoice with an escalation also counts once.
  await db.getPool().query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [invB]);
  await db.createEscalation(invB, "disputed too", "");
  assert.equal((await db.sidebarCounts(1)).disputes, 2);
  const page = src("app/dashboard/disputes/page.tsx");
  assert.match(page, /with human review below/);
});

test("3: original due date survives the shift for ledger + evidence", async () => {
  const shop = await db.createShop("RR Due Shop", "01710000402", 100000);
  const inv = await db.createInvoice(shop, "RR-DUE", 100, "2026-12-05");
  const pool = db.getPool();
  const promiseId = (await pool.query(
    "INSERT INTO promises(invoice_id,amount,promised_date,original_promised_date,delivery_late_days,status) VALUES($1,50,'2026-12-22','2026-12-18',4,'LOCKED') RETURNING id",
    [inv]
  )).rows[0].id;
  await pool.query("UPDATE invoices SET due_date='2026-12-09' WHERE id=$1", [inv]);
  await pool.query(
    "INSERT INTO deliveries(promise_id,delivery_date,expected_delivery_date,products,price,evidence,decision) VALUES($1,'2026-12-14','2026-12-10','rice',100,'note',$2)",
    [promiseId, JSON.stringify({ originalDueDate: "2026-12-05", effectiveDueDate: "2026-12-09" })]
  );
  const orig = await db.originalDueDates(1);
  assert.equal(orig.get(inv), "2026-12-05");
  const records: EvidenceRecords = {
    invoiceEvents: [], confirmations: [], disputes: [], promises: [],
    payments: [], cashAssignments: [], reversals: [], adjustments: [],
    fieldVisits: [], contactEvents: [],
  };
  const { timeline } = buildInvoiceEvidence(
    { id: inv, number: "RR-DUE", shopName: "RR Due Shop", amount: 100, dueDate: "2026-12-09", originalDueDate: orig.get(inv), status: "OPEN", createdAt: "2026-12-01T10:00:00Z", creditedTotal: 0 },
    records
  );
  assert.match(timeline[0].detail, /due 2026-12-09 \(moved from 2026-12-05 because the delivery was late\)/);
  // v0.25.0: the retailer profile shows it per invoice (the Ledger became Retailers).
  assert.match(src("app/dashboard/shops/[id]/page.tsx"), /moved from .* because the delivery was late/);
  assert.match(src("lib/evidence-db.ts"), /originalDueDate/);
});
