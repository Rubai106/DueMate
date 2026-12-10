import { NextResponse } from "next/server";
import {
  getPaymentAttemptByBkashId,
  listInvoices,
  markPaymentAttemptFailed,
  type PaymentAttemptRow,
} from "@/lib/db";
import { verifyBkashAttempt, bkashVerifyResponse, type BkashVerifyOutcome } from "@/lib/bkash-verify";
import { formatTaka } from "@/lib/format";

export const runtime = "nodejs";

// bKash callback — PUBLIC (bKash calls it after the retailer pays).
//
// CSRF (v0.19.0, F-11): EXEMPT by design — the caller is bKash (a
// server-to-server POST, or the retailer's browser on a redirect GET
// from bKash's page), not our own page, so no CSRF token exists to
// check. The execute + query verification in lib/bkash-verify.ts is
// this route's authentication instead: nothing settles on the callback
// alone, only on a query that says Completed for the exact amount.
//
// Two ways in, one verification:
// - POST: the form/JSON callback this route has always accepted
//   (bKash server-to-server retries, staff tooling, manual replays).
//   Answers JSON.
// - GET (v0.19.0, C8): the way bKash REALLY sends the callback. After
//   the retailer pays (or cancels/fails) on the bKash page, bKash
//   redirects the retailer's browser to the callbackURL with
//   `?paymentID=…&status=success|failure|cancel` — an ordinary GET,
//   not a POST. Before this handler existed that redirect hit a route
//   with no GET and died on 405, so a real sandbox wallet payment
//   could never complete on its own. GET answers a small plain-
//   language HTML page (the retailer is looking at it on their phone)
//   and runs the same verification as POST when the status says the
//   payment may have gone through.
//
// Settles NOTHING on the callback alone, and NEVER on the execute
// response: execute runs, its result is only used to record the
// attempt as executed, then queryPayment ALWAYS runs, and only a query
// that says transactionStatus === 'Completed' for the exact attempt
// amount, in BDT, with a transaction ID, for THIS paymentID, records
// the payment — atomically (payment + attempt-verified in one
// transaction, conditional on created/executed/pending_verification
// -> verified). The invoice settles only when matched payments now
// cover it in full (v0.11.1: installment-aware, same rule as cash) —
// a partial payment is a SUCCESS with settled:false and the remaining
// balance, not an error. A second callback for an already-verified
// attempt returns success without settling again.
//
// `status=cancel` / `status=failure` on the GET redirect mean the
// retailer did not complete the payment on bKash's page, so no money
// moved and there is nothing to execute: the attempt is failed
// directly, with no bKash call (executing a cancelled payment would
// only error and park it retryable, which a browser redirect can
// never retry). If money ever did move despite such a redirect, staff
// re-verify the attempt at POST /api/payments/bkash/reconcile, which
// runs the full execute + query.
//
// v0.11.2: verification is retryable, not fail-on-error. A transient
// failure (network/timeout/5xx from bKash, or a query saying the
// transaction is still pending/processing) parks the attempt in
// 'pending_verification' and answers 502 so bKash retries — it never
// marks the attempt failed. Only a terminal outcome (query says
// Failed/Cancelled/Expired, or a verified mismatch on amount/currency/
// transaction ID/paymentID) fails the attempt and returns 200. Verified
// money that cannot be applied to its invoice (amount above the
// remaining balance) is recorded as an unmatched payment with an OPEN
// reconciliation item for staff — never dropped silently. All of that
// lives in lib/bkash-verify.ts, shared with the staff reconcile route;
// this handler only parses the paymentID and maps the outcome.

/** Escape text interpolated into the GET result page. Values come
 *  from our own database, but the page is public — escape anyway. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The plain-language HTML page the retailer's browser sees after
 *  the bKash redirect (GET only). POST keeps answering JSON. */
function callbackPage(status: number, title: string, lines: string[]): Response {
  const body = lines.map((l) => `<p>${l}</p>`).join("\n");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head>` +
      `<body style="font-family:sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5">` +
      `<h1>${esc(title)}</h1>\n${body}\n` +
      `<p><a href="/retailer">Back to your bills</a> — paste your shop link again to see the updated balance.</p>` +
      `</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );
}

async function invoiceLabel(invoiceId: number): Promise<string> {
  const invoice = (await listInvoices()).find((i) => i.id === invoiceId);
  return invoice ? invoice.number : `invoice #${invoiceId}`;
}

/** Render a verification outcome as the GET result page. A retryable
 *  outcome is a 200 page here, not a 502: the retailer's browser
 *  cannot retry a redirect, so the page says to check again shortly
 *  instead — staff reconcile remains the retry path. */
async function outcomePage(outcome: BkashVerifyOutcome, attempt: PaymentAttemptRow): Promise<Response> {
  const label = esc(await invoiceLabel(attempt.invoice_id));
  switch (outcome.kind) {
    case "settled":
      return callbackPage(200, "Payment recorded", [
        `${esc(formatTaka(attempt.amount))} recorded towards ${label} (bKash transaction ${esc(outcome.trxID)}).`,
        outcome.settled
          ? "The invoice is now settled in full."
          : `${esc(formatTaka(outcome.remaining))} is still outstanding on this invoice.`,
      ]);
    case "unmatched":
      return callbackPage(200, "Payment received — needs a staff check", [
        `${esc(formatTaka(attempt.amount))} was received from bKash (transaction ${esc(outcome.trxID)}), but it is more than the ${label} balance, so it has been set aside for staff to sort out. No money was lost.`,
        "Please tell the shop owner — they can find it under the open reconciliation items.",
      ]);
    case "already-verified":
      return callbackPage(200, "Payment already recorded", [
        `This payment towards ${label} was already recorded. Nothing was charged twice.`,
      ]);
    case "failed":
      return callbackPage(200, "Payment could not be confirmed", [
        `bKash could not confirm this payment: ${esc(outcome.reason)}. No money was recorded against ${label}.`,
        "If money left your bKash wallet, tell the shop owner — they can re-check the payment from the staff side.",
      ]);
    case "retryable":
      return callbackPage(200, "Still checking with bKash", [
        "bKash has not confirmed this payment yet, so no money has been recorded. Please check your bills page again in a few minutes.",
        "If it is still not there, tell the shop owner — they can re-check the payment from the staff side.",
      ]);
  }
}

async function parsePostPaymentId(req: Request): Promise<string> {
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
  return paymentID;
}

/** Shared verification for both methods: look the attempt up, answer
 *  idempotently when it is already verified, else run the query-gated
 *  verification. Returns null when the caller should answer 404. */
async function loadAttempt(paymentID: string): Promise<PaymentAttemptRow | null> {
  return getPaymentAttemptByBkashId(paymentID);
}

export async function POST(req: Request) {
  const paymentID = await parsePostPaymentId(req);
  if (!paymentID) {
    return NextResponse.json({ ok: false, error: "paymentID is required" }, { status: 400 });
  }

  const attempt = await loadAttempt(paymentID);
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

export async function GET(req: Request) {
  // bKash's real callback: a browser GET redirect to the callbackURL
  // with ?paymentID=…&status=success|failure|cancel.
  const url = new URL(req.url);
  const paymentID = url.searchParams.get("paymentID") ?? "";
  const status = (url.searchParams.get("status") ?? "").toLowerCase();
  if (!paymentID) {
    return callbackPage(400, "Payment reference missing", [
      "bKash did not send a payment reference with this redirect, so nothing could be checked.",
      "Go back to your bills page and try the payment again.",
    ]);
  }
  const attempt = await loadAttempt(paymentID);
  if (!attempt) {
    return callbackPage(404, "Payment not found", [
      "bKash sent a payment reference DueMate does not recognise, so nothing was recorded.",
      "If money left your bKash wallet, tell the shop owner and quote this reference.",
    ]);
  }
  if (attempt.status === "verified") {
    // Idempotent: a duplicate redirect (e.g. the retailer refreshing
    // the page) must not settle twice.
    return outcomePage({ kind: "already-verified", attemptId: attempt.id }, attempt);
  }
  if (status === "cancel") {
    // The retailer cancelled on bKash's page: no money moved, nothing
    // to execute. Fail the attempt directly (see header comment).
    await markPaymentAttemptFailed(attempt.id);
    return callbackPage(200, "Payment cancelled", [
      `You cancelled the payment towards ${esc(await invoiceLabel(attempt.invoice_id))}. No money was taken.`,
      "You can start the payment again from your bills page whenever you are ready.",
    ]);
  }
  if (status === "failure") {
    // The payment failed on bKash's page (e.g. wrong PIN/OTP): no
    // money moved, nothing to execute. Fail the attempt directly.
    await markPaymentAttemptFailed(attempt.id);
    return callbackPage(200, "Payment did not go through", [
      `The payment towards ${esc(await invoiceLabel(attempt.invoice_id))} did not go through at bKash. No money was taken.`,
      "Check the wallet number, OTP and PIN, then try again from your bills page.",
    ]);
  }
  // status === "success" (or absent — be liberal): the query decides,
  // exactly as POST does.
  return outcomePage(await verifyBkashAttempt(attempt), attempt);
}
