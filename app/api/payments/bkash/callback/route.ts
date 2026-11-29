import { NextResponse } from "next/server";
import {
  getPaymentAttemptByBkashId,
  markPaymentAttemptExecuted,
  markPaymentAttemptFailed,
  settleBkashPaymentAtomic,
} from "@/lib/db";
import { grantToken, executePayment, queryPayment } from "@/lib/bkash";

export const runtime = "nodejs";

// bKash callback — PUBLIC (bKash calls it after the retailer pays).
// Accepts paymentID as JSON or form-encoded body (and, defensively, as
// a query param — bKash redirects carry it there too).
//
// Settles NOTHING on the callback alone, and NEVER on the execute
// response: execute runs, its result is only used to record the
// attempt as executed, then queryPayment ALWAYS runs, and only a query
// that says transactionStatus === 'Completed' for the exact attempt
// amount, in BDT, with a transaction ID records the payment —
// atomically (payment + attempt-verified in one transaction,
// conditional on created/executed -> verified). The invoice settles
// only when matched payments now cover it in full (v0.11.1:
// installment-aware, same rule as cash) — a partial payment is a
// SUCCESS with settled:false and the remaining balance, not an error.
// A second callback for an already-verified attempt returns success
// without settling again. Failures return 200 (not an error status)
// once the attempt is recorded as failed — bKash retries on non-2xx.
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
    // Execute runs so the attempt is recorded as executed — its
    // result is NEVER used to settle. Only the query below decides.
    // The transition is conditional (created/executed only): a
    // duplicate callback that arrives after a sibling verified the
    // attempt must not reset it back to 'executed'.
    await executePayment(idToken, paymentID);
    markPaymentAttemptExecuted(attempt.id);
    const queried = await queryPayment(idToken, paymentID);
    // A sibling callback may have verified the attempt while this one
    // was talking to bKash — re-check before doing anything else.
    if (getPaymentAttemptByBkashId(paymentID)?.status === "verified") {
      return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
    }
    // Strict query-only proof: every field comes from the query
    // response. A missing transactionStatus, a non-numeric or
    // mismatched amount, a missing transaction ID, or a non-BDT
    // currency settles nothing.
    const status = typeof queried.transactionStatus === "string" ? queried.transactionStatus : "";
    const queryAmount = Number(queried.amount);
    const trxID = typeof queried.trxID === "string" ? queried.trxID : "";
    const currency = queried.currency === undefined ? "BDT" : String(queried.currency);

    if (
      status === "Completed" &&
      Number.isFinite(queryAmount) &&
      queryAmount === attempt.amount &&
      trxID !== "" &&
      currency === "BDT"
    ) {
      const result = settleBkashPaymentAtomic(attempt.id, attempt.invoice_id, attempt.amount, trxID);
      if (result.alreadyVerified) {
        return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
      }
      if (result.paymentId !== undefined) {
        // Verified by the query and recorded. `settled` says whether
        // the invoice is now fully covered: a partial payment is a
        // success with settled:false, the remaining balance, and the
        // invoice still OPEN — never an error, never a settle.
        return NextResponse.json({
          ok: true,
          attemptId: attempt.id,
          settled: result.settled,
          paymentId: result.paymentId,
          remaining: result.remaining,
          invoiceStatus: result.invoiceStatus,
          trxID,
        });
      }
      // The atomic step refused (e.g. the invoice settled meanwhile) —
      // no payment was recorded, so this is a genuine failure.
      // If a sibling verified it in the meantime, say so — never mark
      // a verified attempt failed.
      if (getPaymentAttemptByBkashId(paymentID)?.status === "verified") {
        return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
      }
      markPaymentAttemptFailed(attempt.id, trxID);
      return NextResponse.json({
        ok: false,
        error: result.reason ?? "payment could not be settled",
        attemptId: attempt.id,
      });
    }
    const reason =
      status !== "Completed"
        ? `bKash reports the payment as ${status || "not completed"}`
        : !Number.isFinite(queryAmount) || queryAmount !== attempt.amount
          ? `bKash reports ৳${Number.isFinite(queryAmount) ? queryAmount.toLocaleString("en-IN") : "an unknown amount"} — expected ৳${attempt.amount.toLocaleString("en-IN")}`
          : trxID === ""
            ? "bKash reported no transaction ID"
            : `bKash reports currency ${currency} — expected BDT`;
    // Conditional as well: a sibling may have verified meanwhile.
    if (!markPaymentAttemptFailed(attempt.id, trxID || undefined)) {
      if (getPaymentAttemptByBkashId(paymentID)?.status === "verified") {
        return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
      }
    }
    return NextResponse.json({ ok: false, error: reason, attemptId: attempt.id });
  } catch (e) {
    // Same guard on the error path: never overwrite a verification
    // a sibling callback completed while this one was failing.
    if (getPaymentAttemptByBkashId(paymentID)?.status === "verified") {
      return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
    }
    markPaymentAttemptFailed(attempt.id);
    const message = e instanceof Error ? e.message : "bKash verification failed.";
    return NextResponse.json({ ok: false, error: message, attemptId: attempt.id });
  }
}
