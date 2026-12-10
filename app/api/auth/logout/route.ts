import { NextResponse } from "next/server";
import { deleteSession } from "@/lib/db";
import { SESSION_COOKIE, clearSessionCookie, hashToken } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Sign out: delete this browser's session and clear the cookie.
// CSRF (v0.19.0, F-11): signing the victim out is a state change, so
// logout is protected like any other POST — the token cookie is set by
// the middleware on every page load.
export async function POST(req: Request) {
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const cookie = req.headers.get("cookie") ?? "";
  const token = cookie
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(SESSION_COOKIE + "="))
    ?.slice(SESSION_COOKIE.length + 1);
  if (token) await deleteSession(hashToken(token));
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", clearSessionCookie());
  return res;
}
