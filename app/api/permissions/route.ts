import { NextResponse } from "next/server";
import { listShops, setPermission } from "@/lib/db";
import { requireStaff, getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

// Contact permission, per shop. OFF means DueMate never calls that shop —
// the call UI blocks, and this is the record of the retailer's choice.
// Staff-only: toggling a shop's call permission is an authorised-staff action.
// The grant records WHO did it and WHEN (captured_by / captured_at on the
// row, v0.11.0 Phase 2 item 2d): the signed-in staff username from the
// session — never a client-supplied name. DEFAULT-DENY: a shop with no
// permission record is NOT callable; staff must grant it explicitly here.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const shopId = Number(body?.shopId);
  const allowed = body?.allowed;
  if (!shopId || typeof allowed !== "boolean") {
    return NextResponse.json({ error: "shopId and allowed (boolean) are required" }, { status: 400 });
  }
  if (!listShops().some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  const sessionUser = getSessionUser(req);
  setPermission(shopId, allowed, { capturedBy: sessionUser?.username ?? "staff" });
  return NextResponse.json({ shopId, allowed });
}
