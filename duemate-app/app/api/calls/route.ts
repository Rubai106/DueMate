import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import { listCallsForInvoice } from "@/lib/db";

export const runtime = "nodejs";

// Read-only call log for the dashboard: the latest calls for one
// invoice, newest first. Staff-only — the phone-call button polls this
// after placing a call to show queued → ringing → completed + outcome.
export async function GET(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const invoiceId = Number(new URL(req.url).searchParams.get("invoiceId"));
  if (!invoiceId) return NextResponse.json({ error: "invoiceId is required" }, { status: 400 });
  const calls = listCallsForInvoice(invoiceId).map((c) => ({
    id: c.id,
    sid: c.twilio_sid,
    status: c.status,
    outcome: c.outcome,
    duration: c.duration,
    createdAt: c.created_at,
  }));
  return NextResponse.json({ calls });
}
