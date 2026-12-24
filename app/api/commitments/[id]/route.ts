import { positiveInt, optionalId } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { updateDistributorCommitment } from "@/lib/commitments";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.24.0 — close (done / cancel with reason), reassign or reschedule
// (with reason) a distributor commitment. Each is an event.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const gate = await bookkeepingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const id = positiveInt((await params).id) ?? 0;
  const b = await req.json().catch(() => null);
  if (!Number.isSafeInteger(id) || id <= 0 || !["done", "cancel", "assign", "reschedule"].includes(b?.action))
    return NextResponse.json({ error: "Choose an action." }, { status: 400 });
  const r = await updateDistributorCommitment(staff.distributorId, staff.id, id, {
    action: b.action, note: b.note, assignedTo: b.assignedTo === undefined ? undefined : optionalId(b.assignedTo), dueDate: b.dueDate });
  return NextResponse.json(r, { status: r.status });
}
