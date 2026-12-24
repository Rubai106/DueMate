import { positiveInt, optionalId } from "@/lib/api-helpers";
import { tenantInvoice } from "@/lib/db";
import { NextResponse } from "next/server";
import { getPool, resolveDispute } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { canDecideDisputes, decideDispute } from "@/lib/disputes";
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
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  if (!invoiceId) return NextResponse.json({ error: "Choose the invoice first." }, { status: 400 });
  const invoice = await tenantInvoice(invoiceId,session.distributorId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  // v0.28.0 (FIN-3): a bill an earlier decision left in delivery review,
  // with no delivery in question, is released here. The dispute is already
  // decided, so this decides nothing and any staff member may do it.
  if (invoice.status === "DELIVERY_REVIEW") {
    const released = await resolveDispute(invoiceId, undefined, undefined, { actor: session.id, tenant: session.distributorId });
    return released
      ? NextResponse.json({ invoiceId, status: released, message: "Hold released for invoice " + invoice.number + ". The dispute was already decided and no delivery is under review. No payment recorded." })
      : NextResponse.json({ error: "A delivery on this bill is under review. Record the corrected delivery to release it." }, { status: 409 });
  }
  if (invoice.status !== "DISPUTED") {
    return NextResponse.json({ error: "invoice has no open dispute" }, { status: 409 });
  }
  // Optional "what we agreed" note — string only; anything else is
  // ignored rather than stored.
  const note = typeof body?.note === "string" ? body.note : undefined;
  // v0.24.0: a person with authority decides — the owner or an
  // accountant; when a reviewer is assigned, that reviewer or the owner.
  if (!canDecideDisputes(session.role))
    return NextResponse.json({ error: "Only the owner or an accountant decides disputes." }, { status: 403 });
  const open = (await getPool().query("SELECT id, assigned_to FROM disputes WHERE invoice_id=$1 AND status='OPEN' ORDER BY id DESC LIMIT 1", [invoiceId])).rows[0];
  if (open?.assigned_to && open.assigned_to !== session.id && session.role !== "admin")
    return NextResponse.json({ error: "This dispute is assigned to another reviewer." }, { status: 403 });
  // An open dispute case is always decided through decideDispute,
  // which requires an outcome and a retailer-visible reason. Omitting
  // the outcome must not fall through to the legacy resolver below —
  // that path records no outcome and no reason. The legacy resolver
  // remains only for a DISPUTED invoice with no open dispute row
  // (nothing to decide), so such an invoice is never stuck.
  if (open) {
    const r = await decideDispute(session.distributorId, session, Number(open.id), { outcome: typeof body?.outcome === "string" ? body.outcome : "", reason: note ?? "", adjustmentId: optionalId(body.adjustmentId), correctionAmount: body.correctionAmount === undefined || body.correctionAmount === null || body.correctionAmount === "" ? null : Number(body.correctionAmount) });
    return NextResponse.json(r.status === 200 ? { invoiceId, status: r.invoiceStatus, outcome: r.outcome } : r, { status: r.status });
  }
  const status=await resolveDispute(invoiceId,note,undefined,{actor:session.id,tenant:session.distributorId});
  if(!status) return NextResponse.json({error:"Invoice changed. Refresh and check the dispute."},{status:409});
  return NextResponse.json({ invoiceId, status, message: "Decision recorded for invoice "+invoice.number+". The bill is open again. No payment recorded." });
}
