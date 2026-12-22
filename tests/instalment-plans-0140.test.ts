// Instalment schedules (audit J-P1-02, Batch 3 item 1).
//
// When a retailer picks an instalment option, the FULL plan (amounts
// + dates) is stored as plan rows linked to the invoice: only the
// first row is LOCKED; the later rows are TO_ARRANGE — a schedule,
// never a locked promise. Locking a later instalment flips its row
// to LOCKED under the same Lock check; closing its promise moves it
// to KEPT/BROKEN; settling the invoice closes the plan.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
// Fixture dates relative to Dhaka today + 7 days, not hardcoded:
// promise fixtures written against 2026-12-20 expired the next day
// (past promised dates are refused). Offsets preserve relationships.
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const BASE = addDaysISO(dhakaTodayISO(), 7);
const D = (offset: number) => addDaysISO(BASE, offset);


register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("instalment_plans_0140");


const { instalmentPlanDates } = await import("../lib/rules.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

// ৳9,000 invoice due 2026-12-20: the instalment option is
// [3000, 3000, 3000] (first = ceil(9000/3)), first date = due date.
const shop = await db.createShop("Plan Shop", "01710000081", 50000);
const inv = await db.createInvoice(shop, "INV-P1", 9000, D(0));
const invPlain = await db.createInvoice(shop, "INV-P2", 9000, D(0));
const invSettle = await db.createInvoice(shop, "INV-P3", 9000, D(0));
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent

test("instalmentPlanDates: first date, then weekly", () => {
  assert.deepEqual(instalmentPlanDates(D(0), 3), [
    D(0),
    D(7),
    D(14),
  ]);
  assert.deepEqual(instalmentPlanDates(D(0), 1), [D(0)]);
});

test("locking the instalment option stores the full plan", async () => {
  const lock = await db.lockPromiseAtomic(inv, 3000, D(0));
  assert.equal(lock.ok, true);
  const plans = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === inv);
  assert.equal(plans.length, 3);
  assert.equal(plans[0].status, "LOCKED");
  assert.equal(plans[0].promise_id, lock.ok ? lock.promiseId : null);
  assert.equal(plans[0].amount, 3000);
  assert.equal(plans[0].due_date, D(0));
  assert.equal(plans[1].status, "TO_ARRANGE");
  assert.equal(plans[1].amount, 3000);
  assert.equal(plans[1].due_date, D(7));
  assert.equal(plans[1].promise_id, null);
  assert.equal(plans[2].status, "TO_ARRANGE");
  assert.equal(plans[2].due_date, D(14));
  // The next instalment to arrange is row 2.
  const next = await db.nextInstalmentForInvoice(inv);
  assert.ok(next);
  assert.equal(next.plan_index, 2);
  assert.equal(next.amount, 3000);
});

test("plan rows are never locked promises", async () => {
  // Only one real promise exists for the invoice — the locked first
  // instalment. The TO_ARRANGE rows add nothing to the cap sum.
  const promises = (await db.listPromises(1)).filter((p) => p.invoice_id === inv);
  assert.equal(promises.length, 1);
  assert.equal(promises[0].status, "LOCKED");
  assert.equal(await db.lockedTotalForShop(shop, D(0)), 3000);
});

test("a plain full lock stores no plan", async () => {
  const lock = await db.lockPromiseAtomic(invPlain, 9000, D(0));
  assert.equal(lock.ok, true);
  const plans = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === invPlain);
  assert.equal(plans.length, 0);
});

test("closing the first instalment, then locking the second, links the row", async () => {
  const first = (await db.listPromises(1)).find((p) => p.invoice_id === inv && p.status === "LOCKED");
  assert.ok(first);
  await db.recordPayment(inv, 3000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  const closed = await db.closePromise(first.id, "KEPT");
  assert.equal(closed.ok, true);
  assert.ok(closed.receiptCode);
  let plans = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === inv);
  assert.equal(plans[0].status, "KEPT");
  assert.equal(plans[1].status, "TO_ARRANGE");
  // Lock the second instalment: same Lock check, row flips to LOCKED.
  const lock2 = await db.lockPromiseAtomic(inv, 3000, D(7));
  assert.equal(lock2.ok, true);
  plans = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === inv);
  assert.equal(plans[1].status, "LOCKED");
  assert.equal(plans[1].promise_id, lock2.ok ? lock2.promiseId : null);
  assert.equal(plans[2].status, "TO_ARRANGE");
  // The next instalment to arrange is now row 3.
  const next = await db.nextInstalmentForInvoice(inv);
  assert.ok(next);
  assert.equal(next.plan_index, 3);
});

test("a Lock refusal leaves the later row TO_ARRANGE", async () => {
  // Fresh plan on a fresh shop (the shared shop's other locked bills
  // would block cutting its cap below this week's commitments),
  // first instalment kept, then the shop's weekly cap is cut below
  // the second instalment: the lock is refused and the row stays
  // TO_ARRANGE.
  const capShop = await db.createShop("Cap Plan Shop", "01710000083", 50000);
  await db.setPermission(capShop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  const invCap = await db.createInvoice(capShop, "INV-P4", 9000, D(0));
  const lock1 = await db.lockPromiseAtomic(invCap, 3000, D(0));
  assert.equal(lock1.ok, true);
  const first = (await db.listPromises(1)).find((p) => p.invoice_id === invCap && p.status === "LOCKED");
  assert.ok(first);
  await db.recordPayment(invCap, 3000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  assert.equal((await db.closePromise(first.id, "KEPT")).ok, true);
  await db.setShopWeeklyCap(capShop,100);
  const lock2 = await db.lockPromiseAtomic(invCap, 3000, D(7));
  assert.equal(lock2.ok, false);
  const plans = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === invCap);
  assert.equal(plans[1].status, "TO_ARRANGE");
  assert.equal(plans[1].promise_id, null);
});

test("settling the invoice closes the plan", async () => {
  const lock = await db.lockPromiseAtomic(invSettle, 3000, D(0));
  assert.equal(lock.ok, true);
  await db.recordPayment(invSettle, 9000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.settleInvoice(invSettle);
  const plans = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === invSettle);
  assert.equal(plans.length, 3);
  // The locked first instalment was closed KEPT by the settle; the
  // rest close with the invoice.
  assert.equal(plans[0].status, "KEPT");
  assert.equal(plans[1].status, "CLOSED");
  assert.equal(plans[2].status, "CLOSED");
  assert.equal(await db.nextInstalmentForInvoice(invSettle), null);
});

test("plans are scoped to the distributor", async () => {
  const dist2 = Number(
    (await db.getPool().query("INSERT INTO distributors (name) VALUES ($1) RETURNING id", ["Second Distributor"])).rows[0].id
  );
  const shop2 = await db.createShop("Other Shop", "01710000082", 50000, dist2);
  const inv2 = await db.createInvoice(shop2, "INV-P5", 9000, D(0));
  const lock = await db.lockPromiseAtomic(inv2, 3000, D(0));
  assert.equal(lock.ok, true);
  const mine = (await db.listInstalmentPlans(1)).filter((p) => p.invoice_id === inv2);
  const theirs = (await db.listInstalmentPlans(dist2)).filter((p) => p.invoice_id === inv2);
  assert.equal(mine.length, 0);
  assert.equal(theirs.length, 3);
});
