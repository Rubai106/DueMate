import { srMayCall } from "./roles.ts";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  getUserById,
  getSessionByTokenHash,
  deleteSession,
  anyUsersExist,
  type UserRow,
} from "./db.ts";

// Staff accounts (v0.10.0, item C): every staff member signs in with
// their own username + password — the old shared DUEMATE_STAFF_PIN is
// gone. Passwords are scrypt hashes (random 16-byte salt, stored as
// `saltHex:hashHex`); sessions live 8 hours and the browser cookie holds
// only the raw random token, never a password — the sessions table holds
// only its SHA-256. No password or default is hardcoded here; the first
// admin is created only from DUEMATE_ADMIN_PASSWORD at seed time (see
// lib/admin-bootstrap.mjs) — there is no default password.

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
  // v0.11.16, tenant isolation (review P0): the ONE distributor this
  // account belongs to. Every staff-facing read must scope to it — see
  // listShops/listInvoices/listPromises in lib/db.ts. The admin is
  // scoped like any staff account (no global view). Rows written
  // before the column existed read as distributor 1.
  distributorId: number;
  // v0.21.0, self-serve registration: platform-wide powers (the
  // workspace list, approve, suspend) sit behind this flag. A
  // self-registered workspace owner is an 'admin' of their own
  // distributor only and never carries it — only the deployer's
  // pre-existing admins (migration 0011) and the bootstrap admin do.
  isPlatformAdmin: boolean;
}

interface ResolvedSession {
  user: UserRow;
  mustChangePassword: boolean;
}

/** Resolve the request's session cookie to its user, or null. An expired
 *  session is deleted on sight; a disabled account has no session. */
async function resolveSession(req: Request): Promise<ResolvedSession | null> {
  const token = cookieToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const session = await getSessionByTokenHash(tokenHash);
  if (!session) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await deleteSession(tokenHash);
    return null;
  }
  const user = await getUserById(session.user_id);
  if (!user || user.active !== 1) return null;
  return { user, mustChangePassword: user.password_changed_at === null };
}

/** SHA-256 of the request's session token — the per-session key for
 *  rate limiting (lib/ai-rate-limit.ts). The raw token is never
 *  stored or used as a key; null when the request carries no session
 *  cookie. */
export function sessionKeyForRequest(req: Request): string | null {
  const token = cookieToken(req);
  return token ? hashToken(token) : null;
}

/** The logged-in user, or null. Safe for pages and /api/auth/me. */
export async function getSessionUser(req: Request): Promise<SessionUser | null> {
  const s = await resolveSession(req);
  return s && sessionUser(s.user);
}

const sessionUser = (user: UserRow): SessionUser => ({
  id: user.id,
  username: user.username,
  role: user.role,
  distributorId: user.distributor_id ?? 1,
  isPlatformAdmin: user.is_platform_admin === 1,
});

/** Like requireStaff, but returns the resolved session user when the
 *  guard passes, so a route can scope its reads to the user's
 *  distributor without resolving the session twice. Returns the
 *  401/403 Response when the guard fails — the route returns it
 *  directly, exactly like requireStaff's result. */
export async function requireStaffUser(req: Request): Promise<SessionUser | Response> {
  const s = await resolveSession(req);
  return staffRefusal(req, s) ?? sessionUser(s!.user);
}

/** Like requireAdmin, but returns the resolved session user when the
 *  guard passes (the admin is scoped to their distributor like any
 *  staff account — see SessionUser). */
export async function requireAdminUser(req: Request): Promise<SessionUser | Response> {
  const s = await resolveSession(req);
  return adminRefusal(s) ?? sessionUser(s!.user);
}

/** The /api/auth/me payload (also served by /api/auth/status).
 *  usersExist tells the login page whether any staff account exists
 *  at all — when false, /login explains that no administrator exists
 *  yet and the deployer must set DUEMATE_ADMIN_PASSWORD and re-seed
 *  (v0.11.0, Phase 1 item 1c). It reveals only that count's
 *  existence, never who the users are. */
export async function getMePayload(req: Request): Promise<{
  loggedIn: boolean;
  userId?: number;
  username?: string;
  role?: string;
  distributorId?: number;
  isPlatformAdmin?: boolean;
  mustChangePassword?: boolean;
  usersExist: boolean;
}> {
  const usersExist = await anyUsersExist();
  const s = await resolveSession(req);
  if (!s) return { loggedIn: false, usersExist };
  return {
    loggedIn: true,
    userId: s.user.id,
    username: s.user.username,
    role: s.user.role,
    distributorId: s.user.distributor_id ?? 1,
    isPlatformAdmin: s.user.is_platform_admin === 1,
    mustChangePassword: s.mustChangePassword,
    usersExist,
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
export async function requireStaff(req: Request): Promise<Response | null> {
  return staffRefusal(req, await resolveSession(req));
}

function staffRefusal(req: Request, s: ResolvedSession | null): Response | null {
  if (!s) {
    return jsonError("sign in required — staff sign in at /login", 401);
  }
  if (s.mustChangePassword) {
    return jsonError(
      "password change required — change your password at /login first",
      403
    );
  }
  // v0.22.0: an SR sees only the shops on their routes. Rather than trust
  // every staff route to filter, the SR role is refused by EVERY staff API
  // except /api/auth/* and the shop-scoped /api/sr/* (lib/roles.ts). New
  // staff routes are therefore closed to SRs by default.
  if (s.user.role === "sr" && !srMayCall(new URL(req.url).pathname)) {
    return jsonError("SR accounts use the field workspace at /sr", 403);
  }
  return null;
}

/** Like requireStaff, plus the user must be an admin. 401 when not
 *  signed in, 403 when signed in as staff (or when a password change is
 *  still pending). */
export async function requireAdmin(req: Request): Promise<Response | null> {
  return adminRefusal(await resolveSession(req));
}

function adminRefusal(s: ResolvedSession | null): Response | null {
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

/** Platform admin only (v0.21.0): the deployer's own account(s),
 *  flagged is_platform_admin. A workspace owner — admin of their own
 *  distributor — is refused here exactly like staff: platform powers
 *  (workspace list, approve, suspend) never come with a self-serve
 *  signup. */
export async function requirePlatformAdmin(req: Request): Promise<Response | null> {
  const user = await requirePlatformAdminUser(req);
  return user instanceof Response ? user : null;
}

/** Like requirePlatformAdmin, but returns the resolved session user
 *  when the guard passes. */
export async function requirePlatformAdminUser(req: Request): Promise<SessionUser | Response> {
  const user = await requireAdminUser(req);
  if (user instanceof Response) return user;
  return user.isPlatformAdmin ? user : jsonError("platform admin required", 403);
}
