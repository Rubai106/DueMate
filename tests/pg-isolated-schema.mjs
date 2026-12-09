// Isolated-schema helper for tests that need a second, throwaway
// database (v0.18.0): the admin-bootstrap / seed cases, which used to
// build an in-memory SQLite DB or run prisma/seed.mjs against a
// throwaway file. The seed script has no schema switch — it seeds the
// public schema — so it is never run from a test; instead a test
// creates its own schema here, migrates it, and talks to it through a
// dedicated pg Pool whose search_path points at that schema only.
// The file's main schema (setupTestSchema) is untouched.
import pg from "pg";
import { runMigrations } from "../scripts/migrate.mjs";

export async function makeIsolatedSchema(slug) {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  if (!databaseUrl) throw new Error("DATABASE_URL is not set — isolated test schema needs it");
  const schema = `test_${slug}`;
  const admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  try {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await admin.end();
  }
  await runMigrations({ databaseUrl, schema });
  const pool = new pg.Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` });
  return { schema, pool };
}

export async function dropIsolatedSchema(schema, pool) {
  await pool.end();
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL ?? "" });
  await admin.connect();
  try {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await admin.end();
  }
}
