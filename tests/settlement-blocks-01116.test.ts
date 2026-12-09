// v0.11.16 post-wave cleanup — SettlementBlocks fetch handlers must not
// leave the UI stuck busy: every handler wraps its network call in
// try/catch/finally (same defect class as the PromisePanel fix, review
// item 7). Source-pinned: .tsx cannot be imported under `node --test`
// (see tests/phase4.test.ts header), so the structure is pinned by
// reading the component source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("settlement_blocks_01116");

// v0.11.17: normalise CRLF line endings before matching, so the literal
// newline escapes in the regexes below match on a Windows checkout too
// (same approach as readSrc in tests/review-01111.test.ts).
function src(rel: string): string {
  return readFileSync(path.join(process.cwd(), ...rel.split("/")), "utf8").replace(/\r\n/g, "\n");
}

test("settlement blocks: all four fetch handlers clear busy in a finally and show a network error", () => {
  const blocks = src("app/SettlementBlocks.tsx");
  for (const handler of ["cashRecord", "cashConfirm", "offlineRecord", "trxNoteSave"]) {
    assert.match(blocks, new RegExp(`async function ${handler}\\(`), `${handler} exists`);
  }
  const finallyClears = blocks.match(/\} finally \{\n setBusy\(""\);\n \}/g) ?? [];
  assert.equal(finallyClears.length, 4, "all four handlers clear busy in a finally");
  const networkErrors = blocks.match(/Couldn't reach the server — check the connection and try again/g) ?? [];
  assert.equal(networkErrors.length, 4, "all four handlers show a network error on failure");
});
