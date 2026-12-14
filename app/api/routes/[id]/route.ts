import { NextResponse } from "next/server";
import { updateRoute } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { positiveInt, routeErrorResponse } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — rename a route or (re)assign its SR. srUserId null = no SR.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const id = positiveInt((await params).id);
  if (!id) return NextResponse.json({ error: "route id is required" }, { status: 400 });
  const body = await req.json().catch(() => null);
  const patch: { name?: string; srUserId?: number | null } = {};
  if (body?.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 1 || name.length > 80) return NextResponse.json({ error: "route name must be 1–80 characters" }, { status: 400 });
    patch.name = name;
  }
  if (body?.srUserId !== undefined) {
    patch.srUserId = body.srUserId === null || body.srUserId === "" ? null : positiveInt(body.srUserId);
    if (body.srUserId !== null && body.srUserId !== "" && patch.srUserId === null) return NextResponse.json({ error: "invalid SR" }, { status: 400 });
  }
  try {
    await updateRoute(session.distributorId, id, patch);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return routeErrorResponse(e);
  }
}
