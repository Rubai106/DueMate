import { NextResponse } from "next/server";
import { deleteOtherSessionsForUser, getUserById, LOGIN_LOCK_MINUTES, reserveLoginAttempt, resetLoginFailures, setUserPassword } from "@/lib/db";
import { getSessionUser, hashPassword, sessionKeyForRequest, verifyPassword } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Change your own password: POST { currentPassword, newPassword }.
// The new password must be at least 8 characters. This endpoint is
// deliberately NOT behind requireStaff — a user whose password has
// never been changed must be able to reach it, and staff routes answer
// 403 until they do.
export async function POST(req: Request) {
  const session = await getSessionUser(req);
  if (!session) {
    return NextResponse.json(
      { error: "sign in required — staff sign in at /login" },
      { status: 401 }
    );
  }
  // CSRF (v0.19.0, F-11): changing the password is state-changing.
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const currentPassword = String(body?.currentPassword ?? "");
  const newPassword = String(body?.newPassword ?? "");
  if (!currentPassword || !newPassword) {
    return NextResponse.json(
      { error: "currentPassword and newPassword are required" },
      { status: 400 }
    );
  }
  if (newPassword.length < 8) {
    return NextResponse.json(
      { error: "new password must be at least 8 characters" },
      { status: 400 }
    );
  }
  const user = await getUserById(session.id);
  if (!user || user.active !== 1) {
    return NextResponse.json(
      { error: "sign in required — staff sign in at /login" },
      { status: 401 }
    );
  }
  // v0.23.5: a forced change (password never changed) must actually
  // change it — re-entering the temporary password is refused.
  if (user.password_changed_at === null && newPassword === currentPassword) {
    return NextResponse.json(
      { error: "choose a new password — it cannot be the temporary password you signed in with" },
      { status: 400 }
    );
  }
  // Guesses at an unlocked browser are limited like sign-in, on a counter
  // of their own: failing here must not lock the person out of signing in.
  // The second part keeps it apart from anything typed into the sign-in form.
  const counter = ["change:" + user.id, "change-password"] as const;
  const attempt = await reserveLoginAttempt(...counter);
  const right = !attempt.refused && verifyPassword(currentPassword, user.password_hash);
  if (!right) {
    return attempt.refused || attempt.last
      ? NextResponse.json({ error: `too many wrong passwords — try again in ${LOGIN_LOCK_MINUTES} minutes` }, { status: 429 })
      : NextResponse.json({ error: "current password is incorrect" }, { status: 401 });
  }
  await resetLoginFailures(...counter);
  await setUserPassword(user.id, hashPassword(newPassword), new Date().toISOString());
  // v0.21.2 (final audit B11): every other session of this user ends now;
  // the session that changed the password stays signed in.
  await deleteOtherSessionsForUser(user.id, sessionKeyForRequest(req));
  return NextResponse.json({ ok: true });
}
