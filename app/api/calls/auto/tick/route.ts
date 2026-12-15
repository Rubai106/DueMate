import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { runAutoCallTick, previewAutoCallTick, tickTokenValid, tickSecret } from "@/lib/auto-call";
import { deliverDueWebhooks, webhookDeliveryCounts } from "@/lib/webhook-sender";

export const runtime = "nodejs";

// The calling server's trigger (v0.11.14): one tick picks the due
// invoices and dials them. Two ways to call it:
//
//  - A signed-in staff member (the admin "Run now" button).
//  - An external free ping (cron-job.org / UptimeRobot) with the
//    tick token every 15 minutes. Render's free tier sleeps after
//    ~15 minutes idle, so no in-app timer can be trusted to wake it
//    — the ping both wakes the instance and runs the tick. This is
//    the real mechanism; there is no setInterval pretending otherwise.
//
// AUTH, v0.11.16 — the HEADER is the documented method
// (x-auto-call-secret), and it WINS when both are sent: a good header
// is never defeated by a stale query token, and a wrong header is a
// 403 even when a query token is also present.
//
// ?token= is KEPT, not removed, and that is deliberate: the two
// documented ping services are not equal. cron-job.org (free) can
// send custom headers, but UptimeRobot's free plan cannot — custom
// headers are a paid (Solo+) feature there — so dropping the query
// token would break the documented free UptimeRobot setup and force
// a paid plan. The cost is stated plainly instead of hidden: a token
// in the query string can appear in access logs (Render logs request
// URLs), while a header never does. Prefer the header; use the query
// token only when the ping service cannot send headers, and rotate
// the secret if a log ever leaks it.
//
// A supplied but wrong token is a 403; no token and no session is a
// 401. When AUTO_CALL_TICK_SECRET is unset, token auth is unavailable
// (fail closed) and only a staff session works.
//
// v0.11.16, tenant isolation (review P0): the return value says HOW
// the caller got in. A secret/token caller is the server worker —
// the tick dials for all distributors. A staff session caller gets
// their distributor id back, and the tick below dials only that
// distributor's due invoices (and reports only those attempts).
//
// v0.19.0, CSRF (F-11): `viaSecret` says whether the caller arrived
// with the external ping secret/token. Only a session caller is a
// browser, so only that path needs a CSRF token — the external ping
// cannot carry one, and its secret IS its authentication.
async function tickAuth(req: Request): Promise<{ distributorId?: number; viaSecret: boolean } | Response> {
  const header = req.headers.get("x-auto-call-secret") ?? "";
  if (header) {
    const secret = tickSecret();
    if (secret && header === secret) return { viaSecret: true };
    return NextResponse.json({ error: "bad auto-call tick token" }, { status: 403 });
  }
  // No header: the ?token= fallback (kept for UptimeRobot free —
  // see above), then the staff session.
  if (tickTokenValid(req)) return { viaSecret: true };
  const supplied = new URL(req.url).searchParams.get("token");
  if (supplied) {
    return NextResponse.json({ error: "bad auto-call tick token" }, { status: 403 });
  }
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return { distributorId: session.distributorId, viaSecret: false };
}

async function tick(req: Request) {
  const auth = await tickAuth(req);
  if (auth instanceof Response) return auth;
  // Batch 2, v0.13.0, audit J-P0-04: ?dryRun=1 is the preview — exactly
  // what a tick would dial and why the rest are skipped — with the same
  // auth as a real tick, and recording nothing: no reservations, no
  // call rows, no dials. The staff "Run now" button uses the real tick
  // below; the preview is for checking before spending the day's slot.
  if (new URL(req.url).searchParams.get("dryRun") === "1") {
    const preview = await previewAutoCallTick(new Date(), auth.distributorId);
    return NextResponse.json({ dryRun: true, ...preview, tickSecretConfigured: Boolean(tickSecret()) });
  }
  // CSRF (v0.19.0, F-11): a real tick dials calls, so a
  // session-authenticated tick needs a token — including the GET
  // form, because a GET tick without ?dryRun=1 dials. The external
  // ping (viaSecret) is exempt: it authenticates with its own secret
  // and cannot carry a browser token.
  if (!auth.viaSecret) {
    const csrf = requireCsrf(req);
    if (csrf) return csrf;
  }
  if (!tickSecret() && !tickTokenValid(req)) {
    // Staff session got us in, but there is no token configured for
    // the external ping — say so plainly in the response so the
    // deployer knows the automatic trigger is not set up yet.
    const result = await runAutoCallTick(new Date(), undefined, auth.distributorId);
    const webhooks = await deliverDueWebhooks({ distributorId: auth.distributorId }).catch(() => null);
    return NextResponse.json({
      ...result, webhooks, webhookBacklog: await webhookDeliveryCounts(auth.distributorId).catch(() => null),
      tickSecretConfigured: false,
      note: "AUTO_CALL_TICK_SECRET is not set — the external ping cannot authenticate. Set it (DEPLOY.md) for automatic ticks.",
    });
  }
  const result = await runAutoCallTick(new Date(), undefined, auth.distributorId);
  // Webhook retries ride the same external ping that wakes the free
  // instance (Render cron is paid; no in-app timer survives sleep).
  const webhooks = await deliverDueWebhooks({ distributorId: auth.distributorId }).catch(() => null);
  return NextResponse.json({ ...result, tickSecretConfigured: true, webhooks, webhookBacklog: await webhookDeliveryCounts(auth.distributorId).catch(() => null) });
}

export async function GET(req: Request) {
  return tick(req);
}

export async function POST(req: Request) {
  return tick(req);
}
