import { NextResponse } from "next/server";
import { listShops } from "@/lib/db";
import { requireStaff } from "@/lib/auth";
import { mintRetailerLink, retailerLinkSecretIsConfigured } from "@/lib/retailer-links";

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
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const shopId = Number(body?.shopId);
  if (!shopId) {
    return NextResponse.json({ error: "shopId is required" }, { status: 400 });
  }
  const shop = listShops().find((s) => s.id === shopId);
  if (!shop) return NextResponse.json({ error: "shop not found" }, { status: 404 });
  const { token, expiresAt } = mintRetailerLink(shopId);
  const origin = new URL(req.url).origin;
  return NextResponse.json({
    shopId: shop.id,
    shopName: shop.name,
    link: `${origin}/retailer/link?token=${token}`,
    expiresAt,
    singleUse: true,
    secretConfigured: retailerLinkSecretIsConfigured(),
  });
}
