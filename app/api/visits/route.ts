import { NextResponse } from "next/server";
import { listFieldVisits } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";

export const runtime = "nodejs";

// v0.22.0 — field visits recorded by SRs and staff (staff-entered, never a
// retailer confirmation). ?unreviewed=1 for the review queue.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const unreviewed = new URL(req.url).searchParams.get("unreviewed") === "1";
  return NextResponse.json({ visits: await listFieldVisits(session.distributorId, { unreviewed }) });
}
