// Load-test evidence fix (v0.23.13): scripts/load-20-users.mjs
// must not be able to report 20 authenticated concurrent users
// while half its sessions are unauthenticated. The v0.23.12 script
// signed in as "owner-demo" (no such seeded account), ignored 401
// logins, and counted only 5xx as read errors. These pins keep the
// honest shape: distinct provisioned users, login failure is fatal,
// every non-expected status is an error, sessions verified with
// real data, disposable-demo guard present.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const script = readFileSync(
  new URL("../scripts/load-20-users.mjs", import.meta.url),
  "utf8"
);

test("load script never uses the phantom owner-demo account", () => {
  // The header comment may name it as history; code must not log in as it.
  assert.doesNotMatch(script, /login\([^)]*owner-demo/);
  assert.doesNotMatch(script, /username:\s*"owner-demo"/);
});

test("load script provisions 20 distinct users and asserts distinct sessions", () => {
  assert.match(script, /USER_COUNT = 20/);
  assert.match(script, /INSERT INTO users/);
  assert.match(script, /distinctUsers/);
  assert.match(script, /distinctSessions/);
});

test("load script fails the run on any non-200 login", () => {
  assert.match(script, /r\.status !== 200/);
  assert.match(script, /throw new Error\(`login /);
});

test("load script counts every non-expected status as an error, not only 5xx", () => {
  assert.doesNotMatch(script, /status >= 500/);
  assert.doesNotMatch(script, /status>=500/);
  assert.match(script, /r\.status !== 201/);
  assert.match(script, /process\.exitCode = 1/);
});

test("load script verifies authenticated data and guards the disposable demo DB", () => {
  assert.match(script, /\/api\/auth\/me/);
  assert.match(script, /\/api\/shops/);
  assert.match(script, /\/api\/invoices/);
  assert.match(script, /DUEMATE_LOAD_TEST_DISPOSABLE/);
  assert.match(script, /duemate_demo/);
  assert.match(script, /redirect: "manual"/);
});
