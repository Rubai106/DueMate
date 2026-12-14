import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { exportWorkspace } from "@/lib/intelligence-db";
import { manifest } from "@/lib/intelligence";
export const runtime = "nodejs";
export async function GET(req: Request) {
  const s = await requireStaffUser(req); if (s instanceof Response) return s;
  if (s.role !== "admin") return NextResponse.json({ error: "workspace owner only" }, { status: 403 });
  const files = await exportWorkspace(s.distributorId);
  return NextResponse.json({ manifest: manifest(files), files });
}
