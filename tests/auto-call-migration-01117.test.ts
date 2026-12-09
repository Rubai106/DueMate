// Auto-call settings migration (v0.11.17, rewritten v0.18.0 for Postgres).
//
// The old PRAGMA table-rebuild mechanism this file used to test no longer
// exists: the schema lives in migrations/ (node-pg-migrate), and the
// per-distributor auto_call_settings rows are created by migration 0002
// (distributor 1) + startup maintenance (every other distributor, copying
// distributor 1's values). What this file now asserts is the migrated
// schema itself: one row per distributor, distributor 2 starting from
// distributor 1's values, a missing row re-created on demand, and
// per-distributor saves staying scoped.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("auto-call-migration-01117");

after(() => teardownTestSchema(schema, db));

test("Migrated schema: auto_call_settings has one row per distributor", async () => {
  // setupTestSchema runs startup maintenance, so both rows already exist.
  const rows = (
    await db.getPool().query("SELECT distributor_id FROM auto_call_settings ORDER BY distributor_id")
  ).rows as { distributor_id: number }[];
  assert.deepEqual(
    rows.map((r) => r.distributor_id),
    [1, 2]
  );
  // Distributor 2 starts from distributor 1's values.
  assert.deepEqual(await db.getAutoCallSettings(2), await db.getAutoCallSettings(1));
  // Saving one distributor leaves the other alone.
  const before2 = await db.getAutoCallSettings(2);
  await db.saveAutoCallSettings({ windowStart: "10:00" }, 1);
  assert.equal((await db.getAutoCallSettings(1)).windowStart, "10:00");
  assert.equal((await db.getAutoCallSettings(2)).windowStart, before2.windowStart);
});

test("ensurePerDistributorAutoCallSettings creates a missing distributor-2 row", async () => {
  await db.getPool().query("DELETE FROM auto_call_settings WHERE distributor_id = 2");
  const gone = (await db.getPool().query("SELECT COUNT(*) AS n FROM auto_call_settings WHERE distributor_id = 2"))
    .rows[0] as { n: number };
  assert.equal(gone.n, 0, "the distributor-2 row is gone before the repair");
  await db.ensurePerDistributorAutoCallSettings();
  const rows = (
    await db.getPool().query("SELECT distributor_id FROM auto_call_settings ORDER BY distributor_id")
  ).rows as { distributor_id: number }[];
  assert.deepEqual(
    rows.map((r) => r.distributor_id),
    [1, 2]
  );
});
