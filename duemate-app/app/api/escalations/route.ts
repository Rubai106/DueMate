import { NextResponse } from "next/server";
import { listInvoices, createEscalation } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Hand a case to a human. The summary is one line; a person takes it from
// the staff list, not the AI. Staff-only: escalation is an authorised-staff action.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const summary = String(body?.summary ?? "").trim();
  if (!invoiceId || !summary) {
    return NextResponse.json({ error: "invoiceId and a one-line summary are required" }, { status: 400 });
  }
  if (!listInvoices().some((i) => i.id === invoiceId)) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  const id = createEscalation(invoiceId, summary);
  return NextResponse.json({ id, invoiceId, message: "With human review now." }, { status: 201 });
}
