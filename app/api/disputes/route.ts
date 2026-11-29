import { NextResponse } from "next/server";
import { listInvoices, openDispute, DISPUTE_CATEGORIES, type DisputeCategory } from "@/lib/db";

export const runtime = "nodejs";

// Open a dispute: the invoice flips to DISPUTED, which switches the
// Dispute-First Gate on — no payment asks, no new promises, until resolved.
// The problem is recorded with a structured category (MISSING_PAYMENT,
// RETURN, WRONG_CHARGE, OTHER) plus free-text detail — never free text alone.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const reason = String(body?.reason ?? "").trim();
  const category = String(body?.category ?? "OTHER").toUpperCase();
  if (!invoiceId || !reason) {
    return NextResponse.json({ error: "invoiceId and a reason are required" }, { status: 400 });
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
  const id = openDispute(invoiceId, reason, category as DisputeCategory);
  return NextResponse.json({ id, invoiceId, category, message: "Dispute open. Payment asks are paused for this invoice." }, { status: 201 });
}
