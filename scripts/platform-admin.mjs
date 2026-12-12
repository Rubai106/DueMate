// Platform-admin designation (v0.21.1). The ONLY supported way to grant or
// revoke platform-wide authority after migration 0012. Each change and its
// audit row are written in one transaction to platform_admin_audit, which
// is append-only.
//
//   node --env-file-if-exists=.env scripts/platform-admin.mjs list
//   node --env-file-if-exists=.env scripts/platform-admin.mjs grant  <username> "<reason>"
//   node --env-file-if-exists=.env scripts/platform-admin.mjs revoke <username> "<reason>"
//
// Only an existing role='admin' account can be granted. Revoking the last
// platform admin is refused (nobody could approve workspaces any more).
import pg from "pg";
import os from "node:os";

const [command, username, ...reasonParts] = process.argv.slice(2);
const reason = reasonParts.join(" ").trim();
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(2);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const actor = `cli:${os.userInfo().username}`;

async function main() {
  if (command === "list") {
    const { rows } = await pool.query(
      "SELECT id, username, distributor_id FROM users WHERE is_platform_admin = true ORDER BY id"
    );
    for (const r of rows) console.log(`${r.id}\t${r.username}\tworkspace ${r.distributor_id}`);
    if (rows.length === 0) console.log("No platform admins.");
    return 0;
  }
  if ((command !== "grant" && command !== "revoke") || !username || reason.length < 5) {
    console.error('Usage: platform-admin.mjs list | grant <username> "<reason>" | revoke <username> "<reason>"');
    return 2;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const user = (
      await client.query("SELECT id, username, role, is_platform_admin FROM users WHERE username = $1 FOR UPDATE", [
        username,
      ])
    ).rows[0];
    if (!user) throw new Error(`no user named ${username}`);
    if (command === "grant") {
      if (user.role !== "admin") throw new Error("only an admin account can be a platform admin");
      if (user.is_platform_admin) throw new Error(`${username} is already a platform admin`);
      await client.query("UPDATE users SET is_platform_admin = true WHERE id = $1", [user.id]);
    } else {
      if (!user.is_platform_admin) throw new Error(`${username} is not a platform admin`);
      const others = Number(
        (await client.query("SELECT COUNT(*) AS n FROM users WHERE is_platform_admin = true AND id <> $1", [user.id]))
          .rows[0].n
      );
      if (others === 0) throw new Error("refusing to revoke the last platform admin");
      await client.query("UPDATE users SET is_platform_admin = false WHERE id = $1", [user.id]);
      await client.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
    }
    await client.query(
      "INSERT INTO platform_admin_audit (user_id, username, action, reason, actor) VALUES ($1, $2, $3, $4, $5)",
      [user.id, user.username, command === "grant" ? "granted" : "revoked", reason, actor]
    );
    await client.query("COMMIT");
    console.log(`${command === "grant" ? "Granted" : "Revoked"} platform admin for ${username}.`);
    return 0;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(String(e instanceof Error ? e.message : e));
    return 1;
  } finally {
    client.release();
  }
}

const code = await main();
await pool.end();
process.exit(code);
