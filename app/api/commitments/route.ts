import { positiveInt, optionalId } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { createDistributorCommitment, listDistributorCommitments } from "@/lib/commitments";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.24.0 — the distributor's side of a two-way commitment.
export async function GET(req: Request) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const u = new URL(req.url).searchParams;
  const shopId = u.get("shopId") ? positiveInt(u.get("shopId")) : undefined;
  if (shopId === null) return NextResponse.json({ error: "Choose the shop." }, { status: 400 });
  return NextResponse.json({ commitments: await listDistributorCommitments(staff.distributorId, {
    shopId, open: u.get("open") === "1", assignedTo: u.get("mine") === "1" ? staff.id : undefined }) });
}

export async function POST(req: Request) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const gate = await bookkeepingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const b = await req.json().catch(() => null);
  if (!b) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const r = await createDistributorCommitment(staff.distributorId, staff.id, {
    shopId: positiveInt(b.shopId) ?? 0, invoiceId: optionalId(b.invoiceId), disputeId: optionalId(b.disputeId),
    kind: String(b.kind ?? ""), description: String(b.description ?? ""), dueDate: String(b.dueDate ?? ""),
    assignedTo: optionalId(b.assignedTo), visibleToRetailer: b.visibleToRetailer !== false,
    key: typeof b.key === "string" ? b.key : undefined });
  return NextResponse.json(r, { status: r.status });
}
