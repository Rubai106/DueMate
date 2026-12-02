// Cross-distributor Promise Lock (v0.10.0): one retailer, one weekly cap,
// shared across distributors. Retailer identity across distributors is
// the shop phone number — same phone = same retailer.
// Uses a throwaway SQLite file so the real data/duemate.db is untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "duemate-dist-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const { checkPromiseLock, promiseOptions } = await import("../lib/rules.ts");

// Two distributors, one retailer (same phone 01710000002), cap ৳50,000.
const conn = db.getDb();
// v0.11.0, Phase 3 item 3e: getDb() already ensures distributors 1
// and 2 exist (same ids and names), so these inserts tolerate them.
conn.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (1, ?)").run("DueMate demo distributor");
conn.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (2, ?)").run("Demo Distributor 2");
const shopA = Number(
  conn.prepare("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)").run("Karim Traders", "01710000002", 50000, 1).lastInsertRowid
);
const shopB = Number(
  conn.prepare("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)").run("Karim Traders (Distributor 2)", "01710000002", 50000, 2).lastInsertRowid
);
const invA = Number(
  conn.prepare("INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES (?, ?, ?, ?, ?)").run(shopA, "INV-221", 30000, "2026-12-12", "OPEN").lastInsertRowid
);
const invB = Number(
  conn.prepare("INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES (?, ?, ?, ?, ?)").run(shopB, "INV-225", 20000, "2026-12-14", "OPEN").lastInsertRowid
);
// Distributor 1 locks ৳30,000. That alone fits the ৳50,000 cap.
db.createPromise(invA, 30000, "2026-12-12");

test("lockedTotalForShop sums LOCKED promises across distributors sharing a phone", () => {
  assert.equal(db.lockedTotalForShop(shopA, "2026-12-12"), 30000);
  assert.equal(db.lockedTotalForShop(shopB, "2026-12-12"), 30000, "distributor 2 sees distributor 1's lock");
});

test("a lock that fits one distributor exceeds the shared cap once the other is counted", () => {
  const shared = db.lockedTotalForShop(shopB, "2026-12-12");
  // ৳25,000 more would fit distributor 2 alone (cap 50000, nothing locked
  // there) but exceeds the shared cap once distributor 1's ৳30,000 counts.
  assert.equal(checkPromiseLock(50000, 0, 25000).allowed, true, "fits distributor 2 alone");
  const r = checkPromiseLock(50000, shared, 25000);
  assert.equal(r.allowed, false, "blocked once the shared total counts");
  assert.equal(r.reason, "Exceeds the retailer's weekly cap");
});

test("promise options for the second distributor are reduced by the first's lock", () => {
  const shared = db.lockedTotalForShop(shopB, "2026-12-12");
  const { options, suggestedAmount } = promiseOptions(
    { amount: 20000, dueDateISO: "2026-12-14" },
    { weeklyCap: 50000, distributorName: "Demo Distributor 2" },
    shared,
    "2026-12-01"
  );
  // Room is 50000 - 30000 = 20000, so the full ৳20,000 invoice just fits.
  assert.equal(suggestedAmount, 20000);
  const full = options.find((o) => o.amount === 20000 && !o.installments);
  assert.ok(full, "full option offered at exactly the shared room");
  assert.match(full.label, /\(Demo Distributor 2\)$/);
});

test("options shrink when the other distributor locks more", () => {
  db.createPromise(invA, 15000, "2026-12-12"); // shared locked now 45000
  const shared = db.lockedTotalForShop(shopB, "2026-12-12");
  assert.equal(shared, 45000);
  const { options, suggestedAmount } = promiseOptions(
    { amount: 20000, dueDateISO: "2026-12-14" },
    { weeklyCap: 50000, distributorName: "Demo Distributor 2" },
    shared,
    "2026-12-01"
  );
  assert.equal(suggestedAmount, 5000);
  assert.ok(!options.some((o) => o.amount === 20000 && !o.installments), "no full option");
  const partial = options.find((o) => !o.installments);
  assert.ok(partial, "partial option offered");
  assert.equal(partial.needsAmount, true, "partial option asks for a typed amount");
  assert.equal("amount" in partial, false, "partial option carries no amount field");
  assert.ok(!options.some((o) => o.amount === 5000), "no option amount equals the room");
  assert.match(partial.label, /\(Demo Distributor 2\)$/);
});

test("distributor names resolve from the shops table", () => {
  assert.equal(db.getDistributorNameForShop(shopA), "DueMate demo distributor");
  assert.equal(db.getDistributorNameForShop(shopB), "Demo Distributor 2");
  assert.deepEqual(
    db.listDistributors().map((d) => d.name),
    ["DueMate demo distributor", "Demo Distributor 2"]
  );
});

test("cross-distributor option labels never leak cap numbers", () => {
  const { options } = promiseOptions(
    { amount: 20000, dueDateISO: "2026-12-14" },
    { weeklyCap: 50000, distributorName: "Demo Distributor 2" },
    45000,
    "2026-12-01"
  );
  const blob = JSON.stringify(options);
  assert.doesNotMatch(blob, /50000/, "cap must not appear");
  assert.doesNotMatch(blob, /45000/, "locked total must not appear");
  for (const o of options) {
    assert.doesNotMatch(o.label, /cap|room/i);
  }
});
