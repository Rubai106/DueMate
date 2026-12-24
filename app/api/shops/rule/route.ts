import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { listShops, getShopRule, setShopRule } from "@/lib/db";
import { parseDeliveryRule } from "@/lib/rules";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Read or set one shop's Two-Way Promise delivery rule. Values are clamped
// by parseDeliveryRule: shiftPerLateDay 0–3, maxShiftDays 0–14.
//
// v0.11.16, tenant isolation (review P0): the shop must belong to the
// caller's distributor — another distributor's shop answers 404, the
// same as a missing one. (POST previously answered 400 for a missing
// shop; it now matches GET's 404.)
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const shopId = positiveInt(new URL(req.url).searchParams.get("shopId")) ?? 0;
  if (!shopId) return NextResponse.json({ error: "Choose the shop first." }, { status: 400 });
  if (!(await listShops(session.distributorId)).some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  return NextResponse.json({ shopId, rule: await getShopRule(shopId) });
}

export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId) ?? 0;
  if (!shopId) return NextResponse.json({ error: "Choose the shop first." }, { status: 400 });
  if (!(await listShops(session.distributorId)).some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  const rule = parseDeliveryRule(
    JSON.stringify({ shiftPerLateDay: body?.shiftPerLateDay, maxShiftDays: body?.maxShiftDays })
  );
  await setShopRule(shopId, rule);
  return NextResponse.json({ shopId, rule });
}
