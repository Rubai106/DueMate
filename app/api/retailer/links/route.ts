import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { listShops } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { mintRetailerLink, retailerLinkSecretIsConfigured } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { requestAppBaseUrl } from "@/lib/urls";
import { evaluateCollectionPolicy } from "@/lib/intelligence-db";
import { recordFunnelEventSafe } from "@/lib/funnel";
import { retailerLinkGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Staff-only: mint a signed one-time retailer link for a shop.
// POST { shopId } -> { link, expiresAt, shopId, shopName }.
// The link is HMAC-signed, expires after 24 hours, and works exactly
// once — opening it consumes it and opens a retailer session for that
// shop (see /retailer/link). Share it with the retailer over whatever
// channel you already use (SMS, WhatsApp, in person); the link itself
// carries no phone number and no shop data beyond the signed token.
// When RETAILER_LINK_SECRET is unset the response says so plainly:
// the dev fallback secret is in use and links die on restart.
//
// v0.11.16, tenant isolation (review P0): the shop must belong to the
// caller's distributor — minting a link for another distributor's
// shop would open that shop's bills to whoever holds the link, so it
// answers 404, the same as a missing shop.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId) ?? 0;
  if (!shopId) {
    return NextResponse.json({ error: "Choose the shop to make a link for." }, { status: 400 });
  }
  const shop = (await listShops(session.distributorId)).find((s) => s.id === shopId);
  if (!shop) return NextResponse.json({ error: "That shop was not found in your workspace." }, { status: 404 });
  const planGate = await retailerLinkGate(session.distributorId);
  if (!planGate.ok) return NextResponse.json({ error: planGate.error }, { status: planGate.status });
  // Central collection policy: no link minting around a dispute,
  // no-contact, human-review, quiet-hours or frequency hold. The
  // decision (allowed or blocked) is recorded in contact_events.
  const policy = await evaluateCollectionPolicy({
    distributorId: session.distributorId, shopId, actor: `staff:${session.username}`, channel: "retailer_link",
  });
  if (!policy.allowed) {
    return NextResponse.json({ error: policy.reason, policy }, { status: 409 });
  }
  const { token, expiresAt } = await mintRetailerLink(shopId);
  await recordFunnelEventSafe(session.distributorId, "first_retailer_link");
  const origin = requestAppBaseUrl(req);
  return NextResponse.json({
    shopId: shop.id,
    shopName: shop.name,
    link: `${origin}/retailer/link?token=${token}`,
    expiresAt,
    singleUse: true,
    secretConfigured: retailerLinkSecretIsConfigured(),
    policy,
  });
}
