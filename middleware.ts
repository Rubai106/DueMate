// CSRF token issuance (v0.19.0, item E10 — F-11) and CSP nonce
// (v0.21.3, R4).
//
// CSRF: the middleware sets the double-submit token cookie on every
// page and API response that does not already carry a well-formed one,
// so the token is in the browser before any page can POST — including
// the login page (whose POST is protected even though no session
// exists yet) and the retailer link landing (whose session is created
// by a redirect, not by a login form). The token is NOT rotated on
// every response: a fresh token per response would invalidate a form
// the user already has open. It is only minted when missing or
// malformed. The cookie is readable by JavaScript by design (see
// lib/csrf.ts) and is SameSite=Lax, Path=/, Secure in production.
//
// CSP: a fresh nonce per request is put on the request headers
// (x-nonce, and inside the Content-Security-Policy value, which is how
// Next.js finds it and stamps it onto its inline bootstrap scripts)
// and the same policy is sent on the response. script-src is strict
// ('self' + nonce + 'strict-dynamic', no 'unsafe-inline'); see
// lib/csp.ts for the full policy and its reasoning. A per-request
// nonce means pages render per request — the four pages that were
// static (login, register, terms, privacy) are force-dynamic for
// exactly this reason; everything else already was.
import { NextResponse } from "next/server";
import { CSRF_COOKIE } from "./lib/csrf-constants";
import { newCsrfToken } from "./lib/csrf-token";
import { contentSecurityPolicy, newCspNonce } from "./lib/csp";

export function middleware(req: Request): Response {
  const pathname = new URL(req.url).pathname;
  const nonce = newCspNonce();
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === "development");
  if (["/api/call/outbound", "/api/calls/auto/tick"].includes(pathname) && (process.env.DUEMATE_ALLOW_REAL_DISPATCH!=="true" || process.env.DUEMATE_DEMO_DATASET==="true")) {
    const denied = NextResponse.json({ error: "Physical dispatch is disabled on this release" }, { status: 403 });
    denied.headers.set("Content-Security-Policy", csp);
    return denied;
  }
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  const cookie = req.headers.get("cookie") ?? "";
  const existing = cookie
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(CSRF_COOKIE + "="))
    ?.slice(CSRF_COOKIE.length + 1);
  if (!existing || !/^[a-f0-9]{64}$/.test(existing)) {
    // Set-Cookie via the response-cookies API so Next applies it to
    // the response that is actually sent (including redirects).
    res.cookies.set(CSRF_COOKIE, newCsrfToken(), {
      path: "/",
      sameSite: "lax",
      maxAge: 8 * 60 * 60,
      ...(process.env.NODE_ENV === "production" ? { secure: true } : {}),
    });
  }
  return res;
}

// Static assets never POST, so they never need a token.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
