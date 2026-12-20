import { after as releaseSchema } from "node:test";
import {grantSharedCapacity} from "./test-helpers.ts";
// Cross-distributor Promise Lock (v0.10.0): one retailer, one weekly cap,
// shared across distributors. Retailer identity across distributors is
// the shop phone number — same phone = same retailer.
// Uses a throwaway SQLite file so the real data/duemate.db is untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Fixture dates are relative to the upcoming Saturday (Dhaka), not
// hardcoded: these tests were written against Sat 2026-12-12 and the
// promise fixtures expired the next day. Offsets preserve the exact
// weekday/week relationships (D(0)=Saturday, D(2)=next Monday).
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const _today = dhakaTodayISO();
const BASE = addDaysISO(_today, (6 - new Date(_today + "T00:00:00Z").getUTCDay() + 7) % 7);
const D = (offset: number) => addDaysISO(BASE, offset);
const { schema, db } = await setupTestSchema("distributors");


const { checkPromiseLock, promiseOptions } = await import("../lib/rules.ts");

// Two distributors, one retailer (same phone 01710000002), cap ৳50,000.
// v0.11.0, Phase 3 item 3e: getDb() already ensures distributors 1
// and 2 exist (same ids and names), so these inserts tolerate them.
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["DueMate sample distributor"]);
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT DO NOTHING", ["Sample Distributor 2"]);
const shopA = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders", "01710000002", 50000, 1])).rows[0].id
);
const shopB = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders (Distributor 2)", "01710000002", 50000, 2])).rows[0].id
);
await grantSharedCapacity(shopA,shopB);
const invA = Number(
  (await db.getPool().query("INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES ($1, $2, $3, $4, $5) RETURNING id", [shopA, "INV-221", 30000, D(0), "OPEN"])).rows[0].id
);
const invB = Number(
  (await db.getPool().query("INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES ($1, $2, $3, $4, $5) RETURNING id", [shopB, "INV-225", 20000, D(2), "OPEN"])).rows[0].id
);
// Distributor 1 locks ৳30,000. That alone fits the ৳50,000 cap.
await db.createPromise(invA, 30000, D(0));

test("lockedTotalForShop sums LOCKED promises across distributors sharing a phone", async () => {
  assert.equal(await db.lockedTotalForShop(shopA, D(0)), 30000);
  assert.equal(await db.lockedTotalForShop(shopB, D(0)), 30000, "distributor 2 sees distributor 1's lock");
});

test("a lock that fits one distributor exceeds the shared cap once the other is counted", async () => {
  const shared = await db.lockedTotalForShop(shopB, D(0));
  // ৳25,000 more would fit distributor 2 alone (cap 50000, nothing locked
  // there) but exceeds the shared cap once distributor 1's ৳30,000 counts.
  assert.equal(checkPromiseLock(50000, 0, 25000).allowed, true, "fits distributor 2 alone");
  const r = checkPromiseLock(50000, shared, 25000);
  assert.equal(r.allowed, false, "blocked once the shared total counts");
  assert.equal(r.reason, "Exceeds the retailer's weekly cap");
});

test("promise options for the second distributor are reduced by the first's lock", async () => {
  const shared = await db.lockedTotalForShop(shopB, D(0));
  const { options, suggestedAmount } = promiseOptions(
    { amount: 20000, dueDateISO: D(2) },
    { weeklyCap: 50000, distributorName: "Sample Distributor 2" },
    shared,
    D(-11)
  );
  // Room is 50000 - 30000 = 20000, so the full ৳20,000 invoice just fits.
  assert.equal(suggestedAmount, 20000);
  const full = options.find((o) => o.amount === 20000 && !o.installments);
  assert.ok(full, "full option offered at exactly the shared room");
  assert.match(full.label, /\(Sample Distributor 2\)$/);
});

test("options shrink when the other distributor locks more", async () => {
  await db.createPromise(invA, 15000, D(0)); // shared locked now 45000
  const shared = await db.lockedTotalForShop(shopB, D(0));
  assert.equal(shared, 45000);
  const { options, suggestedAmount } = promiseOptions(
    { amount: 20000, dueDateISO: D(2) },
    { weeklyCap: 50000, distributorName: "Sample Distributor 2" },
    shared,
    D(-11)
  );
  assert.equal(suggestedAmount, 5000);
  assert.ok(!options.some((o) => o.amount === 20000 && !o.installments), "no full option");
  const partial = options.find((o) => !o.installments);
  assert.ok(partial, "partial option offered");
  assert.equal(partial.needsAmount, true, "partial option asks for a typed amount");
  assert.equal("amount" in partial, false, "partial option carries no amount field");
  assert.ok(!options.some((o) => o.amount === 5000), "no option amount equals the room");
  assert.match(partial.label, /\(Sample Distributor 2\)$/);
});

test("distributor names resolve from the shops table", async () => {
  assert.equal(await db.getDistributorNameForShop(shopA), "DueMate sample distributor");
  assert.equal(await db.getDistributorNameForShop(shopB), "Sample Distributor 2");
  assert.deepEqual(
    (await db.listDistributors()).map((d) => d.name),
    ["DueMate sample distributor", "Sample Distributor 2"]
  );
});

test("cross-distributor option labels never leak cap numbers", () => {
  const { options } = promiseOptions(
    { amount: 20000, dueDateISO: D(2) },
    { weeklyCap: 50000, distributorName: "Sample Distributor 2" },
    45000,
    D(-11)
  );
  const blob = JSON.stringify(options);
  assert.doesNotMatch(blob, /50000/, "cap must not appear");
  assert.doesNotMatch(blob, /45000/, "locked total must not appear");
  for (const o of options) {
    assert.doesNotMatch(o.label, /cap|room/i);
  }
});

releaseSchema(() => teardownTestSchema(schema, db));
