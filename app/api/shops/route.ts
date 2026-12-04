import { NextResponse } from "next/server";
import { createShop, listShops } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { canonicaliseBDPhone, isUsableBDPhone, PHONE_WARNING } from "@/lib/phones";

export const runtime = "nodejs";

// v0.11.16, tenant isolation (review P0): a staff member lists only
// their own distributor's shops, and a shop they create lands in
// their own distributor — never another's.
export async function GET(req: Request) {
  const session = requireStaffUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json(listShops(session.distributorId));
}

export async function POST(req: Request) {
  const session = requireStaffUser(req);
  if (session instanceof Response) return session;
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  const weeklyCap = Number(body?.weeklyCap ?? 50000);
  if (!Number.isFinite(weeklyCap) || weeklyCap < 0)
    return NextResponse.json({ error: "weeklyCap must be a non-negative number" }, { status: 400 });
  const id = createShop(name, String(body?.phone ?? ""), weeklyCap, session.distributorId);
  // Warn at creation for an unusable phone (v0.14.0, Batch 3, audit
  // J-P1-14): the failure used to surface only at call time,
  // mid-queue. Never block creation — a shop with no phone is
  // legitimate. The stored value is the canonical form, so the check
  // runs on what is actually saved.
  const stored = canonicaliseBDPhone(String(body?.phone ?? ""));
  return NextResponse.json(
    { id, warning: isUsableBDPhone(stored) ? null : PHONE_WARNING },
    { status: 201 }
  );
}
