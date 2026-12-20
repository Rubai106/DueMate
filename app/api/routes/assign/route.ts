import { NextResponse } from "next/server";
import { assignShopsToRoute } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { positiveInt, routeErrorResponse } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — put shops on a route ({routeId: null} takes them off).
export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const routeId = body?.routeId === null ? null : positiveInt(body?.routeId);
  if (body?.routeId !== null && routeId === null) return NextResponse.json({ error: "Choose a route, or choose Unassigned to take this shop off its route." }, { status: 400 });
  const shopIds = Array.isArray(body?.shopIds) ? body.shopIds.map(positiveInt).filter((n: number | null): n is number => n !== null) : [];
  if (shopIds.length === 0 || shopIds.length > 2000) return NextResponse.json({ error: "choose 1–2000 shops" }, { status: 400 });
  try {
    const moved = await assignShopsToRoute(session.distributorId, routeId, shopIds, session.id);
    return NextResponse.json({ moved, notFound: shopIds.length - moved });
  } catch (e) {
    return routeErrorResponse(e);
  }
}
