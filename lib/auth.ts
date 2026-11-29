import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  getUserById,
  getSessionByTokenHash,
  deleteSession,
  type UserRow,
} from "./db.ts";

// Staff accounts (v0.10.0, item C): every staff member signs in with
// their own username + password — the old shared DUEMATE_STAFF_PIN is
// gone. Passwords are scrypt hashes (random 16-byte salt, stored as
// `saltHex:hashHex`); sessions live 8 hours and the browser cookie holds
// only the raw random token, never a password — the sessions table holds
// only its SHA-256. No password or default is hardcoded here; the seed
// creates the one documented default admin (see prisma/seed.mjs).

export const SESSION_COOKIE = "duemate_session";
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/** scrypt hash with a fresh random salt: `saltHex:hashHex`. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

/** Timing-safe check of a password against a stored `saltHex:hashHex`. */
export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, expected);
}

/** A fresh random session token (hex); only its SHA-256 is stored. */
export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function sessionCookie(token: string): string {
  // Secure only in production: local dev runs over plain http, where a
  // Secure cookie would never be sent back and sign-in would silently
  // break. On the deployed host (https) the cookie is Secure.
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`;
}

export function clearSessionCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

function cookieToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  return (
    cookie
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(SESSION_COOKIE + "="))
      ?.slice(SESSION_COOKIE.length + 1) ?? null
  );
}

export interface SessionUser {
  id: number;
  username: string;
  role: string;
}

interface ResolvedSession {
  user: UserRow;
  mustChangePassword: boolean;
}

/** Resolve the request's session cookie to its user, or null. An expired
 *  session is deleted on sight; a disabled account has no session. */
function resolveSession(req: Request): ResolvedSession | null {
  const token = cookieToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const session = getSessionByTokenHash(tokenHash);
  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    deleteSession(tokenHash);
    return null;
  }
  const user = getUserById(session.user_id);
  if (!user || user.active !== 1) return null;
  return { user, mustChangePassword: user.password_changed_at === null };
}

/** The logged-in user, or null. Safe for pages and /api/auth/me. */
export function getSessionUser(req: Request): SessionUser | null {
  const s = resolveSession(req);
  if (!s) return null;
  return { id: s.user.id, username: s.user.username, role: s.user.role };
}

/** The /api/auth/me payload (also served by /api/auth/status). */
export function getMePayload(req: Request): {
  loggedIn: boolean;
  username?: string;
  role?: string;
  mustChangePassword?: boolean;
} {
  const s = resolveSession(req);
  if (!s) return { loggedIn: false };
  return {
    loggedIn: true,
    username: s.user.username,
    role: s.user.role,
    mustChangePassword: s.mustChangePassword,
  };
}

function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Returns null when the request carries a valid session for an active
 *  user, otherwise a 401/403 Response the route should return directly.
 *  A user who has never set their own password gets 403
 *  ("password change required") on every staff route until they change
 *  it — the change-password and me endpoints do not use this guard. */
export function requireStaff(req: Request): Response | null {
  const s = resolveSession(req);
  if (!s) {
    return jsonError("sign in required — staff sign in at /login", 401);
  }
  if (s.mustChangePassword) {
    return jsonError(
      "password change required — change your password at /login first",
      403
    );
  }
  return null;
}

/** Like requireStaff, plus the user must be an admin. 401 when not
 *  signed in, 403 when signed in as staff (or when a password change is
 *  still pending). */
export function requireAdmin(req: Request): Response | null {
  const s = resolveSession(req);
  if (!s) {
    return jsonError("sign in required — staff sign in at /login", 401);
  }
  if (s.mustChangePassword) {
    return jsonError(
      "password change required — change your password at /login first",
      403
    );
  }
  if (s.user.role !== "admin") {
    return jsonError("admin role required", 403);
  }
  return null;
}
