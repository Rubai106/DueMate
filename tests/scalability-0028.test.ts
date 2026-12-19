// Scalability follow-up: hot-path indexes, scoped permissions,
// auth existence check without loading all users.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("scalability_0028");
after(() => teardownTestSchema(schema, db));
const src=(p:string)=>readFileSync(new URL(`../${p}`,import.meta.url),"utf8");
test("0028 indexes exist", async () => {
  const rows = await db.getPool().query("SELECT indexname FROM pg_indexes WHERE schemaname=$1",[schema]);
  const names = new Set(rows.rows.map((r:any)=>r.indexname));
  for (const n of ["sessions_token_hash_idx","calls_invoice_id_idx","promises_invoice_id_idx","payments_shop_id_idx","escalations_invoice_status_idx","users_distributor_idx"])
    assert.ok(names.has(n), n);
});
test("anyUsersExist + scoped getPermissions", async () => {
  assert.equal(typeof (await db.anyUsersExist()), "boolean");
  const m = await db.getPermissions(1);
  assert.ok(m instanceof Map);
  assert.match(src("app/dashboard/queue/page.tsx"), /getPermissionRecords\(distributorId\)/, "the queue reads only this workspace's permission records");
  assert.match(src("app/dashboard/disputes/page.tsx"), /getPermissions\(distributorId\)/);
  assert.doesNotMatch(src("lib/auth.ts"), /listUsers\(\)/);
});
