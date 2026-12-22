import { NextResponse } from "next/server";
import {
  getUserByUsername,
  createSession,
  getWorkspace,
  isLoginLocked,
  reserveLoginAttempt,
  resetLoginFailures,
  LOGIN_LOCK_MINUTES,
} from "@/lib/db";
import {
  verifyPassword,
  newSessionToken,
  hashToken,
  sessionCookie,
  SESSION_TTL_MS,
} from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { hashPassword } from "@/lib/auth";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { canonicaliseBDPhone } from "@/lib/phones";

// v0.21.2 (final audit B9): unknown and disabled usernames take the same
// path as a wrong password — a scrypt check against a throwaway hash (same
// cost, so response time does not reveal the account) and a counted
// failure (so the 429 lock also trips for names that do not exist). Before,
// only real accounts locked, so six attempts told anyone whether a mobile
// number had a DueMate account.
const TIMING_EQUALISER_HASH = hashPassword("duemate-timing-equaliser-not-a-password");

export const runtime = "nodejs";

// Staff sign-in: POST { username, password }. Unknown user, wrong
// password and disabled account all answer the same generic 401 — the
// response never says which half was wrong. On success sets an HttpOnly
// session cookie (8 hours) and reports whether the user must change
// their password first (password_changed_at is NULL until they do).
// Brute-force protection (v0.10.1, security fix 3): 5 consecutive
// failed sign-ins lock the (username, client IP) pair for 15 minutes
// (429 while locked); a successful sign-in clears that pair's counter.
// Failures for unknown or disabled users are counted exactly like real
// ones (v0.21.2, B9), so the lock cannot be used to probe which
// accounts exist. The pair key (v0.21.3, R1) means knowing a username
// is no longer enough to lock its owner out from another address.
export async function POST(req: Request) {
  // CSRF (v0.19.0, F-11): sign-in mints a session, so a forged login
  // (login CSRF) would sign the victim in as the attacker's account.
  // The token cookie is set by the middleware on the login page load.
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  // v0.23.5: mobile usernames canonicalise (+880/880/01 spellings are
  // one account) before lookup AND lockout, so spelling variants
  // neither miss the account nor split the failure counter.
  const username = canonicaliseBDPhone(String(body?.username ?? "").trim());
  const typedUsername = String(body?.username ?? "").trim();
  const password = String(body?.password ?? "");
  const generic = NextResponse.json(
    { error: "invalid username or password" },
    { status: 401 }
  );
  const locked = NextResponse.json(
    { error: `too many failed sign-in attempts — try again in ${LOGIN_LOCK_MINUTES} minutes` },
    { status: 429 }
  );
  if (!username || !password || username.length > 120) return generic;
  const clientIp = clientIpFromHeaders(req.headers);
  if (await isLoginLocked(username, clientIp)) return locked;
  // v0.28.0 (AUTH-2): the attempt is counted before the password is
  // checked, so guesses sent in parallel cannot share one count.
  const attempt = await reserveLoginAttempt(username, clientIp);
  if (attempt.refused) return locked;
  let user = await getUserByUsername(username);
  // v0.28.0 (AUTH-7): accounts created before usernames were folded on
  // create may be stored as typed (8801…). Tried only when the canonical
  // name finds nobody; the lockout stays on the canonical name.
  if (!user && typedUsername !== username) user = await getUserByUsername(typedUsername);
  if (!user || user.active !== 1) {
    verifyPassword(password, TIMING_EQUALISER_HASH);
    return attempt.last ? locked : generic;
  }
  if (!verifyPassword(password, user.password_hash)) return attempt.last ? locked : generic;
  // The password is right: not a failed attempt, whatever the workspace
  // status says below.
  await resetLoginFailures(username, clientIp);
  // v0.21.0: a suspended workspace's users cannot sign in. Checked
  // only AFTER the password verifies, so the clear message below
  // never tells a password guesser that the account exists.
  const workspace = await getWorkspace(user.distributor_id ?? 1);
  if (workspace?.status === "suspended") {
    return NextResponse.json(
      { error: "this workspace is suspended — contact DueMate support to restore access" },
      { status: 403 }
    );
  }
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await createSession(user.id, hashToken(token), expiresAt);
  const res = NextResponse.json({
    username: user.username,
    role: user.role,
    mustChangePassword: user.password_changed_at === null,
  });
  res.headers.set("Set-Cookie", sessionCookie(token));
  return res;
}
