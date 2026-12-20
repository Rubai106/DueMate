import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { addDisputeEvidence, assignDispute, decideDispute, disputeDetails } from "@/lib/disputes";

export const runtime = "nodejs";

// v0.24.0 — one dispute: GET its record (events, evidence, decision);
// POST {action: assign | evidence | decide}. Deciding needs the owner or
// an accountant (the assigned reviewer, or the owner, when assigned).
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const id = Number((await params).id);
  const [d] = await disputeDetails(staff.distributorId, { disputeId: id });
  if (!d) return NextResponse.json({ error: "dispute not found" }, { status: 404 });
  return NextResponse.json(d);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "dispute id required" }, { status: 400 });
  const gate = await bookkeepingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const b = await req.json().catch(() => null);
  let r;
  if (b?.action === "assign") r = await assignDispute(staff.distributorId, staff, id, b.userId ? Number(b.userId) : null);
  else if (b?.action === "evidence") r = await addDisputeEvidence({ tenant: staff.distributorId, actor: `staff:${staff.id}` }, id, String(b.note ?? ""));
  else if (b?.action === "decide") {
    r = await decideDispute(staff.distributorId, staff, id, { outcome: String(b.outcome ?? ""), reason: String(b.reason ?? ""),
      adjustmentId: b.adjustmentId ? Number(b.adjustmentId) : null,
      correctionAmount: b.correctionAmount === undefined || b.correctionAmount === null || b.correctionAmount === "" ? null : Number(b.correctionAmount) });
  } else return NextResponse.json({ error: "Choose an action." }, { status: 400 });
  return NextResponse.json(r, { status: r.status });
}
