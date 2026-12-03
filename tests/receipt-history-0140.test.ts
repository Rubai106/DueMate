// Receipt history (audit J-P1-09, Batch 3 item 3).
//
// The Promises page rendered receipts[0] only. A distributor with
// two kept promises could prove only the latest. The page now lists
// ALL receipts for the distributor (code, shop, invoice, amount,
// date, verify link) with the latest as the featured card.
// listReceipts(distributorId) already returned the full list — this
// pins the data the page renders and the page's render loop.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-receipts-0140-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");

after(() => {
  removeTestDir(dir, db);
});

test("listReceipts returns every receipt for the distributor, latest first", () => {
  const shop = db.createShop("Receipt Shop", "01710000086", 50000);
  const inv1 = db.createInvoice(shop, "INV-R1", 10000, "2026-12-20");
  const inv2 = db.createInvoice(shop, "INV-R2", 8000, "2026-12-20");
  db.setPermission(shop, true);
  const lock1 = db.lockPromiseAtomic(inv1, 5000, "2026-12-11");
  assert.equal(lock1.ok, true);
  const close1 = db.closePromise(lock1.ok ? lock1.promiseId : 0, "KEPT");
  assert.equal(close1.ok, true);
  assert.ok(close1.receiptCode);
  const lock2 = db.lockPromiseAtomic(inv2, 4000, "2026-12-12");
  assert.equal(lock2.ok, true);
  const close2 = db.closePromise(lock2.ok ? lock2.promiseId : 0, "KEPT");
  assert.equal(close2.ok, true);
  assert.ok(close2.receiptCode);

  const receipts = db.listReceipts(1);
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
    const v = db.verifyReceipt(r.code);
    assert.ok(v?.valid, `${r.code} must verify`);
  }
});

test("the Promises page renders the full receipt list, not just the latest", () => {
  const src = readFileSync(
    new URL("../app/dashboard/promises/page.tsx", import.meta.url),
    "utf8"
  );
  assert.match(src, /Receipt history/, "the history section exists");
  assert.match(src, /receipts\.map\(/, "the page maps over all receipts, not receipts[0] alone");
  assert.match(src, /receipts\/verify\?code=/, "each row links to the public verifier");
});
