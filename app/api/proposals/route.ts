import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { listProposals } from "@/lib/commitments";

export const runtime = "nodejs";

// v0.24.0 — proposals recorded by staff, with their status: awaiting the
// retailer, confirmed (with the commitment), declined, withdrawn,
// superseded or expired. ?shopId= &open=1
export async function GET(req: Request) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const u = new URL(req.url).searchParams;
  const shopId = u.get("shopId") ? positiveInt(u.get("shopId")) : undefined;
  if (shopId === null) return NextResponse.json({ error: "Choose the shop." }, { status: 400 });
  return NextResponse.json({ proposals: await listProposals(staff.distributorId, { shopId, open: u.get("open") === "1" }) });
}
