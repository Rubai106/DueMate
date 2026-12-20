import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { retailerShop, setShopWeeklyCap } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { shopWorkspace } from "@/lib/db";

export const runtime = "nodejs";

// The retailer's own weekly Promise Lock cap (v0.11.8, gap 2). The cap
// used to be set by staff when the shop was created and never changed
// by the person it actually binds — the retailer. Now the retailer
// sets it from their own one-time-link session: identity is the
// session's shop, so the route can only ever touch the caller's own
// shop (there is no shopId in the body to tamper with). The cap is
// whole taka, more than ৳0 — the same rule staff use at shop creation
// (no invented upper bound). The promise lock reads shops.weekly_cap
// live, so the new cap applies to the very next promise.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkWs = await shopWorkspace(retailer.shopId);
  const bkGate = bkWs ? await bookkeepingGate(bkWs.distributor_id) : { ok: false, status: 404, error: "shop not found" };
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const weeklyCap = parseTakaInput(body?.weeklyCap);
  if (typeof body?.weeklyCap !== "number" || !Number.isInteger(weeklyCap) || weeklyCap <= 0 || weeklyCap > 2147483647) {
    return NextResponse.json(
      { error: "The weekly limit must be a whole number of taka, more than ৳0." },
      { status: 400 }
    );
  }
  const shop = await retailerShop(retailer.shopId);
  if (!shop) return NextResponse.json({ error: "shop not found" }, { status: 404 });
  const cap = weeklyCap;
  try {
    await setShopWeeklyCap(shop.id, cap);
  } catch (e) {
    // e.g. cap below this week's already-committed promises.
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "The weekly limit could not be changed." },
      { status: 400 }
    );
  }
  return NextResponse.json({
    shopId: shop.id,
    weeklyCap: cap,
    message: `Your weekly promise cap is now ${formatTaka(cap)}. Existing commitments are preserved.`,
  });
}
