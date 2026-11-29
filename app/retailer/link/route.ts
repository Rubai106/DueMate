import { NextResponse } from "next/server";
import {
  consumeRetailerLinkToken,
  createRetailerSessionToken,
  RETAILER_COOKIE,
  RETAILER_SESSION_TTL_MS,
} from "@/lib/retailer-links";

export const runtime = "nodejs";

// Consumes a signed one-time retailer link: GET /retailer/link?token=…
// A valid link is used up on first open and opens a retailer session
// (HttpOnly cookie, bound to that shop) before redirecting to
// /retailer. An invalid, expired or already-used link gets an
// explanation page instead — never any shop data.
//
// This is a Route Handler, not a page, on purpose: only Route
// Handlers (and Server Actions) may set cookies in Next.js — a Server
// Component that calls cookies().set() throws at runtime.
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const shopId = token ? consumeRetailerLinkToken(token) : null;
  if (shopId === null) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DueMate · Retailer link</title></head><body style="background:#0b1020;color:#fff;font-family:system-ui,sans-serif;text-align:center;padding:4rem 1.25rem"><p style="font-family:monospace;font-size:11px;letter-spacing:.3em;text-transform:uppercase;color:#d4a017">DueMate · Retailer</p><h1 style="font-size:2rem;font-weight:900">That link doesn&apos;t work.</h1><div style="max-width:28rem;margin:2rem auto 0;text-align:left;border:1px solid rgba(255,255,255,.12);border-radius:1.5rem;background:rgba(255,255,255,.05);padding:1.5rem"><p style="font-size:.9rem;line-height:1.6;color:rgba(255,255,255,.7)">This retailer link is invalid, has expired, or has already been used — each link works exactly once and lasts 24 hours. Ask your distributor for a new link and open it again.</p><p style="font-size:.9rem;line-height:1.6;color:rgba(255,255,255,.7)">Your phone number alone never opens your bills: only the secure link your distributor sends you does.</p></div><p style="margin-top:2.5rem;font-family:monospace;font-size:10px;letter-spacing:.22em;text-transform:uppercase;color:rgba(255,255,255,.4)"><a href="/retailer" style="color:#d4a017">Retailer view →</a></p></body></html>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  const sessionToken = createRetailerSessionToken(shopId);
  const res = NextResponse.redirect(new URL("/retailer", req.url));
  res.cookies.set(RETAILER_COOKIE, sessionToken, {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    maxAge: RETAILER_SESSION_TTL_MS / 1000,
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
