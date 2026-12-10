import { NextResponse } from "next/server";
import { listShops, setShopWeeklyCap } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// The retailer's own weekly Promise Lock cap (v0.11.8, gap 2). The cap
// used to be set by staff when the shop was created and never changed
// by the person it actually binds — the retailer. Now the retailer
// sets it from their own one-time-link session: identity is the
// session's shop, so the route can only ever touch the caller's own
// shop (there is no shopId in the body to tamper with). The cap is
// whole taka, non-negative — the same rule staff use at shop creation
// (no invented upper bound). The promise lock reads shops.weekly_cap
// live, so the new cap applies to the very next promise.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const weeklyCap = Number(body?.weeklyCap);
  if (!Number.isFinite(weeklyCap) || weeklyCap < 0) {
    return NextResponse.json(
      { error: "weeklyCap must be a non-negative number" },
      { status: 400 }
    );
  }
  const shop = (await listShops()).find((s) => s.id === retailer.shopId);
  if (!shop) return NextResponse.json({ error: "shop not found" }, { status: 404 });
  const cap = Math.floor(weeklyCap);
  await setShopWeeklyCap(shop.id, cap);
  return NextResponse.json({
    shopId: shop.id,
    weeklyCap: cap,
    message: `Your weekly promise cap is now ${formatTaka(cap)}. Promises in any one week cannot total more than this.`,
  });
}
