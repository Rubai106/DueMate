import { NextResponse } from "next/server";
import { listInvoices, confirmBalance } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Retailer balance confirmation: the retailer agrees an amount for one of
// their own invoices. Identity is the retailer session opened by a
// signed one-time link (v0.11.0, Phase 1 item 1b) — the session's shop
// must own the invoice. No phone number is accepted, in the body or
// anywhere else: a phone number is not a credential. This records an
// agreement, not a payment — money still moves through settlement.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const amount = Number(body?.amount);
  const note = String(body?.note ?? "").trim();
  if (!invoiceId || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json(
      { error: "invoiceId and a positive amount are required" },
      { status: 400 }
    );
  }
  const invoice = (await listInvoices()).find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.shop_id !== retailer.shopId) {
    return NextResponse.json(
      { error: "that invoice does not belong to your shop" },
      { status: 403 }
    );
  }
  if (invoice.status === "SETTLED") {
    return NextResponse.json({ error: "invoice is already settled" }, { status: 409 });
  }
  // v0.11.16, review item 6 follow-up: a disputed invoice is not
  // agreed either. Confirming a balance while the bill itself is
  // contested would record an agreement the retailer is disputing —
  // resolve the dispute first. Route-level only: confirmBalance in
  // lib/db.ts is untouched.
  if (invoice.status === "DISPUTED") {
    return NextResponse.json(
      { error: "invoice is disputed — resolve the dispute before confirming a balance" },
      { status: 409 }
    );
  }
  if (amount > invoice.amount) {
    return NextResponse.json(
      { error: `confirmed amount exceeds the invoice amount of ${formatTaka(invoice.amount)}` },
      { status: 400 }
    );
  }
  const id = await confirmBalance(invoiceId, amount, note);
  return NextResponse.json(
    {
      id,
      invoiceId,
      amount,
      message: `Balance confirmed: ${formatTaka(amount)} for ${invoice.number}. Recorded — not a payment.`,
    },
    { status: 201 }
  );
}
