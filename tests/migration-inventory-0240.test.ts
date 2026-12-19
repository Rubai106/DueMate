// v0.24.0 — the migration inventory cannot drift from migrations/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const files = readdirSync(path.join(root, "migrations")).filter((f) => /^\d{4}_.*\.js$/.test(f)).sort();
const doc = readFileSync(path.join(root, "docs", "DATABASE.md"), "utf8");
const readme = readFileSync(path.join(root, "README.md"), "utf8");

test("every migration file is listed in docs/DATABASE.md, and nothing else is", () => {
  for (const f of files) assert.ok(doc.includes("`" + f.replace(/\.js$/, "") + "`"), `${f} missing from docs/DATABASE.md`);
  const listed = [...doc.matchAll(/`(\d{4}_[a-z0-9_]+)`/g)].map((m) => m[1]);
  for (const name of listed) assert.ok(files.includes(name + ".js"), `docs/DATABASE.md lists ${name}, which is not a migration file`);
});

test("migration numbers are consecutive and unique", () => {
  files.forEach((f, i) => assert.equal(Number(f.slice(0, 4)), i + 1, `${f} breaks the sequence`));
});

test("the README states the real migration range", () => {
  const last = files[files.length - 1].slice(0, 4);
  assert.match(readme, new RegExp(`0001–${last}`), `README must say 0001–${last}`);
});

// Older migrations whose down() predates the restore-only rule; documented
// in docs/DATABASE.md as development-only. Nothing may be added here.
const LEGACY_DOWN = ["0001", "0002", "0003", "0024", "0025", "0027", "0028", "0029"];
test("every newer migration's down() refuses (rollback is restore, never destructive)", () => {
  for (const f of files.filter((f) => !LEGACY_DOWN.includes(f.slice(0, 4)))) {
    const src = readFileSync(path.join(root, "migrations", f), "utf8");
    const down = src.slice(src.indexOf("exports.down"));
    assert.ok(/throw/.test(down) || !/DROP|DELETE/i.test(down), `${f} has a destructive down()`);
  }
});
