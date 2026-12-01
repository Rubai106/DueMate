import { NextResponse } from "next/server";
import { getPaymentAttempt } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Staff-guarded status check for one bKash payment attempt. Returns the
// attempt row only — it holds no credentials, and none are ever exposed.
// Deliberately staff-readable (v0.11.7): it is read-only, mutates
// nothing, and staff already see the same payment rows on the
// dashboard — only the actions that move money (reconcile, cash
// confirm) are owner-only.
export async function GET(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const attemptId = Number(new URL(req.url).searchParams.get("attemptId") ?? "");
  if (!attemptId) {
    return NextResponse.json({ error: "attemptId is required" }, { status: 400 });
  }
  const attempt = getPaymentAttempt(attemptId);
  if (!attempt) {
    return NextResponse.json({ error: "payment attempt not found" }, { status: 404 });
  }
  return NextResponse.json({ attempt });
}
