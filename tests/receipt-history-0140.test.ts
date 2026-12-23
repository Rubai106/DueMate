// Receipt history (audit J-P1-09, Batch 3 item 3).
//
// The Promises page rendered receipts[0] only. A distributor with
// two kept promises could prove only the latest. The page now lists
// ALL receipts for the distributor (code, shop, invoice, amount,
// date, verify link) with the latest as the featured card.
// listReceipts(distributorId) already returned the full list — this
// pins the data the page renders and the page's render loop.
import { test, after } from "node:test";
import {mock} from "node:test";
// The transcript fixtures refer to Friday, 11 December. Keep their business clock reproducible.
mock.timers.enable({apis:["Date"],now:new Date("2026-12-11T12:00:00+06:00").getTime()});
after(()=>mock.timers.reset());

import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("receipt_history_0140");



after(async () => {
  await teardownTestSchema(schema, db);
});

test("listReceipts returns every receipt for the distributor, latest first", async () => {
  const shop = await db.createShop("Receipt Shop", "01710000086", 50000);
  const inv1 = await db.createInvoice(shop, "INV-R1", 10000, "2026-12-20");
  const inv2 = await db.createInvoice(shop, "INV-R2", 8000, "2026-12-20");
  await db.setPermission(shop, true);
  const lock1 = await db.lockPromiseAtomic(inv1, 5000, "2026-12-11");
  assert.equal(lock1.ok, true);
  await db.recordPayment(inv1, 5000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  const close1 = await db.closePromise(lock1.ok ? lock1.promiseId : 0, "KEPT");
  assert.equal(close1.ok, true);
  assert.ok(close1.receiptCode);
  const lock2 = await db.lockPromiseAtomic(inv2, 4000, "2026-12-12");
  assert.equal(lock2.ok, true);
  await db.recordPayment(inv2, 4000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  const close2 = await db.closePromise(lock2.ok ? lock2.promiseId : 0, "KEPT");
  assert.equal(close2.ok, true);
  assert.ok(close2.receiptCode);

  const receipts = await db.listReceipts(1);
  assert.equal(receipts.length, 2);
  // Latest first: the second receipt heads the list (and the
  // featured card); the first is still there, verifiable.
  assert.equal(receipts[0].code, close2.receiptCode);
  assert.equal(receipts[1].code, close1.receiptCode);
  for (const r of receipts) {
    assert.ok(r.code);
    assert.equal(r.shop_name, "Receipt Shop");
    assert.ok(r.invoice_number.startsWith("INV-R"));
    assert.ok(r.amount > 0);
    assert.ok(r.promised_date);
  }
  assert.equal(receipts[0].invoice_number, "INV-R2");
  assert.equal(receipts[0].amount, 4000);
  assert.equal(receipts[1].invoice_number, "INV-R1");
  assert.equal(receipts[1].amount, 5000);
  // Each receipt verifies.
  for (const r of receipts) {
    const v = await db.verifyReceipt(r.code);
    assert.ok(v?.valid, `${r.code} must verify`);
  }
});

test("the Promises page renders the full receipt list, not just the latest", () => {
  const src = readFileSync(
    new URL("../app/dashboard/promises/page.tsx", import.meta.url),
    "utf8"
  );
  assert.match(src, /title="Kept promises"/, "the history section exists");
  assert.match(src, /receipts\.map\(/, "the page maps over all receipts, not receipts[0] alone");
  assert.match(src, /receipts\/verify\?code=/, "each row links to the public verifier");
});
