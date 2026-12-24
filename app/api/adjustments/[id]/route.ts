import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { adjustmentHistory, decideAdjustment, submitAdjustment, withdrawAdjustment } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.22.0 — one credit note. GET: its event history. POST {action, note}:
// submit | approve | reject | withdraw. Every rule (who may approve, no
// self-approval, stale balance, already decided) is enforced in lib/db.ts
// inside one transaction; a refusal changes nothing.
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const id = positiveInt((await params).id) ?? 0;
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "credit note id is required" }, { status: 400 });
  return NextResponse.json({ events: await adjustmentHistory(session.distributorId, id) });
}

export async function POST(req: Request, { params }: Ctx) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const id = positiveInt((await params).id) ?? 0;
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "credit note id is required" }, { status: 400 });
  const body = await req.json().catch(() => null);
  const action = String(body?.action ?? "");
  const note = String(body?.note ?? "").slice(0, 500);
  const actor = { id: session.id, role: session.role };
  const r =
    action === "submit" ? await submitAdjustment(session.distributorId, actor, id)
    : action === "withdraw" ? await withdrawAdjustment(session.distributorId, actor, id, note)
    : action === "approve" || action === "reject"
      ? await decideAdjustment({ distributorId: session.distributorId, actor, id, decision: action, note })
      : { status: 400, body: { error: "action must be submit, approve, reject or withdraw" } };
  return NextResponse.json(r.body, { status: r.status });
}
