import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { rejectPendingCash } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Owner reject/void of pending (unconfirmed) cash (v0.23.5): the exit
// for a pending record that can never be confirmed (exceeds the
// balance, invoice settled/held since). Audited in
// allocation_reversals with actor + reason; the payment record is
// preserved and can never be confirmed afterwards.
export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const paymentId = positiveInt(body?.paymentId) ?? 0;
  const reason = String(body?.reason ?? "").trim();
  if (!Number.isSafeInteger(paymentId) || paymentId <= 0) {
    return NextResponse.json({ error: "Choose the pending cash to reject." }, { status: 400 });
  }
  const result = await rejectPendingCash(session.distributorId, session.id, paymentId, reason);
  return NextResponse.json(
    result.status === 200
      ? { ...result, message: "Pending cash rejected — it no longer blocks this invoice." }
      : result,
    { status: result.status }
  );
}
