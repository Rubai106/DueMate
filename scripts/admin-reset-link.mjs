// The way back in when the platform admin has forgotten their password. It
// needs DATABASE_URL, so only whoever runs the server can use it:
//   node scripts/admin-reset-link.mjs [username]     (default: admin)
// Prints a link that works once, for 24 hours.
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";

const username = process.argv[2] ?? "admin";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query("BEGIN");
  const user = (await db.query("SELECT id FROM users WHERE username = $1 AND active FOR UPDATE", [username])).rows[0];
  if (!user) throw new Error(`No active account is named ${username}.`);
  const token = randomBytes(32).toString("hex");
  await db.query("UPDATE password_reset_links SET replaced_at = now() WHERE user_id = $1 AND used_at IS NULL AND replaced_at IS NULL", [user.id]);
  await db.query("INSERT INTO password_reset_links(user_id, token_hash, note, expires_at) VALUES($1,$2,'made on the server by its operator',now() + interval '24 hours')", [user.id, createHash("sha256").update(token).digest("hex")]);
  await db.query("COMMIT");
  console.log(`Open this on your DueMate site within 24 hours:\n/reset?token=${token}`);
} catch (e) {
  await db.query("ROLLBACK").catch(() => {});
  console.error(e.message);
  process.exitCode = 1;
} finally { await db.end(); }
