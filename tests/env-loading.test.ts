// v0.11.3: the seed runs under plain Node, which does not read
// `.env` — only Next.js does. lib/load-env.mjs closes that gap so
// `npm run seed` sees DUEMATE_ADMIN_PASSWORD from the file. These
// tests pin the loader's contract: a missing file is a no-op, real
// environment always wins, and only plain KEY=value lines are read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnvLine, loadEnvFile } from "../lib/load-env.mjs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("env_loading");

test("parseEnvLine: plain, quoted, export, and empty values", () => {
  assert.deepEqual(parseEnvLine("GROQ_API_KEY=gsk_abc"), ["GROQ_API_KEY", "gsk_abc"]);
  assert.deepEqual(parseEnvLine('DUEMATE_ADMIN_PASSWORD="long-enough-1"'), [
    "DUEMATE_ADMIN_PASSWORD",
    "long-enough-1",
  ]);
  assert.deepEqual(parseEnvLine("CALL_HOURS_START='09:00'"), ["CALL_HOURS_START", "09:00"]);
  assert.deepEqual(parseEnvLine("export NEXT_PUBLIC_APP_URL=https://x.example"), [
    "NEXT_PUBLIC_APP_URL",
    "https://x.example",
  ]);
  assert.deepEqual(parseEnvLine("EMPTY="), ["EMPTY", ""]);
  // A value may itself contain '=' — split on the first one only.
  assert.deepEqual(parseEnvLine("TOKEN=a=b=c"), ["TOKEN", "a=b=c"]);
});

test("parseEnvLine: comments, blanks, and junk are ignored", () => {
  assert.equal(parseEnvLine(""), null);
  assert.equal(parseEnvLine("   "), null);
  assert.equal(parseEnvLine("# a comment"), null);
  assert.equal(parseEnvLine("   # indented comment"), null);
  assert.equal(parseEnvLine("NO_EQUALS_HERE"), null);
  assert.equal(parseEnvLine("1BADKEY=value"), null);
  assert.equal(parseEnvLine("has space=value"), null);
});

test("loadEnvFile: loads values, never overrides real environment", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "duemate-env-"));
  try {
    const file = path.join(dir, ".env");
    writeFileSync(
      file,
      "# comment\nDUEMATE_ADMIN_PASSWORD=from-file-1\nSHARED=from-file\nQUOTED='q v'\n"
    );
    const env = { SHARED: "from-real-env" };
    const added = loadEnvFile(env, file);
    assert.equal(added, 2);
    assert.equal(env.DUEMATE_ADMIN_PASSWORD, "from-file-1");
    assert.equal(env.SHARED, "from-real-env");
    assert.equal(env.QUOTED, "q v");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadEnvFile: a missing file is a no-op, never a crash", () => {
  const env = {};
  assert.equal(loadEnvFile(env, path.join(tmpdir(), "duemate-no-such-dir", ".env")), 0);
  assert.deepEqual(env, {});
});

test("loadEnvFile: CRLF line endings load cleanly", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "duemate-env-"));
  try {
    const file = path.join(dir, ".env");
    writeFileSync(file, "A=one\r\nB=two\r\n");
    const env = {};
    assert.equal(loadEnvFile(env, file), 2);
    assert.equal(env.A, "one");
    assert.equal(env.B, "two");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
