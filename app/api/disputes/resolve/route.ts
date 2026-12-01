import { NextResponse } from "next/server";
import { listInvoices, resolveDispute } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// A human resolves the dispute; the invoice returns to OPEN and the
// Dispute-First Gate lifts. Staff-only: resolving a dispute is an
// authorised-staff action.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  if (!invoiceId) return NextResponse.json({ error: "invoiceId is required" }, { status: 400 });
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.status !== "DISPUTED") {
    return NextResponse.json({ error: "invoice has no open dispute" }, { status: 409 });
  }
  // Optional "what we agreed" note — string only; anything else is
  // ignored rather than stored.
  const note = typeof body?.note === "string" ? body.note : undefined;
  resolveDispute(invoiceId, note);
  return NextResponse.json({ invoiceId, message: "Dispute resolved by a person. The invoice is open again." });
}
