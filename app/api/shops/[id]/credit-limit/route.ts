import { NextResponse } from "next/server";
import { setShopCreditLimit, shopExposure } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { positiveInt } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — the distributor's credit limit for one shop (owner only).
// {limit: null} removes it. Never blocks invoices; it is a visible warning.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const shopId = positiveInt((await params).id);
  if (!shopId) return NextResponse.json({ error: "shop id is required" }, { status: 400 });
  const body = await req.json().catch(() => null);
  const limit = body?.limit === null ? null : typeof body?.limit === "number" ? body.limit : NaN;
  if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 1e11)) {
    return NextResponse.json({ error: "Enter the limit as a whole number of taka (0 or more), or clear it to set no limit." }, { status: 400 });
  }
  if (!(await setShopCreditLimit(session.distributorId, shopId, limit))) return NextResponse.json({ error: "shop not found" }, { status: 404 });
  return NextResponse.json({ shopId, ...(await shopExposure(session.distributorId, shopId)) });
}
