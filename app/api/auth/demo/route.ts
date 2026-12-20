import { NextResponse } from "next/server";
import {
  getUserByUsername,
  createSession,
  demoEntryAvailable,
} from "@/lib/db";
import {
  newSessionToken,
  hashToken,
  sessionCookie,
  SESSION_TTL_MS,
} from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Demo entry (v0.12.1, post-§16 owner-approved batch, audit J-P0-02):
// a judge with no credentials reaches the product from /login in one
// tap — no password typed on stage.
//
// GET answers whether the demo entry is offered on this deploy.
// POST signs in the demo account demo-staff-d1 with no password. BOTH
// re-check the server-side gate (demoEntryAvailable: the demo seed
// flag is on AND the demo account is active AND distributor 1's data
// is exactly the demo seed). A real production deploy fails the gate,
// so the entry never appears there and a POSTed demo sign-in is
// refused with a generic 404 — the response never says which half of
// the gate failed. The demo account is staff-role, seeded-demo only;
// its password_changed_at is set at seed, so no forced-change loop.
export async function GET() {
  return NextResponse.json(await demoEntryAvailable());
}

export async function POST(req: Request) {
  // CSRF (v0.19.0, F-11): one-tap demo sign-in mints a session, so it
  // is protected like login — the token cookie is set by the middleware
  // on the login page load.
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const gate = await demoEntryAvailable();
  if (!gate.available) {
    return NextResponse.json({ error: "sample workspace unavailable" }, { status: 404 });
  }
  const user = await getUserByUsername("demo-staff-d1");
  if (!user || user.active !== 1) {
    return NextResponse.json({ error: "sample workspace unavailable" }, { status: 404 });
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
