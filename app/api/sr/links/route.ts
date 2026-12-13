import { NextResponse } from "next/server";
import { mintRetailerLink, retailerLinkSecretIsConfigured } from "@/lib/retailer-links";
import { notYourShop, requireSr } from "@/lib/sr";
import { requireCsrf } from "@/lib/csrf";
import { positiveInt } from "@/lib/api-helpers";
import { requestAppBaseUrl } from "@/lib/urls";

export const runtime = "nodejs";

// v0.22.0 — an SR creates a one-time bills link for a shop on their route,
// to share through the distributor's usual channel. Optional for the
// retailer: nothing changes for a retailer who does not open it.
export async function POST(req: Request) {
  const g = await requireSr(req);
  if (g instanceof Response) return g;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId);
  if (!shopId || !g.shopIds.has(shopId)) return notYourShop();
  const { token, expiresAt } = await mintRetailerLink(shopId);
  return NextResponse.json({
    link: `${requestAppBaseUrl(req)}/retailer/link?token=${token}`,
    expiresAt,
    secretConfigured: retailerLinkSecretIsConfigured(),
  }, { status: 201 });
}
