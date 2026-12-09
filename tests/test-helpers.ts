// Shared test teardown helpers (v0.11.9, rewritten v0.18.0 for Postgres).
//
// v0.11.9 (SQLite): Windows cannot delete a directory while a file
// inside it is still open (Linux happily unlinks open files). Every
// test file that opened a throwaway SQLite DB therefore had to close
// it before removing its temp dir — and retry briefly, because
// antivirus / file indexing can hold the handle for a moment even
// after close.
//
// v0.18.0 (Postgres): there is no throwaway file any more — each test
// file gets its own schema on the shared Postgres database (see
// tests/pg-test-setup.mjs). Teardown drops that schema and closes the
// pool. The temp-dir helper below stays for files that still use a
// temp dir for other things (evidence photos, uploads): it still
// closes the DB first (closeDb is async now) and retries the delete.

import { rmSync } from "node:fs";

/** Close the lib/db.ts pool if it was opened. Safe to call twice. */
export async function closeTestDb(dbModule: { closeDb?: () => Promise<void> | void }): Promise<void> {
  await dbModule.closeDb?.();
}

/**
 * Remove a test temp dir: close the DB first, then delete with a bounded
 * retry (10 attempts, 50 ms apart — 500 ms max) so a briefly-held Windows
 * handle does not fail the whole file. Throws the last error if every
 * attempt fails, so a real problem still fails loudly instead of being
 * swallowed.
 */
export async function removeTestDir(dir: string, dbModule?: { closeDb?: () => Promise<void> | void }): Promise<void> {
  if (dbModule) await closeTestDb(dbModule);
  let lastError: unknown;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      lastError = err;
      await sleep(50);
    }
  }
  throw lastError;
}

/**
 * Drop a test file's Postgres schema and close the pool (v0.18.0).
 * Prefer this in `after()` hooks: `after(() => removeTestSchema(schema, db))`.
 * Delegates to tests/pg-test-setup.mjs so there is one teardown path.
 */
export async function removeTestSchema(
  schema: string,
  dbModule?: { closeDb?: () => Promise<void> | void }
): Promise<void> {
  const { teardownTestSchema } = await import("./pg-test-setup.mjs");
  await teardownTestSchema(schema, dbModule);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
