import { NextResponse } from "next/server";
import { listInvoices, recordPayment, paidTotalForInvoice, settleInvoice } from "@/lib/db";
import { cashOutcome } from "@/lib/rules";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Cash settlement: real money changes hands offline, so a named authorised
// person must confirm it. No authoriser, no confirmation — enforced here,
// not just in the UI. Partial payments accumulate as installments; the
// invoice settles only when matched payments cover it in full. Paying MORE
// than the invoice still settles it (the money was received) but is
// reported as "overpaid" with the excess, never silently swallowed.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const amount = Number(body?.amount);
  const authorizer = String(body?.authorizer ?? "").trim();
  if (!authorizer) {
    return NextResponse.json({ error: "an authorised confirmer's name is required" }, { status: 400 });
  }
  if (!invoiceId || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: "invoiceId and a positive amount are required" }, { status: 400 });
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const paymentId = recordPayment(invoiceId, amount, "CASH", `CASH · confirmed by ${authorizer}`, true);
  const paidTotal = paidTotalForInvoice(invoiceId);
  const { outcome, excess } = cashOutcome(paidTotal, invoice.amount);
  if (outcome !== "installment") settleInvoice(invoiceId);
  return NextResponse.json({
    outcome,
    paymentId,
    paidTotal,
    remaining: Math.max(0, invoice.amount - paidTotal),
    excess,
    message:
      outcome === "overpaid"
        ? `Overpaid by ৳${excess.toLocaleString("en-IN")} — invoice settled, but ৳${excess.toLocaleString("en-IN")} too much was taken. Return or credit the excess.`
        : outcome === "settled"
          ? "Fully paid — invoice settled."
          : `Installment recorded. ৳${(invoice.amount - paidTotal).toLocaleString("en-IN")} still outstanding.`,
  });
}
