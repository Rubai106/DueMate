import { NextResponse } from "next/server";
import { reviewFieldVisit } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { canReviewFieldVisits } from "@/lib/roles";
import { positiveInt } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — the owner or an accountant marks a field visit as reviewed.
// Reviewing records that a person read it; it does not turn the SR's note
// into a retailer confirmation or a payment.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  if (!canReviewFieldVisits(session.role)) return NextResponse.json({ error: "only the owner or an accountant reviews field visits" }, { status: 403 });
  const id = positiveInt((await params).id);
  if (!id) return NextResponse.json({ error: "visit id is required" }, { status: 400 });
  const body = await req.json().catch(() => null);
  const ok = await reviewFieldVisit(session.distributorId, id, session.id, String(body?.note ?? "").slice(0, 500));
  if (!ok) return NextResponse.json({ error: "visit not found or already reviewed" }, { status: 409 });
  return NextResponse.json({ id, reviewed: true });
}
