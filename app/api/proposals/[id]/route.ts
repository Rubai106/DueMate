import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { withdrawProposal } from "@/lib/commitments";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.24.0 — staff can WITHDRAW a proposal still awaiting the retailer.
// Staff can never confirm one: there is no such action here.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const id = Number((await params).id);
  const body = await req.json().catch(() => null);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "proposal id required" }, { status: 400 });
  if (body?.action !== "withdraw") return NextResponse.json({ error: "Only the retailer can confirm or decline a proposal." }, { status: 403 });
  const gate = await bookkeepingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const r = await withdrawProposal(staff.distributorId, staff.id, id);
  return NextResponse.json(r, { status: r.status });
}
