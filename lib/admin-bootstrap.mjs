// Admin bootstrap (v0.11.0, Phase 1 item 1c). No published default
// password: the seed creates NO admin on its own. The first admin
// exists only when the deployer sets DUEMATE_ADMIN_PASSWORD at deploy
// time. Once an admin exists, bootstrap is disabled — setting the
// variable later must NOT create or reset an admin.
//
// v0.11.16: the check is for an ADMIN, not for any user. The seed now
// also creates demo staff accounts (prisma/seed.mjs), and staff users
// must not disable the bootstrap — otherwise a deployer who seeds
// first and sets DUEMATE_ADMIN_PASSWORD second would never get an
// admin. (The one behaviour this changes: if the only admin account is
// deleted, a later seed run with the variable set recreates it.)
//
// This is a plain .mjs module (no TypeScript) so both prisma/seed.mjs
// and the node --test suite can import it directly. It takes an open
// pg Pool and an env-like object, so tests can run it against a
// throwaway database (v0.18.0: Postgres — the old DatabaseSync handle
// is gone).
import { randomBytes, scryptSync } from "node:crypto";

export const MIN_ADMIN_PASSWORD_LENGTH = 8;

/** The migrations put two sample businesses in every new database. On a real
 *  install the first one becomes the operator's own business and the empty
 *  second one goes. Only on a database nobody has used yet; a sample dataset
 *  keeps both. */
async function prepareFirstBusiness(pool, env) {
  if (env.DUEMATE_DEMO_DATASET === "true") return;
  const used = (await pool.query("SELECT EXISTS(SELECT 1 FROM users) OR EXISTS(SELECT 1 FROM shops) OR (SELECT count(*) FROM distributors) <> 2 AS used")).rows[0].used;
  if (used) return;
  const name = (env.DUEMATE_BUSINESS_NAME ?? "").trim().slice(0, 120) || "My business";
  await pool.query("UPDATE distributors SET name = $1, is_demo = false WHERE id = 1", [name]);
  await pool.query(`DO $$ BEGIN
    DELETE FROM auto_call_settings WHERE distributor_id = 2;
    DELETE FROM distributors WHERE id = 2;
  EXCEPTION WHEN foreign_key_violation THEN NULL; END $$`);
}

export async function bootstrapAdmin(pool, env) {
  const adminCount = Number((await pool.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")).rows[0].n);
  if (adminCount > 0) {
    return { created: false, reason: "an admin already exists — bootstrap disabled" };
  }
  const password = env.DUEMATE_ADMIN_PASSWORD ?? "";
  if (!password) {
    console.log(
      "No administrator exists yet — no admin account was created. " +
        "Set DUEMATE_ADMIN_PASSWORD and re-run the seed to create the first admin."
    );
    return { created: false, reason: "no DUEMATE_ADMIN_PASSWORD set" };
  }
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    console.log(
      `DUEMATE_ADMIN_PASSWORD is too short (at least ${MIN_ADMIN_PASSWORD_LENGTH} characters) — no admin account was created.`
    );
    return { created: false, reason: "DUEMATE_ADMIN_PASSWORD too short" };
  }
  await prepareFirstBusiness(pool, env);
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64).toString("hex");
  const inserted = await pool.query(
    // v0.21.0: the bootstrap admin is the platform admin — the only
    // account that can approve/suspend self-registered workspaces.
    "INSERT INTO users (username, password_hash, role, password_changed_at, is_platform_admin) VALUES ($1, $2, 'admin', NULL, true) RETURNING id",
    ["admin", `${salt.toString("hex")}:${hash}`]
  );
  // v0.21.1: every platform-admin grant is recorded (migration 0012).
  await pool.query(
    "INSERT INTO platform_admin_audit (user_id, username, action, reason, actor) VALUES ($1, 'admin', 'granted', $2, 'bootstrap')",
    [inserted.rows[0].id, "bootstrap admin created from DUEMATE_ADMIN_PASSWORD"]
  );
  console.log(
    "Created the first admin account (username `admin`) from DUEMATE_ADMIN_PASSWORD — " +
      "sign in at /login and change the password before anything else works."
  );
  return { created: true, reason: "admin created from DUEMATE_ADMIN_PASSWORD" };
}
