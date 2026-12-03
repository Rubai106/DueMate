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

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-instalments-0140-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const { instalmentPlanDates } = await import("../lib/rules.ts");

after(() => {
  removeTestDir(dir, db);
});

// ৳9,000 invoice due 2026-12-20: the instalment option is
// [3000, 3000, 3000] (first = ceil(9000/3)), first date = due date.
const shop = db.createShop("Plan Shop", "01710000081", 50000);
const inv = db.createInvoice(shop, "INV-P1", 9000, "2026-12-20");
const invPlain = db.createInvoice(shop, "INV-P2", 9000, "2026-12-20");
const invSettle = db.createInvoice(shop, "INV-P3", 9000, "2026-12-20");
db.setPermission(shop, true);

test("instalmentPlanDates: first date, then weekly", () => {
  assert.deepEqual(instalmentPlanDates("2026-12-20", 3), [
    "2026-12-20",
    "2026-12-27",
    "2027-01-03",
  ]);
  assert.deepEqual(instalmentPlanDates("2026-12-20", 1), ["2026-12-20"]);
});

test("locking the instalment option stores the full plan", () => {
  const lock = db.lockPromiseAtomic(inv, 3000, "2026-12-20");
  assert.equal(lock.ok, true);
  const plans = db.listInstalmentPlans(1).filter((p) => p.invoice_id === inv);
  assert.equal(plans.length, 3);
  assert.equal(plans[0].status, "LOCKED");
  assert.equal(plans[0].promise_id, lock.ok ? lock.promiseId : null);
  assert.equal(plans[0].amount, 3000);
  assert.equal(plans[0].due_date, "2026-12-20");
  assert.equal(plans[1].status, "TO_ARRANGE");
  assert.equal(plans[1].amount, 3000);
  assert.equal(plans[1].due_date, "2026-12-27");
  assert.equal(plans[1].promise_id, null);
  assert.equal(plans[2].status, "TO_ARRANGE");
  assert.equal(plans[2].due_date, "2027-01-03");
  // The next instalment to arrange is row 2.
  const next = db.nextInstalmentForInvoice(inv);
  assert.ok(next);
  assert.equal(next.plan_index, 2);
  assert.equal(next.amount, 3000);
});

test("plan rows are never locked promises", () => {
  // Only one real promise exists for the invoice — the locked first
  // instalment. The TO_ARRANGE rows add nothing to the cap sum.
  const promises = db.listPromises(1).filter((p) => p.invoice_id === inv);
  assert.equal(promises.length, 1);
  assert.equal(promises[0].status, "LOCKED");
  assert.equal(db.lockedTotalForShop(shop, "2026-12-20"), 3000);
});

test("a plain full lock stores no plan", () => {
  const lock = db.lockPromiseAtomic(invPlain, 9000, "2026-12-20");
  assert.equal(lock.ok, true);
  const plans = db.listInstalmentPlans(1).filter((p) => p.invoice_id === invPlain);
  assert.equal(plans.length, 0);
});

test("closing the first instalment, then locking the second, links the row", () => {
  const first = db.listPromises(1).find((p) => p.invoice_id === inv && p.status === "LOCKED");
  assert.ok(first);
  const closed = db.closePromise(first.id, "KEPT");
  assert.equal(closed.ok, true);
  assert.ok(closed.receiptCode);
  let plans = db.listInstalmentPlans(1).filter((p) => p.invoice_id === inv);
  assert.equal(plans[0].status, "KEPT");
  assert.equal(plans[1].status, "TO_ARRANGE");
  // Lock the second instalment: same Lock check, row flips to LOCKED.
  const lock2 = db.lockPromiseAtomic(inv, 3000, "2026-12-27");
  assert.equal(lock2.ok, true);
  plans = db.listInstalmentPlans(1).filter((p) => p.invoice_id === inv);
  assert.equal(plans[1].status, "LOCKED");
  assert.equal(plans[1].promise_id, lock2.ok ? lock2.promiseId : null);
  assert.equal(plans[2].status, "TO_ARRANGE");
  // The next instalment to arrange is now row 3.
  const next = db.nextInstalmentForInvoice(inv);
  assert.ok(next);
  assert.equal(next.plan_index, 3);
});

test("a Lock refusal leaves the later row TO_ARRANGE", () => {
  // Fresh plan on a second invoice, first instalment kept, then the
  // shop's weekly cap is cut below the second instalment: the lock
  // is refused and the row stays TO_ARRANGE.
  const invCap = db.createInvoice(shop, "INV-P4", 9000, "2026-12-20");
  const lock1 = db.lockPromiseAtomic(invCap, 3000, "2026-12-20");
  assert.equal(lock1.ok, true);
  const first = db.listPromises(1).find((p) => p.invoice_id === invCap && p.status === "LOCKED");
  assert.ok(first);
  assert.equal(db.closePromise(first.id, "KEPT").ok, true);
  db.getDb().prepare("UPDATE shops SET weekly_cap = ? WHERE id = ?").run(100, shop);
  const lock2 = db.lockPromiseAtomic(invCap, 3000, "2026-12-27");
  assert.equal(lock2.ok, false);
  const plans = db.listInstalmentPlans(1).filter((p) => p.invoice_id === invCap);
  assert.equal(plans[1].status, "TO_ARRANGE");
  assert.equal(plans[1].promise_id, null);
  // Restore the cap for the remaining tests.
  db.getDb().prepare("UPDATE shops SET weekly_cap = ? WHERE id = ?").run(50000, shop);
});

test("settling the invoice closes the plan", () => {
  const lock = db.lockPromiseAtomic(invSettle, 3000, "2026-12-20");
  assert.equal(lock.ok, true);
  db.settleInvoice(invSettle);
  const plans = db.listInstalmentPlans(1).filter((p) => p.invoice_id === invSettle);
  assert.equal(plans.length, 3);
  // The locked first instalment was closed KEPT by the settle; the
  // rest close with the invoice.
  assert.equal(plans[0].status, "KEPT");
  assert.equal(plans[1].status, "CLOSED");
  assert.equal(plans[2].status, "CLOSED");
  assert.equal(db.nextInstalmentForInvoice(invSettle), null);
});

test("plans are scoped to the distributor", () => {
  const dist2 = Number(
    db.getDb().prepare("INSERT INTO distributors (name) VALUES (?)").run("Second Distributor")
      .lastInsertRowid
  );
  const shop2 = db.createShop("Other Shop", "01710000082", 50000, dist2);
  const inv2 = db.createInvoice(shop2, "INV-P5", 9000, "2026-12-20");
  const lock = db.lockPromiseAtomic(inv2, 3000, "2026-12-20");
  assert.equal(lock.ok, true);
  const mine = db.listInstalmentPlans(1).filter((p) => p.invoice_id === inv2);
  const theirs = db.listInstalmentPlans(dist2).filter((p) => p.invoice_id === inv2);
  assert.equal(mine.length, 0);
  assert.equal(theirs.length, 3);
});
