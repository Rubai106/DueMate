// Run pending Postgres migrations (node-pg-migrate) against DATABASE_URL.
// Used by: `npm run migrate`, prisma/seed.mjs (before seeding), and
// instrumentation.ts at server start (never during a build).
// Idempotent: already-applied migrations are skipped, so running it
// twice (or from two entry points) is safe.
//
// Usage:
//   DATABASE_URL=postgres://... node scripts/migrate.mjs [--schema name]
//   --schema runs the migrations into a named schema instead of public
//   (used by the test harness: one schema per test file).
import { runner } from "node-pg-migrate";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function runMigrations(opts = {}) {
  const databaseUrl = opts.databaseUrl ?? process.env.DATABASE_URL ?? "";
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set — the Postgres database URL is required (see .env.example). " +
        "This app no longer falls back to SQLite."
    );
  }
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  if (opts.schema) {
    // node-pg-migrate does not create the target schema itself; the
    // migrations table lives inside it, so create it first. The name
    // comes from our own code (a test file slug), never from user
    // input — validate it to a plain identifier before interpolating.
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(opts.schema)) {
      throw new Error(`invalid schema name: ${opts.schema}`);
    }
    const { Client } = await import("pg");
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA IF NOT EXISTS "${opts.schema}"`);
    } finally {
      await client.end();
    }
  }
  // v0.18.0: node-pg-migrate takes ONE advisory lock per database, so
  // when `node --test` runs test files in parallel their migrations
  // collide and all but one fail at once with "Another migration is
  // already running". The lock is held only for the few seconds a
  // migration run takes, so retry with backoff instead of failing:
  // the files serialise through the lock and all finish. Only the
  // lock-contention error retries; anything else still throws at once.
  // Bounded (40 attempts, ~5 min worst case) so a genuinely stuck lock
  // still fails loudly instead of hanging the suite forever.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let lastLockError;
  // v0.28.0: on a rolling deploy the old version is still serving. A request
  // can deadlock with a migration (40P01) or outlast its lock_timeout
  // (55P03). Each migration is one transaction and has rolled back, so
  // running again is safe; a failed boot would be worse.
  let busy = 0;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const result = await runner({
        databaseUrl,
        dir,
        direction: "up",
        ...(opts.schema && opts.count ? {count:opts.count} : {}),
        migrationsTable: "pgmigrations",
        ...(opts.schema ? { schema: opts.schema, noLock: /^test_[a-z0-9_]+_[a-f0-9]{24}$/.test(opts.schema) && new URL(databaseUrl).pathname === "/duemate_test" } : {}),
        logger: {
          info: (msg) => console.log(`[migrate] ${msg}`),
          warn: (msg) => console.warn(`[migrate] ${msg}`),
          error: (msg) => console.error(`[migrate] ${msg}`),
        },
      });
      return result;
    } catch (e) {
      const traffic = e?.code === "40P01" || e?.code === "55P03" || /deadlock detected|lock timeout/i.test(String(e?.message ?? ""));
      if (traffic && ++busy <= 10) {
        const wait = 500 * busy + Math.floor(Math.random() * 500);
        console.log(`[migrate] a table was in use, retrying in ${wait} ms (attempt ${busy}/10)`);
        await sleep(wait);
        continue;
      }
      if (!String(e?.message ?? "").includes("Another migration is already running")) throw e;
      lastLockError = e;
      const delay = Math.min(8000, 400 * 2 ** attempt) + Math.floor(Math.random() * 300);
      console.log(`[migrate] migration lock held, retrying in ${delay} ms (attempt ${attempt + 1}/40)`);
      await sleep(delay);
    }
  }
  throw lastLockError;
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const schemaIdx = process.argv.indexOf("--schema");
  const schema = schemaIdx >= 0 ? process.argv[schemaIdx + 1] : undefined;
  runMigrations({ schema }).then(
    (applied) => {
      console.log(`[migrate] done — ${applied.length} migration(s) applied`);
      process.exit(0);
    },
    (err) => {
      console.error("[migrate] failed:", err instanceof Error ? err.message : err);
      process.exit(1);
    }
  );
}
