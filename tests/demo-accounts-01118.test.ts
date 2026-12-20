// v0.11.18, review P1: old demo accounts survive an upgrade.
// The v0.11.17 seed gate only protects fresh databases — an old
// database seeded before the gate still holds demo-staff-d1 /
// demo-staff-d2 with published passwords, and re-running the seed
// exits at once ("Already seeded"), so nothing ever removed them.
// The startup migration (disableStaleDemoAccounts in lib/db.ts) must
// disable those two accounts and delete their sessions on upgrade,
// unless demo accounts are explicitly enabled
// (DUEMATE_SEED_DEMO_STAFF=true) for a disposable demo environment.
// The reset script must refuse without that same demo confirmation.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("demo_accounts_01118");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. Nothing here touches
// the shipped database. All dynamic imports are at the TOP of this
// file: a mid-file top-level await once made the runner fire the
// after() hook early (v0.11.12, test 216) — never again.
delete process.env.DUEMATE_SEED_DEMO_STAFF;

const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function mkOldDemoAccounts(): Promise<{ d1: number; d2: number; real: number }> {
  // An old-style database: the two demo accounts enabled with
  // password_changed_at set (so they sign straight in), each holding
  // a live session — plus one real staff account that must never be
  // touched by the migration.
  const changedAt = new Date().toISOString();
  const d1 = await db.createUser("demo-staff-d1", auth.hashPassword("demo-d1-staff"), "staff", 1);
  await db.setUserPassword(d1, auth.hashPassword("demo-d1-staff"), changedAt);
  const d2 = await db.createUser("demo-staff-d2", auth.hashPassword("demo-d2-staff"), "staff", 2);
  await db.setUserPassword(d2, auth.hashPassword("demo-d2-staff"), changedAt);
  const real = await db.createUser("real-staff", auth.hashPassword("realpass1"), "staff", 1);
  await db.setUserPassword(real, auth.hashPassword("realpass1"), changedAt);
  const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  await db.createSession(d1, auth.hashToken("tok-d1"), expires);
  await db.createSession(d2, auth.hashToken("tok-d2"), expires);
  await db.createSession(real, auth.hashToken("tok-real"), expires);
  return { d1, d2, real };
}

test("Upgrade migration disables the two published-password demo accounts and revokes their sessions (flag off)", async () => {
  const { d1, d2, real } = await mkOldDemoAccounts();
  const result = await db.disableStaleDemoAccounts();
  assert.equal(result.disabled, 2, "both demo accounts are disabled");
  assert.equal((await db.getUserByUsername("demo-staff-d1"))?.active, 0);
  assert.equal((await db.getUserByUsername("demo-staff-d2"))?.active, 0);
  assert.equal(await db.getSessionByTokenHash(auth.hashToken("tok-d1")), null, "demo-staff-d1 session revoked");
  assert.equal(await db.getSessionByTokenHash(auth.hashToken("tok-d2")), null, "demo-staff-d2 session revoked");
  // A real account is untouched — same active flag, same session.
  assert.equal((await db.getUserByUsername("real-staff"))?.active, 1);
  assert.ok(await db.getSessionByTokenHash(auth.hashToken("tok-real")), "real staff session kept");
  // A disabled demo account cannot sign in (generic 401, like an
  // unknown user — the response never says the account is disabled).
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "demo-staff-d1", password: "demo-d1-staff" }),
    }))
  );
  assert.equal(res.status, 401);
  // Idempotent: a second run disables nothing.
  assert.equal((await db.disableStaleDemoAccounts()).disabled, 0);
  // Clean up the fixture users so later tests in this file start fresh.
  await db.getPool().query("DELETE FROM sessions WHERE user_id IN ($1, $2, $3)", [d1, d2, real]);
  await db.getPool().query("DELETE FROM users WHERE id IN ($1, $2, $3)", [d1, d2, real]);
});

test("With DUEMATE_SEED_DEMO_STAFF=true the demo accounts stay enabled", async () => {
  const { d1, d2, real } = await mkOldDemoAccounts();
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    assert.equal((await db.disableStaleDemoAccounts()).disabled, 0, "flag on: nothing disabled");
    assert.equal((await db.getUserByUsername("demo-staff-d1"))?.active, 1);
    assert.equal((await db.getUserByUsername("demo-staff-d2"))?.active, 1);
    assert.ok(await db.getSessionByTokenHash(auth.hashToken("tok-d1")), "session kept when demo accounts are enabled");
    assert.ok(await db.getSessionByTokenHash(auth.hashToken("tok-d2")), "session kept when demo accounts are enabled");
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
  }
  await db.getPool().query("DELETE FROM sessions WHERE user_id IN ($1, $2, $3)", [d1, d2, real]);
  await db.getPool().query("DELETE FROM users WHERE username IN ('demo-staff-d1', 'demo-staff-d2', 'real-staff')");
});

// --- Reset script guard -------------------------------------------------
// v0.18.0: the reset script drops the whole PUBLIC schema and re-seeds
// it, so it can only ever run against a disposable demo database. The
// old tests built a throwaway SQLite file and pointed the script at it
// with DATABASE_FILE; there is no equivalent switch any more —
// DATABASE_URL is the shared test database — so the flagged run cannot
// be tested here and is skipped explicitly below (not silently). The
// refusal run is still testable: it exits before touching any database.

function runReset(withFlag: boolean): { code: number; stderr: string } {
  const env = { ...process.env };
  // Explicit "false", not delete: reset-demo.mjs loads the repo .env, and
  // a developer .env with the demo flags on would refill deleted vars and
  // turn this refusal test into a different refusal (Track C, 20 Dec 2026).
  // A variable already present in the environment always wins over .env.
  env.DUEMATE_SEED_DEMO_STAFF = withFlag ? "true" : "false";
  if (!withFlag) env.DUEMATE_DEMO_DATASET = "false";
  try {
    execFileSync(process.execPath, ["scripts/reset-demo.mjs"], { cwd: repoRoot, env, stdio: "pipe" });
    return { code: 0, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stderr?: Buffer };
    return { code: e.status ?? 1, stderr: String(e.stderr ?? "") };
  }
}

test("Reset script refuses without the demo flag and leaves the database untouched", async () => {
  const markerShop = await db.createShop("Marker Shop", "01710000099", 1000, 1);
  const { code, stderr } = runReset(false);
  assert.notEqual(code, 0, "refusal exits non-zero");
  assert.match(stderr, /Refusing to reset/);
  const n = Number(
    (await db.getPool().query("SELECT COUNT(*) AS n FROM shops WHERE id = $1", [markerShop])).rows[0].n
  );
  assert.equal(n, 1, "the marker shop is untouched");
  await db.getPool().query("DELETE FROM shops WHERE id = $1", [markerShop]);
});

test("reset repopulates a separately owned disposable demo database",async()=>{
  const {testDatabaseUrl}=await import("./pg-isolated-schema.mjs");
  const {randomUUID}=await import("node:crypto");
  const {Client}=await import("pg");
  const database="duemate_"+randomUUID().replaceAll("-","")+"_demo";
  const url=new URL(testDatabaseUrl());
  const admin=new Client({connectionString:url.href});await admin.connect();
  let created=false;
  try {
    await admin.query("CREATE DATABASE "+database);created=true;url.pathname="/"+database;
    const env:NodeJS.ProcessEnv={...process.env,DATABASE_URL:url.href,DUEMATE_DEMO_DATASET:"true",DUEMATE_SEED_DEMO_STAFF:"true"};
    delete env.DUEMATE_TEST_SCHEMA;
    execFileSync(process.execPath,["prisma/seed.mjs"],{env,stdio:"pipe"});
    execFileSync(process.execPath,["scripts/reset-demo.mjs"],{env,stdio:"pipe"});
    const check=new Client({connectionString:url.href});await check.connect();
    try {
      const row=(await check.query("SELECT (SELECT count(*) FROM shops) shops,(SELECT count(*) FROM invoices) invoices,(SELECT count(*) FROM receipts) receipts")).rows[0];
      assert.deepEqual([Number(row.shops),Number(row.invoices),Number(row.receipts)],[5,6,1]);
    }finally{await check.end();}
  }finally{
    if(created && /^duemate_[a-f0-9]{32}_demo$/.test(database) && (await admin.query("SELECT 1 FROM pg_database WHERE datname=$1 AND datdba=current_user::regrole",[database])).rowCount===1)
      await admin.query("DROP DATABASE "+database);
    await admin.end();
  }
});
