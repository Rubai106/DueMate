import { NextResponse } from "next/server";
import { listShops, getShopRule, setShopRule } from "@/lib/db";
import { parseDeliveryRule } from "@/lib/rules";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Read or set one shop's Two-Way Promise delivery rule. Values are clamped
// by parseDeliveryRule: shiftPerLateDay 0–3, maxShiftDays 0–14.
export async function GET(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const shopId = Number(new URL(req.url).searchParams.get("shopId"));
  if (!shopId) return NextResponse.json({ error: "shopId is required" }, { status: 400 });
  if (!listShops().some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  return NextResponse.json({ shopId, rule: getShopRule(shopId) });
}

export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const shopId = Number(body?.shopId);
  if (!shopId || !listShops().some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shopId is required" }, { status: 400 });
  }
  const rule = parseDeliveryRule(
    JSON.stringify({ shiftPerLateDay: body?.shiftPerLateDay, maxShiftDays: body?.maxShiftDays })
  );
  setShopRule(shopId, rule);
  return NextResponse.json({ shopId, rule });
}
