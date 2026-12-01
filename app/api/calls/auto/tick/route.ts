import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import { runAutoCallTick, tickTokenValid, tickSecret } from "@/lib/auto-call";

export const runtime = "nodejs";

// The calling server's trigger (v0.11.14): one tick picks the due
// invoices and dials them. Two ways to call it, both deliberate:
//
//  - An external free ping (cron-job.org / UptimeRobot) with the
//    tick token: GET /api/calls/auto/tick?token=<AUTO_CALL_TICK_SECRET>
//    every 15 minutes. Render's free tier sleeps after ~15 minutes
//    idle, so no in-app timer can be trusted to wake it — the ping
//    both wakes the instance and runs the tick. This is the real
//    mechanism; there is no setInterval pretending otherwise.
//  - A signed-in staff member (the admin "Run now" button).
//
// A supplied but wrong token is a 403; no token and no session is a
// 401. When AUTO_CALL_TICK_SECRET is unset, token auth is unavailable
// (fail closed) and only a staff session works.
function tickAuth(req: Request): Response | null {
  if (tickTokenValid(req)) return null;
  const url = new URL(req.url);
  const supplied = url.searchParams.get("token") ?? req.headers.get("x-auto-call-secret");
  if (supplied) {
    return NextResponse.json({ error: "bad auto-call tick token" }, { status: 403 });
  }
  return requireStaff(req);
}

async function tick(req: Request) {
  const auth = tickAuth(req);
  if (auth) return auth;
  if (!tickSecret() && !tickTokenValid(req)) {
    // Staff session got us in, but there is no token configured for
    // the external ping — say so plainly in the response so the
    // deployer knows the automatic trigger is not set up yet.
    const result = await runAutoCallTick();
    return NextResponse.json({
      ...result,
      tickSecretConfigured: false,
      note: "AUTO_CALL_TICK_SECRET is not set — the external ping cannot authenticate. Set it (DEPLOY.md) for automatic ticks.",
    });
  }
  const result = await runAutoCallTick();
  return NextResponse.json({ ...result, tickSecretConfigured: true });
}

export async function GET(req: Request) {
  return tick(req);
}

export async function POST(req: Request) {
  return tick(req);
}
