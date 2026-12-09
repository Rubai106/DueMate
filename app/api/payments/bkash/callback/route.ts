import { NextResponse } from "next/server";
import { getPaymentAttemptByBkashId } from "@/lib/db";
import { verifyBkashAttempt, bkashVerifyResponse } from "@/lib/bkash-verify";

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
// conditional on created/executed/pending_verification -> verified).
// The invoice settles only when matched payments now cover it in full
// (v0.11.1: installment-aware, same rule as cash) — a partial payment
// is a SUCCESS with settled:false and the remaining balance, not an
// error. A second callback for an already-verified attempt returns
// success without settling again.
//
// v0.11.2: verification is retryable, not fail-on-error. A transient
// failure (network/timeout/5xx from bKash, or a query saying the
// transaction is still pending/processing) parks the attempt in
// 'pending_verification' and answers 502 so bKash retries — it never
// marks the attempt failed. Only a terminal outcome (query says
// Failed/Cancelled/Expired, or a verified mismatch on amount/currency/
// transaction ID) fails the attempt and returns 200. Verified money
// that cannot be applied to its invoice (amount above the remaining
// balance) is recorded as an unmatched payment with an OPEN
// reconciliation item for staff — never dropped silently. All of that
// lives in lib/bkash-verify.ts, shared with the staff reconcile route;
// this handler only parses the paymentID and maps the outcome.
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

  const attempt = await getPaymentAttemptByBkashId(paymentID);
  if (!attempt) {
    // Unknown paymentID: settle nothing. 404 so a forged callback is
    // visible in the logs, but nothing in the ledger changes.
    return NextResponse.json({ ok: false, error: "unknown paymentID" }, { status: 404 });
  }
  if (attempt.status === "verified") {
    // Idempotent: a duplicate callback must not settle twice.
    return NextResponse.json({ ok: true, attemptId: attempt.id, alreadyVerified: true });
  }

  return bkashVerifyResponse(await verifyBkashAttempt(attempt));
}
