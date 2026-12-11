// CSRF protection (v0.19.0, item E10 — F-11, implemented; it was
// DEFERRED in v0.17.0 because it touches every API route and client,
// and the deferral was pinned by tests/csrf-deferred-0170.test.ts,
// which now pins the implemented state instead).
//
// DESIGN — double-submit cookie, not a synchronizer token. This app's
// auth is cookie-based with TWO different session cookies (staff
// `duemate_session` in lib/auth.ts, retailer `duemate_retailer` in
// lib/retailer-links.ts), and sessions are stored hashed server-side.
// A synchronizer token would need new per-session server state for
// both session types; double-submit needs none: the token is a random
// value the browser sends twice — once as a cookie (set by the
// middleware on every response, so it is there before any page can
// POST) and once as the `x-csrf-token` header (lib/csrf-client.ts
// reads the cookie and attaches the header). The server compares the
// two in constant time. A cross-site page cannot read this site's
// cookie (same-origin policy) and cannot set the custom header on a
// cross-site request, so a forged request cannot present a matching
// pair — even though SameSite=Lax is the first line of defence, the
// token closes the gap it leaves (same-site navigations and any
// browser that does not enforce Lax).
//
// The token cookie is deliberately NOT HttpOnly — the browser's own
// JavaScript must read it. That is safe here: the value is not a
// secret on its own (it is only meaningful beside the header, and
// only the same origin can read it), and it is never a session token.
// It is SameSite=Lax, Path=/, and Secure in production, with an 8h
// lifetime matching the staff session.
//
// WHAT IS PROTECTED: every browser-initiated state-changing API route
// (POST/PATCH behind a staff or retailer session, plus the session-less
// login/demo/logout/change-password POSTs, which the middleware-issued
// token covers). Each route calls requireCsrf(req) AFTER its auth
// guard, so a missing session still answers 401 and a missing/bad
// token answers 403.
// WHAT IS NOT: external webhooks whose caller is not the browser —
// the Twilio TwiML/status/media-TwiML webhooks (their own HMAC
// signature, lib/twilio.ts), the bKash callback GET/POST (execute +
// query verification, lib/bkash-verify.ts), and the auto-call tick when
// it arrives with the external ping secret (lib/auto-call.ts). The
// tick's staff-session path IS protected. All GET routes are reads and
// need no token — except the tick's dial path, which is protected when
// session-authenticated because a GET tick without ?dryRun=1 dials.
// See tests/csrf-0190.test.ts for the proof of both sides.
//
// The webhook exemption lives HERE, in this layer, as a path-based
// skip (CSRF_EXEMPT_PATHS below): requireCsrf() itself returns null
// for those paths, so no webhook route file is ever edited for CSRF
// and a token can never accidentally be demanded of Twilio or bKash.
// The tick's secret path is exempt by a different mechanism — the
// route only calls requireCsrf for session callers, never for secret
// callers — because the same path serves both the browser and the
// external ping.

import { timingSafeEqual } from "node:crypto";
import { CSRF_COOKIE, CSRF_HEADER } from "./csrf-constants.ts";

export { CSRF_COOKIE, CSRF_HEADER } from "./csrf-constants.ts";
export { newCsrfToken } from "./csrf-token.ts";

/** Token lifetime: 8 hours, matching the staff session. */
export const CSRF_TTL_MS = 8 * 60 * 60 * 1000;

/** Paths that never require a CSRF token, enforced inside this layer
 *  (requireCsrf returns null for them — see below). These are the
 *  external webhooks whose caller is not the browser, so no token
 *  exists to check; each keeps its own verification instead:
 *  - /api/call/twiml, /api/call/status, /api/call/media-twiml —
 *    Twilio, HMAC signature (lib/twilio.ts). Do NOT add a token
 *    check to those route files; the real-phone path stays the
 *    gateway phone proof-of-concept, not any provider.
 *  - /api/payments/bkash/callback — bKash, execute + query
 *    verification (lib/bkash-verify.ts).
 *  Anything not listed here that changes state needs a token. */
export const CSRF_EXEMPT_PATHS = [
  "/api/call/twiml",
  "/api/call/status",
  "/api/call/media-twiml",
  "/api/payments/bkash/callback",
] as const;

/** True when the request's path is one of the exempt webhook paths. */
export function isCsrfExemptPath(pathname: string): boolean {
  return (CSRF_EXEMPT_PATHS as readonly string[]).includes(pathname);
}

function isWellFormedToken(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

/** The Set-Cookie value for a token. NOT HttpOnly — see the header
 *  comment: the browser's JavaScript must read it. */
export function csrfCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${CSRF_COOKIE}=${token}; Path=/; SameSite=Lax; Max-Age=${CSRF_TTL_MS / 1000}${secure}`;
}

function cookieToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  return (
    cookie
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(CSRF_COOKIE + "="))
      ?.slice(CSRF_COOKIE.length + 1) ?? null
  );
}

function headerToken(req: Request): string | null {
  const value = req.headers.get(CSRF_HEADER);
  return value ? value.trim() : null;
}

function tokensEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

/** The Origin check: when the browser sends an Origin (it does on
 *  POST fetches), it must be this site — a forged cross-site Origin
 *  is refused even before the token pair is compared. Requests with
 *  no Origin (curl, non-browser callers) skip this check; the token
 *  pair still has to match. */
function originMatches(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  let requestHost: string;
  try {
    originHost = new URL(origin).host;
    requestHost = req.headers.get("host") || new URL(req.url).host;
  } catch {
    return false;
  }
  return originHost === requestHost;
}

/** True when the request carries a valid CSRF pair: a well-formed
 *  token in the cookie AND the same token in the header, plus a
 *  matching Origin when one is present. */
export function csrfValid(req: Request): boolean {
  const cookie = cookieToken(req);
  const header = headerToken(req);
  if (!cookie || !header) return false;
  if (!isWellFormedToken(cookie) || !isWellFormedToken(header)) return false;
  if (!tokensEqual(cookie, header)) return false;
  return originMatches(req);
}

/** The 403 answer for a missing or invalid token — one place, so the
 *  missing-request guard below returns exactly the same refusal. */
function csrfRefused(): Response {
  return new Response(
    JSON.stringify({ error: "missing or invalid CSRF token — reload the page and try again" }),
    { status: 403, headers: { "Content-Type": "application/json" } }
  );
}

/** Returns null when the request's CSRF pair is valid, otherwise a
 *  403 Response the route should return directly. Call AFTER the
 *  route's auth guard, so unauthenticated requests still answer 401.
 *  Exempt webhook paths (CSRF_EXEMPT_PATHS) always pass here — their
 *  own verification is the route's job, not this function's.
 *  A missing/null request is refused with 403, never a throw: a route
 *  handler must never answer 500 on a malformed request (v0.19.0
 *  fix — the demo-entry tests called the demo route with no request
 *  at all and got a TypeError reading `headers` instead of a refusal;
 *  pinned by tests/csrf-0190.test.ts). */
export function requireCsrf(req: Request | null | undefined): Response | null {
  if (!req) return csrfRefused();
  let pathname = "";
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    pathname = "";
  }
  if (pathname && isCsrfExemptPath(pathname)) return null;
  if (csrfValid(req)) return null;
  return csrfRefused();
}
