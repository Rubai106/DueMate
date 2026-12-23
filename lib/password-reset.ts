// Forgotten passwords (migration 0044). Same shape as the staff invites
// (lib/invites.ts): a random token, only its SHA-256 stored, opening the
// link only looks, and the form's POST uses it exactly once.
//
// Nobody can ask for a link from the sign-in page, so it reveals nothing
// about which accounts exist. The old password keeps working until the new
// one is set; then every session of the account ends.
import { createHash, randomBytes } from "node:crypto";
import { withTx, type UserRow } from "./db.ts";

export const RESET_TTL_MS = 24 * 60 * 60 * 1000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Make a link for one account. An older unused link for it stops working. */
export async function mintPasswordReset(input: { userId: number; createdBy: number | null; note?: string; ttlMs?: number }): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString("hex"), expiresAt = new Date(Date.now() + (input.ttlMs ?? RESET_TTL_MS)).toISOString();
  await withTx(async (c) => {
    // The account row is the lock: two links made at once cannot both stay open.
    await c.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [input.userId]);
    await c.query("UPDATE password_reset_links SET replaced_at = now() WHERE user_id = $1 AND used_at IS NULL AND replaced_at IS NULL", [input.userId]);
    await c.query("INSERT INTO password_reset_links(user_id, token_hash, created_by, note, expires_at) VALUES($1,$2,$3,$4,$5)",
      [input.userId, hash(token), input.createdBy, (input.note ?? "").slice(0, 300), expiresAt]);
  });
  return { token, expiresAt };
}

// Usable: not used, replaced or expired; the account is active; and its
// password has not been changed since the link was made.
const USABLE = `l.token_hash = $1 AND l.used_at IS NULL AND l.replaced_at IS NULL AND l.expires_at > now()
  AND u.active AND (u.password_changed_at IS NULL OR u.password_changed_at < l.created_at)`;

/** Whose link this is, without using it. Null for every unusable link. */
export async function peekPasswordReset(token: string): Promise<{ username: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return withTx(async (c) => (await c.query(`SELECT u.username FROM password_reset_links l JOIN users u ON u.id = l.user_id WHERE ${USABLE}`, [hash(token)])).rows[0] ?? null);
}

/** Set the new password and end every session, or null when the link is unusable. */
export async function usePasswordReset(token: string, passwordHash: string): Promise<{ username: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return withTx(async (c) => {
    const row = (await c.query(`SELECT l.id, u.id AS user_id, u.username FROM password_reset_links l JOIN users u ON u.id = l.user_id WHERE ${USABLE} FOR UPDATE`, [hash(token)])).rows[0];
    if (!row) return null;
    await c.query("UPDATE password_reset_links SET used_at = now() WHERE id = $1", [row.id]);
    await c.query("UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1", [row.user_id, passwordHash]);
    await c.query("DELETE FROM sessions WHERE user_id = $1", [row.user_id]);
    await c.query("DELETE FROM login_attempts WHERE username = $1", [row.username]);
    return { username: row.username };
  });
}

/** Why this admin may not reset that account, or null when they may. An
 *  invited owner must not be able to take over the business owner's account. */
export function resetRefusal(me: { id: number; isPlatformAdmin?: boolean }, target: Pick<UserRow, "id" | "username" | "active" | "is_platform_admin">, ownerMobile: string | null): string | null {
  if (target.id === me.id) return "this is your own account — change your password in Settings";
  if (!target.active) return "this account is disabled — enable it first";
  if (target.is_platform_admin && me.isPlatformAdmin !== true) return "this account belongs to DueMate support";
  if (ownerMobile && target.username === ownerMobile && me.isPlatformAdmin !== true) return "only DueMate support can reset the business owner's password";
  return null;
}
