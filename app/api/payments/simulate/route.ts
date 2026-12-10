import { NextResponse } from "next/server";
import { listInvoices, recordPayment, settleInvoice } from "@/lib/db";
import { matchPayment } from "@/lib/rules";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// SIMULATED Stripe sandbox. No real Stripe account, no real money.
// A fake checkout "payment" is minted here; what happens next is real:
// the rules engine must match it (exact amount + invoice number in the
// reference) before any invoice is settled.
//
// DISABLED IN PRODUCTION (v0.11.0, Phase 1 item 1a-iii): simulated
// settlement must never run where real money is at stake. In
// production this route answers 403 before any guard or validation —
// there is no override flag. Dev/demo keeps it, labelled as before.
//
// v0.11.16, tenant isolation (review P0): the invoice — and the
// matching pool — are the caller's distributor's only. Another
// distributor's invoice answers 404, the same as a missing one.
export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "simulated payments are disabled in production" },
      { status: 403 }
    );
  }
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const mode = body?.mode === "wrong" ? "wrong" : "correct";
  if (!invoiceId) {
    return NextResponse.json({ error: "invoiceId is required" }, { status: 400 });
  }
  const invoices = await listInvoices(session.distributorId);
  const target = invoices.find((i) => i.id === invoiceId);
  if (!target) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  if (target.status !== "OPEN") {
    return NextResponse.json(
      { error: `invoice is ${target.status.toLowerCase()} — cannot be paid` },
      { status: 409 }
    );
  }

  const reference =
    mode === "correct"
      ? `pi_sim_${target.number}` // the checkout carries the invoice number
      : `pi_sim_NOREF`; // a payment with no usable reference

  const matchedId = matchPayment(
    { amount: target.amount, reference },
    invoices.map((i) => ({ id: i.id, number: i.number, amount: i.amount, status: i.status }))
  );

  if (matchedId !== null) {
    const paymentId = await recordPayment(matchedId, target.amount, "STRIPE_SIM", reference, true);
    await settleInvoice(matchedId);
    return NextResponse.json({
      // Simulated settlement, not a verified payment: no real PSP, no real
      // money. The matching (exact amount + invoice reference) is real;
      // the payment itself is pretend. Labelled honestly everywhere.
      outcome: "simulated_settled",
      paymentId,
      reference,
      settledInvoice: target.number,
      message: "Simulated payment matched — invoice settled. No real money moved.",
    });
  }

  const paymentId = await recordPayment(null, target.amount, "STRIPE_SIM", reference, false);
  return NextResponse.json({
    outcome: "unmatched",
    paymentId,
    reference,
    message: "Unmatched — no invoice carries this reference. Flagged for human review; no balance changed.",
  });
}
