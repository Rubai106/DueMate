// P3 cleanups (v0.17.0, F-13/F-15): pin the two documentation fixes
// so they cannot silently regress. F-14 has its own test file
// (tests/marker-date-validation-0170.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("p3_cleanups_0170");

function readSrc(p: string): string {
  return readFileSync(new URL(p, import.meta.url), "utf8");
}

test("F-13: lockAgreedPromise no longer claims past dates are unrejected", () => {
  const call = readSrc("../lib/call.ts");
  assert.doesNotMatch(call, /Past dates are NOT rejected here/, "the stale claim is gone");
  assert.doesNotMatch(call, /that decision is open \(the owner's word is needed\)/, "the open-decision note is gone");
  assert.match(call, /Past dates\s*\n\s*\/\/ ARE rejected here/, "the current rule is stated");
  assert.match(call, /validatePromiseDate refuses any date before/, "the enforcing rule is named");
});

test("F-15: render.yaml declares AUTO_CALL_TICK_SECRET (sync: false)", () => {
  const yaml = readSrc("../render.yaml").replace(/\r\n/g, "\n");
  assert.match(yaml, /- key: AUTO_CALL_TICK_SECRET\n\s+sync: false/, "the tick secret is declared, never in the file");
});
