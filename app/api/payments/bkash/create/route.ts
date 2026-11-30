import { NextResponse } from "next/server";
import {
  listInvoices,
  paidTotalForInvoice,
  reservedTotalForInvoice,
  createReservedPaymentAttempt,
  updatePaymentAttempt,
} from "@/lib/db";
import { requireStaff } from "@/lib/auth";
import { bkashConfigured, bkashSandbox, grantToken, createPayment } from "@/lib/bkash";

export const runtime = "nodejs";

// Start a bKash Tokenized Checkout session (sandbox by default).
// Staff-guarded. Creates a payment_attempts row first, then asks bKash
// for a checkout link; the retailer is redirected to bkashURL to pay.
// No real money moves here — the callback + query round-trip settles.
//
// v0.11.2: creating a checkout RESERVES its amount. The available
// balance is invoice.amount − matched payments − active reservations
// (open attempts whose 30-minute reservation has not expired), and a
// create that would exceed it is refused with the available balance
// in the error. The check and the reservation are one atomic
// transaction (createReservedPaymentAttempt, BEGIN IMMEDIATE), so two
// concurrent checkouts cannot both pass on a stale balance — the
// second sees the first's reservation. A verified/failed attempt
// holds no reservation: its status change ends it.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const amount = Number(body?.amount);
  if (!invoiceId || !Number.isFinite(amount)) {
    return NextResponse.json({ error: "invoiceId and amount are required" }, { status: 400 });
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  if (invoice.status !== "OPEN") {
    return NextResponse.json(
      { error: `invoice is ${invoice.status.toLowerCase()} — cannot be paid` },
      { status: 409 }
    );
  }
  if (amount <= 0) {
    return NextResponse.json({ error: "amount must be a positive number" }, { status: 400 });
  }
  // Available balance, net of what is already paid AND what open
  // checkouts have reserved. The error names only this available
  // balance — no internal reservation numbers leak to the caller.
  const available =
    invoice.amount - paidTotalForInvoice(invoiceId) - reservedTotalForInvoice(invoiceId);
  if (amount > available) {
    return NextResponse.json(
      { error: `amount exceeds the invoice balance of ৳${available.toLocaleString("en-IN")}` },
      { status: 400 }
    );
  }
  if (!bkashConfigured()) {
    return NextResponse.json(
      { error: "bKash is not configured — set the BKASH_* variables in .env (see DEPLOY.md)." },
      { status: 503 }
    );
  }

  // Atomic re-check + reserve: a concurrent create that landed between
  // the read above and this insert sees the reservation, not the stale
  // balance. On failure the same available-balance error is returned.
  // (If the invoice stopped being OPEN in between — a concurrent
  // settle — the helper throws; that is a 409, not a crash.)
  let reserved: Awaited<ReturnType<typeof createReservedPaymentAttempt>>;
  try {
    reserved = createReservedPaymentAttempt(invoiceId, amount);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "could not reserve the payment" },
      { status: 409 }
    );
  }
  if (!("attempt" in reserved)) {
    return NextResponse.json(
      { error: `amount exceeds the invoice balance of ৳${reserved.available.toLocaleString("en-IN")}` },
      { status: 400 }
    );
  }
  const attempt = reserved.attempt;
  const callbackURL =
    process.env.BKASH_CALLBACK_URL ??
    (process.env.NEXT_PUBLIC_APP_URL
      ? `${process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/api/payments/bkash/callback`
      : "http://localhost:3000/api/payments/bkash/callback");
  try {
    const idToken = await grantToken();
    const { paymentID, bkashURL } = await createPayment(idToken, {
      amount,
      merchantInvoiceNumber: invoice.number,
      callbackURL,
      payerReference: invoice.number,
    });
    updatePaymentAttempt(attempt.id, { bkash_payment_id: paymentID, status: "created" });
    return NextResponse.json({
      attemptId: attempt.id,
      bkashURL,
      sandbox: bkashSandbox(),
    });
  } catch (e) {
    updatePaymentAttempt(attempt.id, { status: "failed" });
    const message = e instanceof Error ? e.message : "bKash payment could not be started.";
    return NextResponse.json({ error: message, attemptId: attempt.id }, { status: 502 });
  }
}
