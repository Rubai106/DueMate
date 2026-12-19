import { tenantInvoice } from "@/lib/db";
import { NextResponse } from "next/server";
import { resolveDispute } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// A human resolves the dispute; the invoice returns to OPEN and the
// Dispute-First Gate lifts. Staff-only: resolving a dispute is an
// authorised-staff action.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404, the same as a missing one.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  if (!invoiceId) return NextResponse.json({ error: "Choose the invoice first." }, { status: 400 });
  const invoice = await tenantInvoice(invoiceId,session.distributorId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.status !== "DISPUTED") {
    return NextResponse.json({ error: "invoice has no open dispute" }, { status: 409 });
  }
  // Optional "what we agreed" note — string only; anything else is
  // ignored rather than stored.
  const note = typeof body?.note === "string" ? body.note : undefined;
  const status=await resolveDispute(invoiceId,note,undefined,{actor:session.id,tenant:session.distributorId});
  if(!status) return NextResponse.json({error:"Invoice changed. Refresh and check the dispute."},{status:409});
  return NextResponse.json({ invoiceId, status, message: "Decision recorded. Invoice status — "+status.toLowerCase().replaceAll("_"," ")+". No payment recorded." });
}
