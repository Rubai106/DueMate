import { NextResponse } from "next/server";
import { confirmCashPaymentAtomic } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";

export const runtime = "nodejs";

// Owner confirmation of a staff-recorded cash payment (v0.11.7).
// Admin-only: staff get 403, logged-out gets 401. Body:
// { "paymentId": 123 }. Atomically flips the unmatched CASH payment
// to matched = 1, re-checking the invoice balance inside the
// transaction — the invoice settles only when matched payments now
// cover it in full. 409 when the payment does not exist, is already
// confirmed, or is not a cash payment, or when its invoice is no
// longer OPEN.
export async function POST(req: Request) {
  const admin = requireAdmin(req);
  if (admin) return admin;
  const body = await req.json().catch(() => null);
  const paymentId = Number(body?.paymentId);
  if (!paymentId) {
    return NextResponse.json({ error: "paymentId is required" }, { status: 400 });
  }
  const result = confirmCashPaymentAtomic(paymentId);
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: 409 });
  }
  return NextResponse.json({
    ok: true,
    paymentId: result.paymentId,
    outcome: result.outcome,
    paidTotal: result.paidTotal,
    remaining: result.remaining,
    excess: result.excess,
    settled: result.settled,
    message:
      result.outcome === "confirmed"
        ? "Confirmed — counted in the totals as unreferenced cash."
        : result.outcome === "overpaid"
          ? `Overpaid by ৳${result.excess.toLocaleString("en-IN")} — invoice settled, but ৳${result.excess.toLocaleString("en-IN")} too much was taken. Return or credit the excess.`
          : result.settled
            ? "Fully paid — invoice settled."
            : `Confirmed. ৳${result.remaining.toLocaleString("en-IN")} still outstanding on the invoice.`,
  });
}
