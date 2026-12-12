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
