import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { listInvoices, recordCashPaymentAtomic } from "@/lib/db";
import { requireStaff, getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

// Cash settlement: real money changes hands offline, so the signed-in
// staff member's own account confirms it — the confirmer is the
// authenticated session user, never a free-text name from the client
// (v0.11.0, Phase 1 item 1a-ii: a client-supplied `authorizer` value
// is ignored entirely). Partial payments accumulate as installments;
// the invoice settles only when matched payments cover it in full.
// Paying MORE than the invoice still settles it (the money was
// received) but is reported as "overpaid" with the excess, never
// silently swallowed.
//
// IDEMPOTENCY (v0.11.0, Phase 2 item 2f): the client supplies an
// idempotency key as the `Idempotency-Key` header or the
// `idempotencyKey` body field (header wins). The key is stored UNIQUE
// on the payment row; a repeat submission with the same key returns
// the ORIGINAL result — same paymentId, same outcome — without
// inserting a second row. A key reused for a different invoice or
// amount is a 409, never a silent match. When the client sends no key
// the server generates one and returns it (header + body), so the
// client can retry the same submission safely. Payment insert +
// balance re-check + invoice settle happen in ONE transaction
// (recordCashPaymentAtomic), so a concurrent submission cannot settle
// on a stale balance.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return NextResponse.json({ error: "sign in required — staff sign in at /login" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const amount = Number(body?.amount);
  if (!invoiceId || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: "invoiceId and a positive amount are required" }, { status: 400 });
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  // No OPEN pre-check here on purpose: a retry with the same key must
  // return the ORIGINAL result even after the first payment settled the
  // invoice. recordCashPaymentAtomic looks the key up first (duplicate
  // → original result) and only then re-checks OPEN inside the
  // transaction for genuinely new payments.
  const headerKey = (req.headers.get("idempotency-key") ?? "").trim();
  const bodyKey = String(body?.idempotencyKey ?? "").trim();
  const idempotencyKey = headerKey || bodyKey || randomUUID();
  const result = recordCashPaymentAtomic(
    invoiceId,
    amount,
    "CASH",
    `CASH · confirmed by ${sessionUser.username}`,
    idempotencyKey
  );
  if (!result.ok) {
    const status = result.reason === "invoice not found" ? 404 : result.reason.startsWith("idempotency key") ? 409 : 409;
    return NextResponse.json({ error: result.reason }, { status });
  }
  const { outcome, excess, paidTotal } = result;
  return NextResponse.json(
    {
      outcome,
      paymentId: result.paymentId,
      duplicate: result.duplicate,
      idempotencyKey,
      confirmedBy: sessionUser.username,
      paidTotal,
      remaining: Math.max(0, invoice.amount - paidTotal),
      excess,
      message:
        outcome === "overpaid"
          ? `Overpaid by ৳${excess.toLocaleString("en-IN")} — invoice settled, but ৳${excess.toLocaleString("en-IN")} too much was taken. Return or credit the excess.`
          : outcome === "settled"
            ? "Fully paid — invoice settled."
            : `Installment recorded. ৳${(invoice.amount - paidTotal).toLocaleString("en-IN")} still outstanding.`,
    },
    { headers: { "Idempotency-Key": idempotencyKey } }
  );
}
