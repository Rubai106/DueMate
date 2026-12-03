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
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

register("./auth-hooks.mjs", import.meta.url);

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. Nothing here touches
// the shipped database. All dynamic imports are at the TOP of this
// file: a mid-file top-level await once made the runner fire the
// after() hook early (v0.11.12, test 216) — never again.
const dir = mkdtempSync(path.join(tmpdir(), "duemate-demoaccts-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");
delete process.env.DUEMATE_SEED_DEMO_STAFF;

const db = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => removeTestDir(dir, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function mkOldDemoAccounts(): { d1: number; d2: number; real: number } {
  // An old-style database: the two demo accounts enabled with
  // password_changed_at set (so they sign straight in), each holding
  // a live session — plus one real staff account that must never be
  // touched by the migration.
  const changedAt = new Date().toISOString();
  const d1 = db.createUser("demo-staff-d1", auth.hashPassword("demo-d1-staff"), "staff", 1);
  db.setUserPassword(d1, auth.hashPassword("demo-d1-staff"), changedAt);
  const d2 = db.createUser("demo-staff-d2", auth.hashPassword("demo-d2-staff"), "staff", 2);
  db.setUserPassword(d2, auth.hashPassword("demo-d2-staff"), changedAt);
  const real = db.createUser("real-staff", auth.hashPassword("realpass1"), "staff", 1);
  db.setUserPassword(real, auth.hashPassword("realpass1"), changedAt);
  const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  db.createSession(d1, auth.hashToken("tok-d1"), expires);
  db.createSession(d2, auth.hashToken("tok-d2"), expires);
  db.createSession(real, auth.hashToken("tok-real"), expires);
  return { d1, d2, real };
}

test("Upgrade migration disables the two published-password demo accounts and revokes their sessions (flag off)", async () => {
  const { d1, d2, real } = mkOldDemoAccounts();
  const result = db.disableStaleDemoAccounts();
  assert.equal(result.disabled, 2, "both demo accounts are disabled");
  assert.equal(db.getUserByUsername("demo-staff-d1")?.active, 0);
  assert.equal(db.getUserByUsername("demo-staff-d2")?.active, 0);
  assert.equal(db.getSessionByTokenHash(auth.hashToken("tok-d1")), null, "demo-staff-d1 session revoked");
  assert.equal(db.getSessionByTokenHash(auth.hashToken("tok-d2")), null, "demo-staff-d2 session revoked");
  // A real account is untouched — same active flag, same session.
  assert.equal(db.getUserByUsername("real-staff")?.active, 1);
  assert.ok(db.getSessionByTokenHash(auth.hashToken("tok-real")), "real staff session kept");
  // A disabled demo account cannot sign in (generic 401, like an
  // unknown user — the response never says the account is disabled).
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "demo-staff-d1", password: "demo-d1-staff" }),
    })
  );
  assert.equal(res.status, 401);
  // Idempotent: a second run disables nothing.
  assert.equal(db.disableStaleDemoAccounts().disabled, 0);
  // Clean up the fixture users so later tests in this file start fresh.
  db.getDb().prepare("DELETE FROM sessions WHERE user_id IN (?, ?, ?)").run(d1, d2, real);
  db.getDb().prepare("DELETE FROM users WHERE id IN (?, ?, ?)").run(d1, d2, real);
});

test("With DUEMATE_SEED_DEMO_STAFF=true the demo accounts stay enabled", () => {
  const { d1, d2, real } = mkOldDemoAccounts();
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    assert.equal(db.disableStaleDemoAccounts().disabled, 0, "flag on: nothing disabled");
    assert.equal(db.getUserByUsername("demo-staff-d1")?.active, 1);
    assert.equal(db.getUserByUsername("demo-staff-d2")?.active, 1);
    assert.ok(db.getSessionByTokenHash(auth.hashToken("tok-d1")), "session kept when demo accounts are enabled");
    assert.ok(db.getSessionByTokenHash(auth.hashToken("tok-d2")), "session kept when demo accounts are enabled");
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
  }
  db.getDb().prepare("DELETE FROM sessions WHERE user_id IN (?, ?, ?)").run(d1, d2, real);
  db.getDb().prepare("DELETE FROM users WHERE username IN ('demo-staff-d1', 'demo-staff-d2', 'real-staff')").run();
});

// --- Reset script guard -------------------------------------------------

function mkMarkerDb(file: string): void {
  const m = new DatabaseSync(file);
  m.exec(readFileSync(path.join(repoRoot, "lib", "schema.sql"), "utf8"));
  m.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (1, 'D1'), (2, 'D2')").run();
  m.prepare("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ('Marker Shop', '01710000099', 1000, 1)").run();
  m.close();
}

function runReset(file: string, withFlag: boolean): { code: number; stderr: string } {
  const env = { ...process.env, DATABASE_FILE: file };
  if (withFlag) env.DUEMATE_SEED_DEMO_STAFF = "true";
  else delete env.DUEMATE_SEED_DEMO_STAFF;
  try {
    execFileSync(process.execPath, ["scripts/reset-demo.mjs"], { cwd: repoRoot, env, stdio: "pipe" });
    return { code: 0, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stderr?: Buffer };
    return { code: e.status ?? 1, stderr: String(e.stderr ?? "") };
  }
}

test("Reset script refuses without the demo flag and leaves the database untouched", () => {
  const file = path.join(dir, "reset-target.db");
  mkMarkerDb(file);
  const { code, stderr } = runReset(file, false);
  assert.notEqual(code, 0, "refusal exits non-zero");
  assert.match(stderr, /Refusing to reset/);
  assert.ok(existsSync(file), "the database file is still there");
  const m = new DatabaseSync(file);
  const n = (m.prepare("SELECT COUNT(*) AS n FROM shops").get() as { n: number }).n;
  m.close();
  assert.equal(n, 1, "the marker shop is untouched");
});

test("Reset script works with the flag and re-seeds the demo fixture", () => {
  const file = path.join(dir, "reset-target2.db");
  mkMarkerDb(file);
  const { code } = runReset(file, true);
  assert.equal(code, 0, "flagged reset succeeds");
  const m = new DatabaseSync(file);
  const shops = (m.prepare("SELECT COUNT(*) AS n FROM shops").get() as { n: number }).n;
  const demo = (m.prepare("SELECT COUNT(*) AS n FROM users WHERE username IN ('demo-staff-d1','demo-staff-d2')").get() as { n: number }).n;
  m.close();
  assert.equal(shops, 5, "the fresh fixture has five shops");
  assert.equal(demo, 2, "the flagged reset seeds the demo staff accounts");
});
