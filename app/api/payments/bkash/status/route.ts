import { NextResponse } from "next/server";
import { getPaymentAttempt, listInvoices } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";

export const runtime = "nodejs";

// Staff-guarded status check for one bKash payment attempt. Returns the
// attempt row only — it holds no credentials, and none are ever exposed.
// Deliberately staff-readable (v0.11.7): it is read-only, mutates
// nothing, and staff already see the same payment rows on the
// dashboard — only the actions that move money (reconcile, cash
// confirm) are owner-only.
//
// v0.11.16, tenant isolation (review P0): the attempt's invoice must
// belong to the caller's distributor — another distributor's attempt
// answers 404, the same as a missing one.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const attemptId = Number(new URL(req.url).searchParams.get("attemptId") ?? "");
  if (!attemptId) {
    return NextResponse.json({ error: "attemptId is required" }, { status: 400 });
  }
  const attempt = await getPaymentAttempt(attemptId);
  if (!attempt) {
    return NextResponse.json({ error: "payment attempt not found" }, { status: 404 });
  }
  if (!(await listInvoices(session.distributorId)).some((i) => i.id === attempt.invoice_id)) {
    return NextResponse.json({ error: "payment attempt not found" }, { status: 404 });
  }
  return NextResponse.json({ attempt });
}
