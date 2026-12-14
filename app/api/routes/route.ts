import { NextResponse } from "next/server";
import { createRoute, listRoutes } from "@/lib/db";
import { requireAdminUser, requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { positiveInt, routeErrorResponse } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — collection routes (named groups of shops, optionally an SR).
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json({ routes: await listRoutes(session.distributorId) });
}

export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  if (name.length < 1 || name.length > 80) return NextResponse.json({ error: "route name must be 1–80 characters" }, { status: 400 });
  const srUserId = body?.srUserId === null || body?.srUserId === undefined || body?.srUserId === "" ? null : positiveInt(body.srUserId);
  if (body?.srUserId && srUserId === null) return NextResponse.json({ error: "invalid SR" }, { status: 400 });
  try {
    return NextResponse.json({ id: await createRoute(session.distributorId, name, srUserId) }, { status: 201 });
  } catch (e) {
    return routeErrorResponse(e);
  }
}
