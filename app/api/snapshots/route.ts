import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { canExport, canViewOfficeReports } from "@/lib/roles";
import { captureSnapshot, listSnapshots } from "@/lib/intelligence-db";
import { dhakaToday } from "@/lib/api-helpers";
import { requireCsrf } from "@/lib/csrf";
export const runtime = "nodejs";
export async function POST(req: Request) {
  const s = await requireStaffUser(req); if (s instanceof Response) return s;
  const csrf = requireCsrf(req); if (csrf) return csrf;
  if (!canExport(s.role)) return NextResponse.json({ error: "owner or accountant only" }, { status: 403 });
  return NextResponse.json({ snapshot: await captureSnapshot(s.distributorId, dhakaToday(), "manual", { refresh: true }) });
}
export async function GET(req: Request) {
  const s = await requireStaffUser(req); if (s instanceof Response) return s;
  // v0.28.0 (AUTH-8): the same office totals /api/ageing keeps to the owner and accountant.
  if (!canViewOfficeReports(s.role)) return NextResponse.json({ error: "owner or accountant only" }, { status: 403 });
  const u = new URL(req.url);
  return NextResponse.json({ snapshots: await listSnapshots(s.distributorId, Number(u.searchParams.get("limit")) || 50, Number(u.searchParams.get("offset")) || 0, u.searchParams.get("q") ?? "") });
}
