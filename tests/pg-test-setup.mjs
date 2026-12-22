// v0.28.0 (T1): first, so no provider key of this machine is ever visible.
import "./no-provider-env.mjs";
import { createTestSchema, dropTestSchema } from "./pg-isolated-schema.mjs";

export async function setupTestSchema(slug, { disposable = false } = {}) {
  const schema = await createTestSchema(slug);
  process.env.DUEMATE_TEST_SCHEMA = schema;
  process.env.DUEMATE_PG_POOL_MAX ??= "3";
  const db = await import("../lib/db.ts");
  try {
    if (disposable) {
      await db.getPool().query("UPDATE dataset_settings SET disposable=true");
      process.env.DUEMATE_DEMO_DATASET="true";
    }
    await db.runStartupMaintenance();
  }
  catch (error) { await teardownTestSchema(schema, db); throw error; }
  return { schema, db };
}
export async function teardownTestSchema(schema, db) {
  await db.closeDb();
  await dropTestSchema(schema);
  if (process.env.DUEMATE_TEST_SCHEMA === schema) delete process.env.DUEMATE_TEST_SCHEMA;
}
