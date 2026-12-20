// v0.22.0 — deployment readiness: environment validation (production
// refuses to boot on errors and never prints values) and the readiness
// endpoint (database reachable and every migration applied).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { validateEnvironment, assertEnvironment } from "../lib/env-check.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("deployready");
after(() => teardownTestSchema(schema, db));
const ready = await import("../app/api/health/ready/route.ts");

const S1 = "a".repeat(64), S2 = "b".repeat(64);
const good = { NODE_ENV: "production", DATABASE_URL: "postgres://u:p@db.example.com:5432/duemate?sslmode=require", RETAILER_LINK_SECRET: S1, RECEIPT_HMAC_SECRET: S2, DUEMATE_TRUSTED_PROXY_HOPS: "1", NEXT_PUBLIC_APP_URL: "https://duemate.example.com" } as NodeJS.ProcessEnv;

test("a complete production environment passes with no errors or warnings", () => {
  assert.deepEqual(validateEnvironment(good), { errors: [], warnings: [] });
});

test("production refuses each class of mistake with a named, actionable message", () => {
  const cases: [Partial<NodeJS.ProcessEnv>, RegExp][] = [
    [{ DATABASE_URL: "" }, /DATABASE_URL is not set/],
    [{ DATABASE_URL: "mysql://x" }, /must start with postgres/],
    [{ DATABASE_URL: "not a url" }, /not a valid URL/],
    [{ RETAILER_LINK_SECRET: "" }, /RETAILER_LINK_SECRET is not set/],
    [{ RECEIPT_HMAC_SECRET: "short" }, /RECEIPT_HMAC_SECRET is shorter than 32/],
    [{ RECEIPT_HMAC_SECRET: S1 }, /must be different/],
    [{ DUEMATE_DEMO_DATASET: "true" }, /DEMO_DATASET=true puts sample data/],
    [{ DUEMATE_SEED_DEMO_STAFF: "true" }, /SEED_DEMO_STAFF=true puts sample logins/],
    [{ DUEMATE_TRUSTED_PROXY_HOPS: "one" }, /whole number/],
    [{ NEXT_PUBLIC_APP_URL: "http://x" }, /https/],
    [{ BKASH_USERNAME: "u" }, /half-configured.*missing: BKASH_PASSWORD, BKASH_APP_KEY, BKASH_APP_SECRET/],
    [{ CALL_HOURS_START: "9am" }, /HH:MM/],
  ];
  for (const [patch, re] of cases) {
    const env = { ...good, ...patch } as NodeJS.ProcessEnv;
    const r = validateEnvironment(env);
    assert.ok(r.errors.some((e) => re.test(e)), `${JSON.stringify(patch)} → ${JSON.stringify(r.errors)}`);
    assert.throws(() => assertEnvironment(env, () => {}), /Refusing to start/);
  }
});

test("messages never contain secret values", () => {
  const env = { ...good, RECEIPT_HMAC_SECRET: "tooShortSecretValue", DATABASE_URL: "postgres://user:SuperSecretPw@h/db" } as NodeJS.ProcessEnv;
  const logged: string[] = [];
  assertEnvironment({ ...env, NODE_ENV: "development" }, (m) => logged.push(m));
  const all = JSON.stringify(validateEnvironment(env)) + logged.join("\n");
  assert.ok(!all.includes("tooShortSecretValue") && !all.includes("SuperSecretPw"));
});

test("development only warns (local work and tests keep running)", () => {
  const logs: string[] = [];
  assert.doesNotThrow(() => assertEnvironment({ NODE_ENV: "development", DATABASE_URL: "postgres://localhost/x" } as NodeJS.ProcessEnv, (m) => logs.push(m)));
  assert.ok(logs.some((l) => /RETAILER_LINK_SECRET/.test(l)));
});

test("demo flags are allowed (as a warning) only on a disposable *_demo database", () => {
  const r = validateEnvironment({ ...good, DATABASE_URL: "postgres://u:p@localhost:5432/duemate_demo", DUEMATE_DEMO_DATASET: "true", DUEMATE_SEED_DEMO_STAFF: "true" } as NodeJS.ProcessEnv);
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  assert.equal(r.warnings.filter((w) => /disposable sample deployment/.test(w)).length, 2);
});

test("live dispatch and live bKash are flagged as warnings", () => {
  const r = validateEnvironment({ ...good, DUEMATE_ALLOW_REAL_DISPATCH: "true", BKASH_USERNAME: "u", BKASH_PASSWORD: "p", BKASH_APP_KEY: "k", BKASH_APP_SECRET: "s", BKASH_SANDBOX: "false" } as NodeJS.ProcessEnv);
  assert.equal(r.errors.length, 0);
  assert.ok(r.warnings.some((w) => /REAL_DISPATCH/.test(w)) && r.warnings.some((w) => /live bKash/.test(w)));
});

test("readiness: 200 with every migration applied; 503 when one is missing; no data leaked", async () => {
  let r = await ready.GET();
  let body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.deepEqual(Object.keys(body).sort(), ["checkedInMs", "database", "pendingMigrations", "status", "version"]);
  assert.equal(body.pendingMigrations, 0);
  assert.match(body.version, /^\d+\.\d+\.\d+$/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const pool = db.getPool();
  const last = (await pool.query("SELECT name FROM pgmigrations ORDER BY id DESC LIMIT 1")).rows[0].name;
  await pool.query("DELETE FROM pgmigrations WHERE name=$1", [last]);
  try {
    r = await ready.GET();
    body = await r.json();
    assert.equal(r.status, 503);
    assert.equal(body.pendingMigrations, 1);
  } finally {
    await pool.query("INSERT INTO pgmigrations(name, run_on) VALUES ($1, now())", [last]);
  }
});
