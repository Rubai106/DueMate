import { NextResponse } from "next/server";
import { confirmCashPaymentAtomic, listPayments } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Owner confirmation of a staff-recorded cash payment (v0.11.7).
// Admin-only: staff get 403, logged-out gets 401. Body:
// { "paymentId": 123 }. Atomically flips the unmatched CASH payment
// to matched = 1, re-checking the invoice balance inside the
// transaction — the invoice settles only when matched payments now
// cover it in full. 409 when the payment does not exist, is already
// confirmed, or is not a cash payment, or when its invoice is no
// longer OPEN.
//
// v0.11.16, tenant isolation (review P0): the payment must belong to
// the admin's own distributor — another distributor's payment can
// never be confirmed (or settled) from here. A foreign payment
// answers exactly like a missing one on this route — 409 "payment
// not found", the route's established not-found signal — so the two
// cases stay indistinguishable and no existence leaks.
export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const paymentId = Number(body?.paymentId);
  if (!paymentId) {
    return NextResponse.json({ error: "paymentId is required" }, { status: 400 });
  }
  if (!(await listPayments(session.distributorId)).some((p) => p.id === paymentId)) {
    return NextResponse.json({ error: "payment not found" }, { status: 409 });
  }
  const result = await confirmCashPaymentAtomic(paymentId);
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
          ? `Overpaid by ${formatTaka(result.excess)} — invoice settled, but ${formatTaka(result.excess)} too much was taken. Return or credit the excess.`
          : result.settled
            ? "Fully paid — invoice settled."
            : `Confirmed. ${formatTaka(result.remaining)} still outstanding on the invoice.`,
  });
}
