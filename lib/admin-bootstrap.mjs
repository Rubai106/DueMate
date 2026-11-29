// Admin bootstrap (v0.11.0, Phase 1 item 1c). No published default
// password: the seed creates NO admin on its own. The first admin
// exists only when the deployer sets DUEMATE_ADMIN_PASSWORD at deploy
// time. Once any user exists, bootstrap is disabled — setting the
// variable later must NOT create or reset an admin.
//
// This is a plain .mjs module (no TypeScript) so both prisma/seed.mjs
// and the node --test suite can import it directly. It takes the open
// DatabaseSync handle and an env-like object, so tests can run it
// against a throwaway database.
import { randomBytes, scryptSync } from "node:crypto";

export const MIN_ADMIN_PASSWORD_LENGTH = 8;

export function bootstrapAdmin(db, env) {
  const userCount = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  if (userCount > 0) {
    return { created: false, reason: "users already exist — bootstrap disabled" };
  }
  const password = env.DUEMATE_ADMIN_PASSWORD ?? "";
  if (!password) {
    console.log(
      "No administrator exists yet — no admin account was created. " +
        "Set DUEMATE_ADMIN_PASSWORD and re-run the seed (or restart) to create the first admin."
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
  db.prepare(
    "INSERT INTO users (username, password_hash, role, password_changed_at) VALUES (?, ?, 'admin', NULL)"
  ).run("admin", `${salt.toString("hex")}:${hash}`);
  console.log(
    "Created the first admin account (username `admin`) from DUEMATE_ADMIN_PASSWORD — " +
      "sign in at /login and change the password before anything else works."
  );
  return { created: true, reason: "admin created from DUEMATE_ADMIN_PASSWORD" };
}
