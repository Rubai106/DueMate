import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { invoiceById, retailerShop } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { startBkashCheckout } from "@/lib/bkash-create";
import { requireCsrf } from "@/lib/csrf";
import { bkashGate } from "@/lib/workspace";
import { parseTakaInput } from "@/lib/format";

export const runtime = "nodejs";

// Retailer-started bKash Tokenized Checkout (v0.11.7, sandbox by
// default). The retailer — on their own phone, from their own
// one-time link session — starts the payment; staff never start one
// (the old staff route is deleted). Creates a payment_attempts row
// first, then asks bKash for a checkout link; the retailer is
// redirected to bkashURL to pay with their own wallet, OTP and PIN.
// No real money moves here — the callback + query round-trip settles.
//
// Guards, in order: a valid retailer session (401 otherwise); the
// invoice must belong to the session shop — an invoice of another
// shop is a 404, exactly like a missing one, so no shop's invoices
// leak to another shop. The checkout itself (OPEN check, balance
// check incl. reservations, atomic reserve, bKash grant/create) is
// the shared helper in lib/bkash-create.ts.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  // Accept every amount shape a retailer can type — 100, "100",
  // "100.00", "১০০", "৳১০০", "1,000" — and refuse only a genuinely
  // non-whole amount, with that exact reason (v0.25.2).
  const amount = parseTakaInput(body?.amount);
  if (!invoiceId) {
    return NextResponse.json({ error: "Choose the invoice and enter the amount." }, { status: 400 });
  }
  if (!Number.isInteger(amount) || amount < 1) {
    return NextResponse.json({ error: "amount must be a whole number of taka above 0" }, { status: 400 });
  }
  const invoice = await invoiceById(invoiceId,retailer.shopId);
  if (!invoice || invoice.shop_id !== retailer.shopId) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  // v0.21.0, approval gate: bKash payment links unlock when the
  // shop's workspace is approved. Checked before any checkout row
  // or bKash call exists; the message is retailer-safe.
  const shop = await retailerShop(retailer.shopId);
  const workspace = await bkashGate(shop?.distributor_id ?? 1);
  if (!workspace.ok) {
    return NextResponse.json({ error: workspace.error }, { status: workspace.status });
  }
  const result = await startBkashCheckout(invoiceId, amount);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, ...(result.attemptId !== undefined ? { attemptId: result.attemptId } : {}) },
      { status: result.status }
    );
  }
  return NextResponse.json({
    attemptId: result.attemptId,
    bkashURL: result.bkashURL,
    sandbox: result.sandbox,
  });
}
