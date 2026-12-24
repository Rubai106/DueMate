// The Find box (lib/find.ts): one workspace only, and typed letters are text, never a pattern.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("find_box");
const pool = db.getPool();
const { findRecords } = await import("../lib/find.ts");
after(() => teardownTestSchema(schema, db));

const workspace = async (name: string) => Number((await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [name])).rows[0].id);
const ours = await workspace("Find ours"), theirs = await workspace("Find theirs");
const rahim = await db.createShop("Rahim Store", "01711000001", 100000, ours);
const bangla = await db.createShop("করিম স্টোর", "01711000002", 100000, ours);
const other = await db.createShop("Rahim Store", "01711000003", 100000, theirs);
await db.createInvoice(rahim, "FND-1", 5000, "2026-12-01");
await db.createInvoice(other, "FND-2", 7000, "2026-12-01");

test("finds a shop by name, by phone and in Bangla, and a bill by its number", async () => {
  assert.deepEqual((await findRecords(ours, "rahim")).shops.map((s) => s.id), [rahim]);
  assert.deepEqual((await findRecords(ours, "1711-000001")).shops.map((s) => s.id), [rahim]);
  assert.deepEqual((await findRecords(ours, "করিম")).shops.map((s) => s.id), [bangla]);
  assert.deepEqual((await findRecords(ours, "fnd-1")).bills.map((b) => b.number), ["FND-1"]);
});

test("another workspace's shops and bills never appear", async () => {
  assert.deepEqual(await findRecords(ours, "FND-2"), { shops: [], bills: [] });
  assert.deepEqual((await findRecords(theirs, "rahim")).shops.map((s) => s.id), [other]);
  assert.deepEqual((await findRecords(ours, "01711000003")).shops, []);
});

test("%, _ and nothing typed do not list everything", async () => {
  for (const typed of ["%", "_", "", "   ", "\\"]) assert.deepEqual(await findRecords(ours, typed), { shops: [], bills: [] }, JSON.stringify(typed));
});
