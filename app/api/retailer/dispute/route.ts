import { NextResponse } from "next/server";
import { listInvoices, listShops, openDispute, DISPUTE_CATEGORIES, type DisputeCategory } from "@/lib/db";

export const runtime = "nodejs";

// Retailer-raised dispute: the retailer reports a problem with one of
// their own invoices. Identity is the shop's phone number — the same
// last-10-digits match as /api/retailer/confirm (so +880/880/0 spellings
// all match). This is the retailer side of the generic staff-only
// /api/disputes route: the staff route takes no identity at all, so it
// must stay behind sign-in, while this one proves the caller is the
// shop before anything is frozen. A wrong or missing phone is 403/400,
// never a dispute.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const phone = String(body?.phone ?? "");
  const reason = String(body?.reason ?? "").trim();
  const category = String(body?.category ?? "OTHER").toUpperCase();
  if (!invoiceId || !phone.trim() || !reason) {
    return NextResponse.json(
      { error: "invoiceId, phone and a reason are required" },
      { status: 400 }
    );
  }
  if (!(DISPUTE_CATEGORIES as readonly string[]).includes(category)) {
    return NextResponse.json(
      { error: `category must be one of ${DISPUTE_CATEGORIES.join(", ")}` },
      { status: 400 }
    );
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const shop = listShops().find((s) => s.id === invoice.shop_id);
  const norm = (p: string) => p.replace(/\D/g, "").slice(-10);
  if (!shop || norm(shop.phone) !== norm(phone) || !norm(phone)) {
    return NextResponse.json(
      { error: "that phone number does not match this invoice's shop" },
      { status: 403 }
    );
  }
  const id = openDispute(invoiceId, reason, category as DisputeCategory);
  return NextResponse.json({ id, invoiceId, category, message: "Dispute open. Payment asks are paused for this invoice." }, { status: 201 });
}
