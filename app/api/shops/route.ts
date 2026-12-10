import { NextResponse } from "next/server";
import { createShop, hasShopWithPhone, listShops } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { canonicaliseBDPhone, isUsableBDPhone, DUPLICATE_PHONE_WARNING, PHONE_WARNING } from "@/lib/phones";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// v0.11.16, tenant isolation (review P0): a staff member lists only
// their own distributor's shops, and a shop they create lands in
// their own distributor — never another's.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json(await listShops(session.distributorId));
}

export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  const weeklyCap = Number(body?.weeklyCap ?? 50000);
  if (!Number.isFinite(weeklyCap) || weeklyCap < 0)
    return NextResponse.json({ error: "weeklyCap must be a non-negative number" }, { status: 400 });
  const id = await createShop(name, String(body?.phone ?? ""), weeklyCap, session.distributorId);
  // Warn at creation for an unusable phone (v0.14.0, Batch 3, audit
  // J-P1-14): the failure used to surface only at call time,
  // mid-queue. Never block creation — a shop with no phone is
  // legitimate. The stored value is the canonical form, so the check
  // runs on what is actually saved.
  // v0.17.0, F-08: warn when another shop already uses this number.
  // Retailer identity IS the canonical phone — two shops sharing one
  // number share one weekly promise cap, across distributors — so a
  // shared family phone or a reassigned number is a real merge the
  // staff member should see now, not discover through a refused
  // promise later. Still never a block: the shop IS saved.
  const stored = canonicaliseBDPhone(String(body?.phone ?? ""));
  const warnings: string[] = [];
  if (await hasShopWithPhone(stored, id)) warnings.push(DUPLICATE_PHONE_WARNING);
  if (!isUsableBDPhone(stored)) warnings.push(PHONE_WARNING);
  return NextResponse.json(
    { id, warning: warnings.length ? warnings.join(" — ") : null },
    { status: 201 }
  );
}
