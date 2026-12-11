import { NextResponse } from "next/server";
import {
  getPaymentAttemptByBkashId,
  markPaymentAttemptExecuted,
  markPaymentAttemptFailed,
  markPaymentAttemptPendingVerification,
  settleBkashPaymentAtomic,
  type PaymentAttemptRow,
} from "./db.ts";
import { bkashSandbox, grantToken, executePayment, queryPayment } from "./bkash.ts";
import { formatTaka } from "./format.ts";

// Shared bKash verification (v0.11.2, review P1 1b + P2 2f) — the one
// place that turns a bKash execute + query round-trip into a ledger
// outcome. Both the public callback and the staff reconcile route run
// it, so a retry re-verifies exactly the way the first callback did.
//
// Outcome rules:
// - The query, never execute, decides. Only transactionStatus ===
//   'Completed' for the exact attempt amount, with a transaction ID
//   and an EXPLICIT currency of 'BDT', settles. A missing currency
//   settles nothing (P2 2f) — there is no silent default to BDT.
// - TRANSIENT failures stay retryable: a network/timeout/5xx error
//   from bKash at any step (grant, execute, query), or a query that
//   says the transaction is still pending/processing (Initiated /
//   Pending / Processing), parks the attempt in 'pending_verification'
//   and the caller returns a 5xx (502) so bKash retries the callback.
//   The attempt is NOT failed — the money's state is unknown, and
//   failing it would pretend otherwise.
// - TERMINAL outcomes fail the attempt and return 200: the query
//   definitively says Failed / Cancelled / Expired (or reports no
//   usable status at all), or a completed query mismatches on amount,
//   currency, or transaction ID.
// - Why a separate 'pending_verification' state instead of reusing
//   'created'/'executed': those name lifecycle stages (session made
//   at bKash / execute ran), while pending_verification names a
//   verification OUTCOME — "bKash was asked and the answer is not
//   known yet". Reusing 'created' would conflate "never executed"
//   with "execute/query failed transiently"; reusing 'executed'
//   would lose the fact that verification was attempted and is
//   awaiting a retry. The conditional transitions in lib/db.ts treat
//   it as a first-class starting state for executed/failed/verified.

export type BkashVerifyOutcome =
  | {
      kind: "settled";
      attemptId: number;
      paymentId: number;
      settled: boolean;
      remaining: number;
      invoiceStatus: string;
      trxID: string;
    }
  | {
      kind: "unmatched";
      attemptId: number;
      paymentId: number;
      reconciliationId: number;
      remaining: number;
      invoiceStatus: string;
      trxID: string;
      reason: string;
    }
  | { kind: "already-verified"; attemptId: number }
  | { kind: "failed"; attemptId: number; reason: string }
  | { kind: "retryable"; attemptId: number; reason: string };

/** Query statuses that mean "not decided yet" — the transaction is
 *  still in flight at bKash. Anything else that is not 'Completed'
 *  is terminal (Failed / Cancelled / Expired, or a missing status). */
const PENDING_STATUSES = new Set(["Initiated", "Pending", "Processing"]);

export async function verifyBkashAttempt(
  attempt: PaymentAttemptRow
): Promise<BkashVerifyOutcome> {
  if (attempt.status === "verified") {
    return { kind: "already-verified", attemptId: attempt.id };
  }
  if (!attempt.bkash_payment_id) {
    return { kind: "failed", attemptId: attempt.id, reason: "payment attempt has no bKash paymentID" };
  }
  if(attempt.environment !== (bkashSandbox()?"sandbox":"operational"))
    return {kind:"retryable",attemptId:attempt.id,reason:"Provider environment changed. Owner review required."};
  const paymentID = attempt.bkash_payment_id;
  try {
    const idToken = await grantToken();
    // Execute runs so the attempt is recorded as executed — its
    // result is NEVER used to settle. Only the query below decides.
    // The transition is conditional (created/executed/
    // pending_verification only): a duplicate callback that arrives
    // after a sibling verified the attempt must not reset it back.
    await executePayment(idToken, paymentID);
    await markPaymentAttemptExecuted(attempt.id);
    const queried = await queryPayment(idToken, paymentID);
    // A sibling callback may have verified the attempt while this one
    // was talking to bKash — re-check before doing anything else.
    if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
      return { kind: "already-verified", attemptId: attempt.id };
    }
    // Strict query-only proof: every field comes from the query
    // response. A missing transactionStatus, a non-numeric or
    // mismatched amount, a missing transaction ID, or a missing or
    // non-BDT currency settles nothing.
    const status = typeof queried.transactionStatus === "string" ? queried.transactionStatus : "";
    if(attempt.environment==="operational" && queried.paymentID!==paymentID) return {kind:"retryable",attemptId:attempt.id,reason:"Payment identity requires provider verification"};
    const queryAmount = Number(queried.amount);
    const trxID = typeof queried.trxID === "string" ? queried.trxID : "";
    // P2 2f: currency must be EXPLICITLY 'BDT'. A missing (or
    // non-string) currency is "" — never silently defaulted to BDT.
    const currency = typeof queried.currency === "string" ? queried.currency : "";
    // v0.19.0 (C8): the query must answer for THIS payment. A
    // response naming a different paymentID settles nothing, even if
    // amount, currency and status all match — the money it describes
    // is not this attempt's money. A missing paymentID is tolerated
    // (not every response carries it); only a present-but-different
    // one fails.
    const queryPaymentID = typeof queried.paymentID === "string" ? queried.paymentID : "";

    if (PENDING_STATUSES.has(status)) {
      // Still in flight at bKash: retryable, not a failure.
      await markPaymentAttemptPendingVerification(attempt.id);
      return {
        kind: "retryable",
        attemptId: attempt.id,
        reason: `bKash reports the payment as ${status} — not completed yet`,
      };
    }
    if (
      status === "Completed" &&
      Number.isFinite(queryAmount) &&
      queryAmount === attempt.amount &&
      trxID !== "" &&
      currency === "BDT" &&
      (queryPaymentID === "" || queryPaymentID === paymentID)
    ) {
      const result = await settleBkashPaymentAtomic(attempt.id, attempt.invoice_id, attempt.amount, trxID);
      if (result.alreadyVerified) {
        return { kind: "already-verified", attemptId: attempt.id };
      }
      if (result.paymentId !== undefined) {
        if (result.unmatched) {
          // Verified by the query and recorded — but the money could
          // not be applied to the invoice (see settleBkashPaymentAtomic):
          // it sits as an unmatched payment with an OPEN
          // reconciliation item for staff, never dropped silently.
          return {
            kind: "unmatched",
            attemptId: attempt.id,
            paymentId: result.paymentId,
            reconciliationId: result.reconciliationId ?? 0,
            remaining: result.remaining,
            invoiceStatus: result.invoiceStatus,
            trxID,
            reason: result.reason ?? "payment could not be applied to the invoice",
          };
        }
        // Verified by the query and recorded. `settled` says whether
        // the invoice is now fully covered: a partial payment is a
        // success with settled:false, the remaining balance, and the
        // invoice still OPEN — never an error, never a settle.
        return {
          kind: "settled",
          attemptId: attempt.id,
          paymentId: result.paymentId,
          settled: result.settled,
          remaining: result.remaining,
          invoiceStatus: result.invoiceStatus,
          trxID,
        };
      }
      // The atomic step refused (e.g. the invoice settled meanwhile) —
      // no payment was recorded, so this is a genuine failure.
      // If a sibling verified it in the meantime, say so — never mark
      // a verified attempt failed.
      if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
        return { kind: "already-verified", attemptId: attempt.id };
      }
      await markPaymentAttemptFailed(attempt.id, trxID);
      return {
        kind: "failed",
        attemptId: attempt.id,
        reason: result.reason ?? "payment could not be settled",
      };
    }
    const reason =
      status !== "Completed"
        ? `bKash reports the payment as ${status || "not completed"}`
        : !Number.isFinite(queryAmount) || queryAmount !== attempt.amount
          ? `bKash reports ${Number.isFinite(queryAmount) ? formatTaka(queryAmount) : "an unknown amount"} — expected ${formatTaka(attempt.amount)}`
          : trxID === ""
            ? "bKash reported no transaction ID"
            : currency === ""
              ? "bKash reported no currency — expected BDT"
              : queryPaymentID !== "" && queryPaymentID !== paymentID
                ? "bKash answered for a different payment"
                : `bKash reports currency ${currency} — expected BDT`;
    // Terminal outcome — verified mismatch, or a definitive
    // Failed/Cancelled/Expired. Conditional as well: a sibling may
    // have verified meanwhile.
    if (!(await markPaymentAttemptFailed(attempt.id, trxID || undefined))) {
      if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
        return { kind: "already-verified", attemptId: attempt.id };
      }
    }
    return { kind: "failed", attemptId: attempt.id, reason };
  } catch (e) {
    // Transient failure (network/timeout/5xx from bKash at grant,
    // execute, or query): the payment's state is UNKNOWN, so the
    // attempt stays retryable — never failed on an error. The caller
    // answers 502 so the provider retries.
    if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
      return { kind: "already-verified", attemptId: attempt.id };
    }
    await markPaymentAttemptPendingVerification(attempt.id);
    const message = e instanceof Error ? e.message : "bKash verification failed.";
    return { kind: "retryable", attemptId: attempt.id, reason: message };
  }
}

/** Map a verification outcome to its HTTP response, shared by the
 *  public callback and the staff reconcile route. Retryable is the
 *  only non-2xx: 502 tells bKash (or the staff caller) to try again.
 *  Unmatched is a 200 with ok:false — the payment was verified and
 *  recorded, but could not be applied; the reconciliation id points
 *  staff at the open item. */
export function bkashVerifyResponse(outcome: BkashVerifyOutcome): NextResponse {
  switch (outcome.kind) {
    case "settled":
      return NextResponse.json({
        ok: true,
        attemptId: outcome.attemptId,
        settled: outcome.settled,
        paymentId: outcome.paymentId,
        remaining: outcome.remaining,
        invoiceStatus: outcome.invoiceStatus,
        trxID: outcome.trxID,
      });
    case "unmatched":
      return NextResponse.json({
        ok: false,
        error: outcome.reason,
        attemptId: outcome.attemptId,
        paymentId: outcome.paymentId,
        reconciliationId: outcome.reconciliationId,
        unmatched: true,
        remaining: outcome.remaining,
        invoiceStatus: outcome.invoiceStatus,
        trxID: outcome.trxID,
      });
    case "already-verified":
      return NextResponse.json({ ok: true, attemptId: outcome.attemptId, alreadyVerified: true });
    case "failed":
      return NextResponse.json({ ok: false, error: outcome.reason, attemptId: outcome.attemptId });
    case "retryable":
      return NextResponse.json(
        { ok: false, error: outcome.reason, attemptId: outcome.attemptId, retryable: true },
        { status: 502 }
      );
  }
}
