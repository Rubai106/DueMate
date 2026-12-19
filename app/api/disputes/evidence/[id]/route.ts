import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { evidenceImage } from "@/lib/disputes";

export const runtime = "nodejs";

// v0.24.0 — a dispute evidence photo, for staff of the same workspace.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const img = await evidenceImage({ tenant: staff.distributorId }, Number((await params).id));
  if (!img) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new Response(new Uint8Array(img.image), { headers: { "Content-Type": img.image_type, "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
}
