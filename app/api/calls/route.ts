import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { listCallsForInvoice, listInvoices } from "@/lib/db";

export const runtime = "nodejs";

// Read-only call log for the dashboard: the latest calls for one
// invoice, newest first. Staff-only — the phone-call button polls this
// after placing a call to show queued → ringing → completed + outcome.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404, the same as a missing one, so its call log never leaks.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const invoiceId = Number(new URL(req.url).searchParams.get("invoiceId"));
  if (!invoiceId) return NextResponse.json({ error: "Choose the invoice first." }, { status: 400 });
  if (!(await listInvoices(session.distributorId)).some((i) => i.id === invoiceId)) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  const calls = (await listCallsForInvoice(invoiceId)).map((c) => ({
    id: c.id,
    sid: c.twilio_sid,
    status: c.status,
    outcome: c.outcome,
    duration: c.duration,
    createdAt: c.created_at,
  }));
  return NextResponse.json({ calls });
}
