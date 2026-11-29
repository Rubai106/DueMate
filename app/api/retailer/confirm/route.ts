import { NextResponse } from "next/server";
import { listInvoices, listShops, confirmBalance } from "@/lib/db";

export const runtime = "nodejs";

// Retailer balance confirmation: the retailer agrees an amount for one of
// their own invoices. Identity is the shop's phone number (digits only,
// last 10 digits compared so +880/880/0 spellings all match). This records
// an agreement, not a payment — money still moves through settlement.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const phone = String(body?.phone ?? "");
  const amount = Number(body?.amount);
  const note = String(body?.note ?? "").trim();
  if (!invoiceId || !phone.trim() || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json(
      { error: "invoiceId, phone and a positive amount are required" },
      { status: 400 }
    );
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.status === "SETTLED") {
    return NextResponse.json({ error: "invoice is already settled" }, { status: 409 });
  }
  if (amount > invoice.amount) {
    return NextResponse.json(
      { error: `confirmed amount exceeds the invoice amount of ৳${invoice.amount.toLocaleString("en-IN")}` },
      { status: 400 }
    );
  }
  const shop = listShops().find((s) => s.id === invoice.shop_id);
  const norm = (p: string) => p.replace(/\D/g, "").slice(-10);
  if (!shop || norm(shop.phone) !== norm(phone) || !norm(phone)) {
    return NextResponse.json(
      { error: "that phone number does not match this invoice's shop" },
      { status: 403 }
    );
  }
  const id = confirmBalance(invoiceId, amount, note);
  return NextResponse.json(
    {
      id,
      invoiceId,
      amount,
      message: `Balance confirmed: ৳${amount.toLocaleString("en-IN")} for ${invoice.number}. Recorded — not a payment.`,
    },
    { status: 201 }
  );
}
