// Postgres test harness (v0.18.0).
//
// Every test file gets its OWN schema on the shared Postgres database
// (Neon in CI/sandbox, the docker-compose database locally), so test
// files can run in parallel without seeing each other's rows and no
// file ever touches the public schema:
//
//   const { schema, db } = await setupTestSchema("auto-call");
//   // ... import app modules (they read DUEMATE_TEST_SCHEMA when the
//   // pool is first created, so this MUST run before any of them is
//   // imported — see the note in each test file)
//   after(() => teardownTestSchema(schema, db));
//
// What setup does, in order:
//   1. Fail loudly when DATABASE_URL is unset — tests never fall back
//      to SQLite, and never silently run against nothing.
//   2. DROP the schema if a crashed run left it behind, then CREATE
//      it fresh and run the migrations into it (node-pg-migrate).
//   3. Set DUEMATE_TEST_SCHEMA so lib/db.ts points its pool's
//      search_path at this schema.
//   4. Run the startup maintenance the real server runs on boot
//      (stale demo accounts off, per-distributor auto-call settings
//      present), so tests see the same starting state as production.
//
// The schema name is derived from the file slug the caller passes —
// letters, digits and underscores only, capped at 50 chars, prefixed
// `test_` — and is validated before it is ever interpolated into SQL.
import pg from "pg";
import { runMigrations } from "../scripts/migrate.mjs";

function schemaNameFor(slug) {
  const clean = String(slug).replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase().slice(0, 50);
  if (!clean) throw new Error("setupTestSchema needs a non-empty file slug");
  return `test_${clean}`;
}

function requireDatabaseUrl() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set — tests need the Postgres connection string (see .env.example). " +
        "This app no longer falls back to SQLite."
    );
  }
  return url;
}

function isTransientConnectionError(e) {
  // Neon drops a connection now and then under a full parallel suite
  // run ("Connection terminated unexpectedly" mid-maintenance) — a
  // setup that fails this way is worth one retry, never a silent pass:
  // only these connection errors retry; anything else throws at once.
  return /Connection terminated unexpectedly|Connection closed|ECONNRESET|ETIMEDOUT|timeout expired|remaining connection slots|too many clients/i.test(
    String(e?.message ?? "")
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setupOnce(databaseUrl, schema) {
  // A crashed run may have left the schema behind — drop it first so
  // the file always starts from an empty, migrated database.
  const admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  try {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await admin.end();
  }
  await runMigrations({ databaseUrl, schema });
  process.env.DUEMATE_TEST_SCHEMA = schema;
  const db = await import("../lib/db.ts");
  await db.runStartupMaintenance();
  return { schema, db };
}

/** Create a fresh per-file schema, migrate it, and point lib/db.ts at it. */
export async function setupTestSchema(slug) {
  const databaseUrl = requireDatabaseUrl();
  const schema = schemaNameFor(slug);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await setupOnce(databaseUrl, schema);
    } catch (e) {
      lastError = e;
      if (!isTransientConnectionError(e) || attempt === 1) throw e;
      console.log(
        `[setup] transient connection error in setupTestSchema(${schema}), retrying once: ${e.message}`
      );
      // Best effort: close a half-open pool so the retry gets fresh
      // connections instead of reusing the dropped one.
      try {
        const db = await import("../lib/db.ts");
        await db.closeDb();
      } catch {
        // The pool may never have been created; the retry proceeds anyway.
      }
      await sleep(500);
    }
  }
  throw lastError;
}

/** Drop the per-file schema and close the pool. Safe to call twice. */
export async function teardownTestSchema(schema, dbModule) {
  if (dbModule?.closeDb) await dbModule.closeDb();
  const databaseUrl = process.env.DATABASE_URL ?? "";
  if (!databaseUrl) return;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await client.end();
  }
  if (process.env.DUEMATE_TEST_SCHEMA === schema) delete process.env.DUEMATE_TEST_SCHEMA;
}
