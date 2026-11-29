import { NextResponse } from "next/server";
import {
  getPaymentAttemptByBkashId,
  updatePaymentAttempt,
  recordPayment,
  settleInvoice,
} from "@/lib/db";
import { grantToken, executePayment, queryPayment } from "@/lib/bkash";

export const runtime = "nodejs";

// bKash callback — PUBLIC (bKash calls it after the retailer pays).
// Accepts paymentID as JSON or form-encoded body (and, defensively, as
// a query param — bKash redirects carry it there too).
//
// Settles NOTHING on the callback alone: execute runs, then queryPayment
// ALWAYS runs, and only a query that says transactionStatus ===
// 'Completed' for the exact attempt amount settles the invoice. A second
// callback for an already-verified attempt returns success without
// settling again. Failures return 200 (not an error status) once the
// attempt is recorded as failed — bKash retries on non-2xx.
export async function POST(req: Request) {
  let paymentID = "";
  const contentType = req.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const form = await req.formData();
      paymentID = String(form.get("paymentID") ?? "");
    } else if (contentType.includes("application/json")) {
      const body = await req.json().catch(() => null);
      paymentID = String(body?.paymentID ?? body?.paymentId ?? "");
    } else {
      const text = await req.text().catch(() => "");
      if (text) {
        try {
          const body = JSON.parse(text) as { paymentID?: unknown; paymentId?: unknown };
          paymentID = String(body?.paymentID ?? body?.paymentId ?? "");
        } catch {
          paymentID = new URLSearchParams(text).get("paymentID") ?? "";
        }
      }
    }
  } catch {
    paymentID = "";
  }
  if (!paymentID) {
    paymentID = new URL(req.url).searchParams.get("paymentID") ?? "";
  }
  if (!paymentID) {
    return NextResponse.json({ ok: false, error: "paymentID is required" }, { status: 400 });
  }

  const attempt = getPaymentAttemptByBkashId(paymentID);
  if (!attempt) {
    // Unknown paymentID: settle nothing. 404 so a forged callback is
    // visible in the logs, but nothing in the ledger changes.
    return NextResponse.json({ ok: false, error: "unknown paymentID" }, { status: 404 });
  }
  if (attempt.status === "verified") {
    // Idempotent: a duplicate callback must not settle twice.
    return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
  }

  try {
    const idToken = await grantToken();
    const executed = await executePayment(idToken, paymentID);
    updatePaymentAttempt(attempt.id, { status: "executed" });
    const queried = await queryPayment(idToken, paymentID);
    const status = String(queried.transactionStatus ?? executed.transactionStatus ?? "");
    const queryAmount = Number(queried.amount ?? executed.amount ?? NaN);
    const trxID = String(queried.trxID ?? executed.trxID ?? paymentID);

    if (status === "Completed" && queryAmount === attempt.amount) {
      recordPayment(attempt.invoice_id, attempt.amount, "BKASH", trxID, true);
      settleInvoice(attempt.invoice_id);
      updatePaymentAttempt(attempt.id, { status: "verified", bkash_trx_id: trxID });
      return NextResponse.json({ ok: true, attemptId: attempt.id, settled: true, trxID });
    }
    const reason =
      status !== "Completed"
        ? `bKash reports the payment as ${status || "not completed"}`
        : `bKash reports ৳${Number.isFinite(queryAmount) ? queryAmount.toLocaleString("en-IN") : "an unknown amount"} — expected ৳${attempt.amount.toLocaleString("en-IN")}`;
    updatePaymentAttempt(attempt.id, { status: "failed", bkash_trx_id: trxID });
    return NextResponse.json({ ok: false, error: reason, attemptId: attempt.id });
  } catch (e) {
    updatePaymentAttempt(attempt.id, { status: "failed" });
    const message = e instanceof Error ? e.message : "bKash verification failed.";
    return NextResponse.json({ ok: false, error: message, attemptId: attempt.id });
  }
}
