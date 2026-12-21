// v0.26.2 — stale summaries + Routes visit label (2026-12-21 E2E lows).
// 1. A shop visit saved as "talked, no amount or date" (follow-up
//    result "discussed") showed as "Other" in Routes: the write
//    mapping fell through to field-visit outcome "other" and the read
//    side had no "discussed" label. Both sides now agree.
// 2. Summaries read stale until reload after a saved visit / cash
//    allocation / consent change: the mutation components now hold
//    their busy state through a transition-wrapped router.refresh()
//    (the SettlementBlocks pattern), and CashAssignment refreshes
//    even when a remainder stays unallocated.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
register("./auth-hooks.mjs", import.meta.url);
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
const { schema, db } = await setupTestSchema("e2e_fixes_0262_stale", { disposable: true });
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { saveReview, visitOutcomeForResult } = await import("../lib/follow-up.ts");
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('Stale Traders') RETURNING id")).rows[0].id as number;
const staff = await db.createUser("stale-staff", "x", "staff", D1);
const shop = await db.createShop("Stale Store", "01711000092", 50000, D1);
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });

test("visitOutcomeForResult maps discussed to its own outcome, never other", () => {
  assert.equal(visitOutcomeForResult("discussed"), "discussed");
  assert.equal(visitOutcomeForResult("proposed"), "proposed_date");
  assert.equal(visitOutcomeForResult("accepted"), "proposed_date");
  assert.equal(visitOutcomeForResult("payment_reported"), "payment_reported");
  assert.equal(visitOutcomeForResult("dispute"), "disputed");
  assert.equal(visitOutcomeForResult("unavailable"), "not_available");
  assert.equal(visitOutcomeForResult("declined"), "refused");
  assert.ok(db.VISIT_OUTCOMES.includes("discussed"), "SR visit route accepts discussed");
});

test("talked-no-amount visit is stored as discussed and labelled in Routes", async () => {
  const inv = await db.createInvoice(shop, "STALE-VISIT", 1000, "2027-01-10");
  const r = await saveReview(D1, staff, { invoiceId: inv, version: 1, result: "discussed",
    channel: "visit", identity: "verified", key: randomUUID() });
  assert.equal(r.status, 201, JSON.stringify(r));
  const visits = await db.listFieldVisits(D1, {});
  const v = visits.find((x: { invoice_id: number | null }) => x.invoice_id === inv);
  assert.ok(v, "field visit recorded");
  assert.equal(v.outcome, "discussed");
  // Read side: Routes (and the SR dropdown, which shares the map)
  // labels it as what was saved, not "Other".
  assert.match(read("app/RoutesPanel.tsx"), /discussed: "Talked, no amount or date"/);
  assert.match(read("migrations/0040_visit_outcome_discussed.js"), /'discussed'/);
});

test("mutation components refresh through a transition, cash always refreshes", () => {
  for (const f of ["app/FollowUpWorkflow.tsx", "app/RetailerContact.tsx", "app/PolicyPanel.tsx"]) {
    const src = read(f);
    assert.match(src, /useTransition/, `${f} wraps refresh in a transition`);
    assert.match(src, /startRefresh\(\(\) => router\.refresh\(\)\)/, `${f} refreshes after mutation`);
    assert.match(src, /refreshing/, `${f} holds busy/disabled while refreshing`);
  }
  const cash = read("app/CashAssignment.tsx");
  assert.doesNotMatch(cash, /if \(remainder <= 0\) router\.refresh\(\)/,
    "allocation with a remainder must still refresh totals");
  assert.match(cash, /router\.refresh\(\);/);
  // Cash confirm already followed the pattern; pin it.
  assert.match(read("app/SettlementBlocks.tsx"), /startRefresh\(\(\) => router\.refresh\(\)\)/);
});
