import { NextResponse } from "next/server";
import { retailerShop } from "@/lib/db";
import {
  peekRetailerLinkToken,
  consumeRetailerLinkToken,
  createRetailerSessionToken,
  retailerSessionCookie,
} from "@/lib/retailer-links";

export const runtime = "nodejs";

// A signed one-time retailer link: GET /retailer/link?token=…
//
// v0.11.2, review item 2c: GET does NOT consume the link. Link
// previews and scanners fetch every URL they see, and consuming on
// GET burned the retailer's one use before they ever tapped. GET only
// peeks: a valid, unused, unexpired link renders a confirmation page
// ("Open your bills — this link works once") with a button, and the
// POST from that button is what consumes the link and opens a retailer
// session (HttpOnly cookie, bound to that shop) before redirecting to
// /retailer. An invalid, expired or already-used link gets an
// explanation page instead — never any shop data.
//
// This is a Route Handler, not a page, on purpose: only Route
// Handlers (and Server Actions) may set cookies in Next.js — a Server
// Component that calls cookies().set() throws at runtime.
// v0.11.16, review item 9: every response from this page carries
// Referrer-Policy: no-referrer. The page's URL holds a one-time
// token (?token=…), and without the header a navigation from here
// (the "/retailer" link, the form POST) would send that token-bearing
// URL as the Referer to the next page. The page itself loads no
// third-party resources at all — inline styles only, no scripts,
// fonts, images, stylesheets or external links — so there is nothing
// else for the token to leak to.
const REFERRER_POLICY = { "Referrer-Policy": "no-referrer" };

// v0.28.0: one shell for both pages — the same mark, card and left-aligned
// text as /retailer, Bangla first with the English under it, and the button
// above the small print so it is on the first screen of any phone. Styles stay
// inline for the reason above. The Bangla lines are the ones already used in
// lib/retailer-i18n.ts.
const H1 = "margin:0;font-size:1.6rem;line-height:1.35;font-weight:800";
const SUB = "margin:.15rem 0 0;font-size:1rem;font-weight:600;color:#56625b";
const P = "margin:1rem 0 0;font-size:1rem;line-height:1.6";
const SMALL = "margin:.35rem 0 0;font-size:.875rem;line-height:1.6;color:#56625b";
const PHONE_NOTE = `<div style="margin-top:1.25rem;border-top:1px solid #e1e7e3;padding-top:.75rem"><p style="${SMALL}">শুধু আপনার ফোন নম্বর দিয়ে আপনার বিল খোলে না।</p><p lang="en" style="${SMALL}">Your phone number alone never opens your bills: only the secure link your distributor sends you does.</p></div>`;
const shell = (title: string, mainAttrs: string, body: string) =>
  `<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DueMate · ${title}</title></head><body style="margin:0;background:#f4f6f5;color:#14201a;font-family:system-ui,'Hind Siliguri','Noto Sans Bengali',sans-serif"><main${mainAttrs} style="box-sizing:border-box;max-width:30rem;margin:0 auto;padding:clamp(1rem,9vh,6rem) 1rem 2rem"><p style="display:flex;align-items:center;gap:.5rem;margin:0 0 1rem;font-size:.95rem;font-weight:600;color:#136a4f"><span aria-hidden="true" style="display:grid;place-items:center;width:1.75rem;height:1.75rem;border-radius:.5rem;background:#136a4f;color:#fff;font-weight:800">D</span>DueMate · খুচরা বিক্রেতা</p><div style="border:1px solid #e1e7e3;border-radius:.75rem;background:#fff;box-shadow:0 1px 2px rgba(16,32,26,.04),0 1px 3px rgba(16,32,26,.04);padding:1.25rem">${body}</div></main></body></html>`;

function invalidLinkPage(): Response {
  // 404 with an accessible label, and NO "Retailer view" link
  // (v0.25.6, D10): that link opened /retailer on whatever retailer
  // session this browser already held — an invalid link must never
  // become a way into a shop's bills.
  const html = shell("Retailer link not found", ` aria-label="Retailer link not found"`,
    `<h1 style="${H1}">লিংকটি আর ব্যবহার করা যাবে না।</h1><p lang="en" style="${SUB}">That link doesn&apos;t work.</p>` +
    `<p style="${P}"><b>পরিবেশকের কাছ থেকে নতুন লিংক নিন।</b> প্রতিটি লিংক একবারই কাজ করে এবং ২৪ ঘণ্টা থাকে।</p>` +
    `<p lang="en" style="${SMALL}">This retailer link is invalid, has expired, or has already been used — each link works exactly once and lasts 24 hours. Ask your distributor for a new link and open it again.</p>` + PHONE_NOTE);
  return new Response(html, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", ...REFERRER_POLICY } });
}

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  // Peek only — this GET must leave the token usable, however many
  // times a preview or scanner fetches it.
  const shopId = token ? await peekRetailerLinkToken(token) : null;
  if (shopId === null) return invalidLinkPage();
  // Name the shop on the confirmation page (v0.23.8 live test: a
  // retailer view opened a different shop than expected and nothing
  // said whose bills these were before the tap).
  const shopRow = await retailerShop(shopId).catch(() => undefined);
  const shopName = shopRow ? shopRow.name.replace(/[<>&"]/g, "") : "";
  const action = `/retailer/link?token=${encodeURIComponent(token)}`;
  const html = shell("Retailer link", "",
    `<h1 style="${H1}">আপনার বিল খুলুন।</h1><p lang="en" style="${SUB}">Open your bills — this link works once.</p>` +
    (shopName ? `<p style="${P}"><span lang="en">Bills for</span> <b>${shopName}</b></p>` : "") +
    `<form method="post" action="${action}" style="margin:1.25rem 0 1.5rem"><button type="submit" style="width:100%;min-height:3.5rem;background:#136a4f;color:#fff;border:0;border-radius:.6rem;padding:.75rem 1rem;font:700 1.05rem system-ui,sans-serif;cursor:pointer">বিল খুলুন · Open your bills</button></form>` +
    `<p style="${P}">প্রতিটি লিংক একবারই কাজ করে এবং ২৪ ঘণ্টা থাকে।</p>` +
    `<p lang="en" style="${SMALL}">The link works once and lasts 24 hours — after you open it, ask your distributor for a new link if you need one again.</p>` + PHONE_NOTE);
  return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...REFERRER_POLICY } });
}

export async function POST(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  // The retailer's tap: this is the one consumption. Two simultaneous
  // taps still consume exactly once — consumeRetailerLinkToken's
  // conditional UPDATE is the single-use proof.
  const shopId = token ? await consumeRetailerLinkToken(token) : null;
  if (shopId === null) return invalidLinkPage();
  const sessionToken = await createRetailerSessionToken(shopId);
  // Relative Location (v0.22.5): behind a proxy req.url is the internal
  // host, so an absolute redirect sent retailers to localhost after the
  // one-time token was already consumed.
  return new NextResponse(null, {
    status: 303,
    headers: {
      Location: "/retailer",
      "Referrer-Policy": "no-referrer",
      "Set-Cookie": retailerSessionCookie(sessionToken),
    },
  });
}
