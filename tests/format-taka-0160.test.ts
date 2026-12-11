// J-P2-07 — consolidate the copy-pasted fmt(): one shared formatTaka()
// in lib/format.ts. The lakh/crore ("en-IN") grouping is the deliberate,
// stated decision — it matches Bangladeshi convention for taka figures.
// Zero behaviour change: every amount renders exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { formatTaka } from "../lib/format.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("format_taka_0160");

const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

test("formatTaka renders amounts exactly as the old copies did", () => {
  assert.equal(formatTaka(15000), "৳15,000");
  assert.equal(formatTaka(0), "৳0");
  assert.equal(formatTaka(500), "৳500");
  // Lakh/crore grouping is the stated decision (Bangladeshi convention).
  assert.equal(formatTaka(100000), "৳1,00,000");
  assert.equal(formatTaka(1250000), "৳12,50,000");
});

test("no file under app/ or lib/ defines its own fmt or formats taka inline", () => {
  const bad: string[] = [];
  for (const root of ["app", "lib"]) {
    (function walk(dir: string) {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith(".ts") || e.name.endsWith(".tsx")) {
          const src = readSrc(p);
          if (p.endsWith(path.join("lib","format.ts"))) continue;
          if (/\bfmt\s*\(/.test(src)) bad.push(`${p}: still calls fmt(`);
          if (/const fmt =/.test(src)) bad.push(`${p}: still defines fmt`);
          if (/toLocaleString\("en-IN"\)/.test(src)) bad.push(`${p}: still formats taka inline`);
          if (/toLocaleString\('en-IN'\)/.test(src)) bad.push(`${p}: still formats taka inline`);
        }
      }
    })(path.join(process.cwd(), root));
  }
  assert.deepEqual(bad, [], "every taka amount goes through formatTaka");
});

test("the shared formatter is the only taka formatter in lib/", () => {
  const src = readSrc(path.join(process.cwd(), "lib", "format.ts"));
  assert.match(src, /export function formatTaka/, "formatTaka is exported from lib/format.ts");
  assert.match(src, /en-IN/, "the grouping decision is stated in the module");
  assert.match(src, /lakh\/crore/i, "the lakh/crore decision is stated in words");
});
