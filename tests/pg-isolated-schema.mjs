import pg from "pg";
import { randomUUID } from "node:crypto";
import { runMigrations } from "../scripts/migrate.mjs";

const owned = new Map();
export function testDatabaseUrl() {
  const value = process.env.DATABASE_URL;
  if (!value) throw Error("DATABASE_URL is not set — use a dedicated local duemate_test database");
  const target = new URL(value);
  if (target.pathname !== "/duemate_test" || !["localhost", "127.0.0.1", "[::1]", "postgres"].includes(target.hostname))
    throw Error("Tests require the dedicated local duemate_test database");
  return value;
}
export async function createTestSchema(slug, count) {
  const db = testDatabaseUrl();
  const label = String(slug).replace(/[^a-z0-9_]/gi, "_").toLowerCase().slice(0, 27);
  const schema = "test_" + label + "_" + randomUUID().replaceAll("-", "").slice(0, 24);
  const client = new pg.Client({ connectionString: db });
  await client.connect();
  try {
    await client.query("BEGIN");
    if ((await client.query("SELECT current_database() AS db")).rows[0].db !== "duemate_test") throw Error("Unexpected database");
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`COMMENT ON SCHEMA "${schema}" IS 'duemate-test-run'`);
    await client.query("COMMIT");
    owned.set(schema, db);
  } finally { await client.end(); }
  try { await runMigrations({ databaseUrl: db, schema, count }); }
  catch (error) { await dropTestSchema(schema); throw error; }
  return schema;
}
export async function dropTestSchema(schema) {
  if (!/^test_[a-z0-9_]{1,27}_[a-f0-9]{24}$/.test(schema) || owned.get(schema) !== testDatabaseUrl()) {
    throw Error("Refusing cleanup of a schema outside this test run");
  }
  const client = new pg.Client({ connectionString: owned.get(schema) });
  await client.connect();
  try {
    const ok = await client.query(`SELECT 1 FROM pg_namespace WHERE nspname=$1 AND current_database()='duemate_test'
      AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='duemate-test-run'`,[schema]);
    if (ok.rowCount !== 1) throw Error("Schema ownership check failed");
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    owned.delete(schema);
  } finally { await client.end(); }
}
export async function makeIsolatedSchema(slug) {
  const schema = await createTestSchema(slug);
  const pool = new pg.Pool({connectionString:testDatabaseUrl(),max:3,options:`-c search_path=${schema}`});
  return {schema,pool};
}
export async function dropIsolatedSchema(schema,pool) {
  await pool.end();
  await dropTestSchema(schema);
}
