import { NextResponse } from "next/server";
import { getUserByUsername, createSession } from "@/lib/db";
import {
  verifyPassword,
  newSessionToken,
  hashToken,
  sessionCookie,
  SESSION_TTL_MS,
} from "@/lib/auth";

export const runtime = "nodejs";

// Staff sign-in: POST { username, password }. Unknown user, wrong
// password and disabled account all answer the same generic 401 — the
// response never says which half was wrong. On success sets an HttpOnly
// session cookie (8 hours) and reports whether the user must change
// their password first (password_changed_at is NULL until they do).
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const username = String(body?.username ?? "").trim();
  const password = String(body?.password ?? "");
  const generic = NextResponse.json(
    { error: "invalid username or password" },
    { status: 401 }
  );
  if (!username || !password) return generic;
  const user = getUserByUsername(username);
  if (!user || user.active !== 1) return generic;
  if (!verifyPassword(password, user.password_hash)) return generic;
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  createSession(user.id, hashToken(token), expiresAt);
  const res = NextResponse.json({
    username: user.username,
    role: user.role,
    mustChangePassword: user.password_changed_at === null,
  });
  res.headers.set("Set-Cookie", sessionCookie(token));
  return res;
}
