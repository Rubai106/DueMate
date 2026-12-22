// v0.27.1 — regressions for the 2026-12-22 live E2E (cold start is
// hosting, noted only).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("e2e_fixes_0271", { disposable: true });
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('E2E271 Traders') RETURNING id")).rows[0].id as number;
await db.createUser("e2e271-boss", "x", "admin", D1);
const shop = await db.createShop("E2E271 Store", "01711000097", 50000, D1);
const ahead = (d: number) => new Date(Date.now() + d * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

test("verified cash covering the promise keeps it, invoice still open", async () => {
  const inv = await db.createInvoice(shop, "E2E271-PROMISE", 1500, ahead(7));
  const lock = await db.lockPromiseAtomic(inv, 500, ahead(3));
  assert.equal(lock.ok, true, JSON.stringify(lock));
  const cash = await db.recordCashPaymentAtomic(inv, 500, "CASH", "collector", "e2e271-cash-1");
  assert.equal(cash.ok, true, JSON.stringify(cash));
  if (cash.ok) assert.ok((await db.confirmCashPaymentAtomic(cash.paymentId, D1)).ok);
  const p = (await pool.query("SELECT status FROM promises WHERE invoice_id=$1", [inv])).rows[0];
  assert.equal(p.status, "KEPT");
  const i = (await pool.query("SELECT status FROM invoices WHERE id=$1", [inv])).rows[0];
  assert.equal(i.status, "OPEN", "partial payment does not settle the invoice");
});

test("delivery event in evidence timeline with moved dates", async () => {
  const { buildInvoiceEvidence } = await import("../lib/evidence.ts");
  const empty = { invoiceEvents: [], confirmations: [], disputes: [], promises: [], payments: [],
    cashAssignments: [], reversals: [], adjustments: [], fieldVisits: [], contactEvents: [] };
  const ev = buildInvoiceEvidence(
    { id: 1, number: "INV-1", shopName: "Shop", amount: 1500, dueDate: "2026-12-21",
      originalDueDate: "2026-12-20", status: "OPEN", createdAt: "2026-12-20T00:00:00Z", creditedTotal: 0 } as never,
    { ...empty, deliveries: [{ id: 1, deliveryDate: "2026-12-22", expectedDate: "2026-12-21",
      products: "soap", createdAt: "2026-12-22T01:00:00Z",
      decision: { daysLate: 1, shiftDays: 1, effectiveDate: "2026-12-25", originalDueDate: "2026-12-20", effectiveDueDate: "2026-12-21" } }] } as never);
  const d = ev.timeline.find((e) => e.kind === "delivery");
  assert.ok(d, "delivery entry present");
  assert.match(d.detail, /1 day late/);
  assert.match(d.detail, /invoice due date moved 2026-12-20 → 2026-12-21/);
});

test("source pins: sign, layout, retailer date/history, Bangla banners, refresh", () => {
  const panel = read("app/PromisePanel.tsx");
  assert.doesNotMatch(panel, /Delivery late by —/);
  assert.match(panel, /startTransition\(\(\) => router\.refresh\(\)\)/);
  assert.ok(panel.indexOf('ariaLabel="Agreed delivery date"') < panel.indexOf("Partial delivery"),
    "partial checkbox below the agreed-date input");
  assert.match(panel, /Invoice due date also moved/);
  const retailer = read("app/retailer/page.tsx");
  assert.match(retailer, /p\.current_date\|\|p\.effective_date/);
  assert.match(retailer, /Earlier confirmation \(balance has since changed\)/);
  assert.match(read("lib/db.ts"), /FROM confirmations WHERE invoice_id=f\.id ORDER BY id DESC/);
  const actions = read("app/retailer/RetailerActions.tsx");
  assert.match(actions, /msgKind==="success" \? `✓ \$\{t\.confirmSuccess\}`/);
  assert.match(actions, /msgKind==="granted" \? `✓ \$\{t\.consentSuccess\}`/);
});
