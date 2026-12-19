import {
  invoiceById,
  paidTotalForInvoice,
  reservedTotalForInvoice,
  createReservedPaymentAttempt, isDemoScopeForInvoice,
  updatePaymentAttempt,
} from "./db.ts";
import { netFace } from "./db.ts";
import { bkashConfigured, bkashSandbox, grantToken, createPayment } from "./bkash.ts";
import { formatTaka } from "./format.ts";

// Shared bKash Tokenized Checkout starter (v0.11.7). The staff route
// used to own this logic; the retailer route owns it now — the
// retailer starts the payment on their own phone, staff never do.
// Extracted unchanged (same checks, same reservation, same bKash
// calls) so the move cannot silently change what a checkout does.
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
//
// Returns { ok: true, attemptId, bkashURL, sandbox } on success, or
// { ok: false, status, error, attemptId? } — the caller maps that to
// its HTTP response (the retailer route returns it as JSON; no
// internal reservation numbers leak — only the available balance).
export type StartBkashCheckoutResult =
  | { ok: true; attemptId: number; bkashURL: string; sandbox: boolean }
  | { ok: false; status: number; error: string; attemptId?: number };

export async function startBkashCheckout(
  invoiceId: number,
  amount: number
): Promise<StartBkashCheckoutResult> {
  if (!invoiceId || !Number.isSafeInteger(amount)) {
    return { ok: false, status: 400, error: "invoiceId and amount are required" };
  }
  const invoice = await invoiceById(invoiceId);
  if (!invoice) {
    return { ok: false, status: 404, error: "invoice not found" };
  }
  if (invoice.status !== "OPEN") {
    return {
      ok: false,
      status: 409,
      error: `invoice is ${invoice.status.toLowerCase()} — cannot be paid`,
    };
  }
  if (amount <= 0) {
    return { ok: false, status: 400, error: "amount must be a positive number" };
  }
  // Available balance, net of what is already paid AND what open
  // checkouts have reserved. The error names only this available
  // balance — no internal reservation numbers leak to the caller.
  const available =
    netFace(invoice) - (await paidTotalForInvoice(invoiceId)) - (await reservedTotalForInvoice(invoiceId));
  if (amount > available) {
    return {
      ok: false,
      status: 400,
      error: `amount exceeds the invoice balance of ${formatTaka(available)}`,
    };
  }
  if (!bkashConfigured()) {
    return {
      ok: false,
      status: 503,
      error: "bKash is not configured — set the BKASH_* variables in .env (see DEPLOY.md).",
    };
  }

  // v0.25.1: sandbox checkout runs only in demo scope (the seeded
  // demo workspace, or a disposable demo dataset); live checkout
  // never runs there. The refusal says which side mismatched, so a
  // retailer in an operational workspace is told to pay directly
  // instead of seeing a generic failure.
  const demoScope = await isDemoScopeForInvoice(invoiceId);
  if (bkashSandbox() && !demoScope) return {ok:false,status:403,error:"Sandbox bKash test payments only run in the demo workspace — this shop's workspace is operational, so no test payment was created. Please pay the distributor directly."};
  if (!bkashSandbox() && demoScope) return {ok:false,status:403,error:"Live bKash payments cannot run in the demo workspace — no payment was created."};

  // Atomic re-check + reserve: a concurrent create that landed between
  // the read above and this insert sees the reservation, not the stale
  // balance. On failure the same available-balance error is returned.
  // (If the invoice stopped being OPEN in between — a concurrent
  // settle — the helper throws; that is a 409, not a crash.)
  let reserved: Awaited<ReturnType<typeof createReservedPaymentAttempt>>;
  try {
    reserved = await createReservedPaymentAttempt(invoiceId, amount);
  } catch (e) {
    return {
      ok: false,
      status: 409,
      error: e instanceof Error ? e.message : "could not reserve the payment",
    };
  }
  if (!("attempt" in reserved)) {
    return {
      ok: false,
      status: 400,
      error: `amount exceeds the invoice balance of ${formatTaka(reserved.available)}`,
    };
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
    await updatePaymentAttempt(attempt.id, { bkash_payment_id: paymentID, status: "created" });
    return { ok: true, attemptId: attempt.id, bkashURL, sandbox: bkashSandbox() };
  } catch (e) {
    await updatePaymentAttempt(attempt.id, { status: "failed" });
    const message = e instanceof Error ? e.message : "bKash payment could not be started.";
    return { ok: false, status: 502, error: message, attemptId: attempt.id };
  }
}
