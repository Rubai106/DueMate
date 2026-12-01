// Shared test teardown helpers (v0.11.9).
//
// Windows cannot delete a directory while a file inside it is still open
// (Linux happily unlinks open files). Every test file that opens a
// throwaway SQLite DB must therefore close it before removing its temp
// dir — and retry briefly, because antivirus / file indexing can hold
// the handle for a moment even after close. The `after` hooks in the
// test files call removeTestDir instead of rmSync directly.

import { rmSync } from "node:fs";

/** Close the lib/db.ts singleton if it was opened. Safe to call twice. */
export function closeTestDb(dbModule: { closeDb?: () => void }): void {
  dbModule.closeDb?.();
}

/**
 * Remove a test temp dir: close the DB first, then delete with a bounded
 * retry (10 attempts, 50 ms apart — 500 ms max) so a briefly-held Windows
 * handle does not fail the whole file. Throws the last error if every
 * attempt fails, so a real problem still fails loudly instead of being
 * swallowed.
 */
export function removeTestDir(dir: string, dbModule?: { closeDb?: () => void }): void {
  if (dbModule) closeTestDb(dbModule);
  let lastError: unknown;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      lastError = err;
      sleepSync(50);
    }
  }
  throw lastError;
}

function sleepSync(ms: number): void {
  // Atomics.wait is the synchronous sleep Node provides; it works on the
  // main thread in Node (unlike browsers).
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
