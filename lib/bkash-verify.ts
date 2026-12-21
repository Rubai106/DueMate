import { NextResponse } from "next/server";
import {
  getPaymentAttempt,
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
// - NOT-KNOWN-YET answers are retried, then parked retryable: a
//   network/timeout/5xx error from bKash at any step (grant, execute,
//   query), a query that says the transaction is still pending/
//   processing (Initiated / Pending / Processing), a query with no
//   usable transactionStatus, or a coded bKash error such as 2033
//   "Transaction not found". The status query is retried with
//   backoff inside this call (the execute→query race below usually
//   resolves in a second or two); if it still has no definitive
//   answer, the attempt parks in 'pending_verification' and the
//   caller returns a 5xx (502) so bKash retries the callback. The
//   attempt is NOT failed — the money's state is unknown, and
//   failing it would pretend otherwise.
// - TERMINAL outcomes fail the attempt and return 200: the query
//   definitively says Failed / Cancelled / Expired, or a completed
//   query mismatches on amount, currency, transaction ID, or
//   paymentID. Nothing else is terminal.
// - Why a separate 'pending_verification' state instead of reusing
//   'created'/'executed': those name lifecycle stages (session made
//   at bKash / execute ran), while pending_verification names a
//   verification OUTCOME — "bKash was asked and the answer is not
//   known yet". Reusing 'created' would conflate "never executed"
//   with "execute/query failed transiently"; reusing 'executed'
//   would lose the fact that verification was attempted and is
//   awaiting a retry. The conditional transitions in lib/db.ts treat
//   it as a first-class starting state for executed/failed/verified.
//
// The race this guards (2026-12-20, sandbox invoice
// DEMO-SANDBOX-20261220-0026): the callback executed, then queried
// IMMEDIATELY. bKash had not made the completed transaction visible
// to the status endpoint yet and answered 2033 "Transaction not
// found" (HTTP 200, coded body, no transactionStatus). That read as
// "no usable status", which the old rules called terminal, so the
// attempt was marked failed — while at bKash the payment had in
// fact Completed. 'failed' had no way back, so the money was
// stranded. Now: coded/missing-status answers retry with backoff,
// exhaustion parks pending_verification (never failed), and a
// failed attempt can be re-verified (owner re-check in reconcile,
// or a duplicate callback) and settles on a fresh Completed proof.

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
  | { kind: "already-verified"; attemptId: number; trxID?: string }
  | { kind: "failed"; attemptId: number; reason: string }
  | { kind: "retryable"; attemptId: number; reason: string };

/** Query statuses that mean "not decided yet" — the transaction is
 *  still in flight at bKash. */
const PENDING_STATUSES = new Set(["Initiated", "Pending", "Processing"]);

/** Query statuses that definitively end the payment with no money
 *  moved. Only these (and a Completed mismatch) may fail an attempt;
 *  a missing or unrecognised status is NOT definitive. */
const TERMINAL_STATUSES = new Set(["Failed", "Cancelled", "Canceled", "Expired"]);

/** Backoff between status-query retries, in ms. The first query runs
 *  immediately after execute; these are the waits before each
 *  re-query (default: 7 queries over ~30 seconds). Long enough for
 *  bKash to make a just-executed transaction visible; anything still
 *  unknown parks in pending_verification, auto-rechecks with
 *  backoff, and shows as pending until it settles or fails for real.
 *  BKASH_QUERY_RETRY_DELAYS_MS="0,0,0" overrides (tests). */
export function bkashQueryRetryDelaysMs(): number[] {
  const raw = process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  if (raw !== undefined) {
    const parsed = raw
      .split(",")
      .filter((part) => part.trim() !== "")
      .map((part) => Number(part.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .slice(0, 10)
      .map((n) => Math.min(n, 15_000));
    if (parsed.length > 0 || raw.trim() === "") return parsed;
  }
  // ~30 seconds of backoff in the callback itself (7 queries): the
  // sandbox race showed bKash can take well over the old ~3s window
  // to make a completed transaction visible to the status endpoint,
  // and parking for a manual owner re-check stranded settled money
  // behind a human step. Anything still unknown after this window
  // parks in pending_verification AND auto-rechecks (below).
  return [500, 1500, 3000, 6000, 9000, 10000];
}

/** Backoff for a RE-check (owner pressing "Re-check with bKash", or
 *  an automatic re-check round): short — 4 queries over ~5 seconds.
 *  The long callback window above exists for the execute→query race
 *  seconds after payment; a re-check happens minutes later, when
 *  bKash either knows the transaction or does not, and making the
 *  owner wait ~30s of backoff (plus grant/execute/query round
 *  trips, ~45s observed) only to park again is pure delay. Still
 *  unknown after the short window parks pending_verification and
 *  auto-rechecks in the background, exactly as before; the owner
 *  can also press re-check again. BKASH_QUERY_RETRY_DELAYS_MS
 *  overrides both windows (tests). */
export function bkashRecheckRetryDelaysMs(): number[] {
  if (process.env.BKASH_QUERY_RETRY_DELAYS_MS !== undefined)
    return bkashQueryRetryDelaysMs();
  return [500, 1500, 3000];
}

/** Waits before each automatic re-check of a parked
 *  pending_verification attempt. BKASH_AUTO_RECHECK_DELAYS_MS
 *  overrides (tests use milliseconds). */
export function bkashAutoRecheckDelaysMs(): number[] {
  const raw = process.env.BKASH_AUTO_RECHECK_DELAYS_MS;
  if (raw !== undefined) {
    const parsed = raw
      .split(",")
      .filter((part) => part.trim() !== "")
      .map((part) => Number(part.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .slice(0, 10)
      .map((n) => Math.min(n, 3_600_000));
    if (parsed.length > 0 || raw.trim() === "") return parsed;
  }
  return [30_000, 60_000, 120_000, 300_000, 600_000];
}

// In-process auto-recheck: a parked attempt re-verifies itself with
// backoff instead of waiting for the owner to notice it in
// Settlement. Timers are unref'd (never hold the process open) and
// deduplicated per attempt; if the process restarts first, the
// attempt stays pending_verification and the Today/Settlement
// pending indicator is the honest fallback. A re-check settles only
// on the same fresh Completed query proof as the callback.
const autoRecheckTimers = new Map<number, ReturnType<typeof setTimeout>>();
const autoRecheckTries = new Map<number, number>();

export function bkashAutoRecheckScheduled(attemptId: number): boolean {
  return autoRecheckTimers.has(attemptId);
}

export function scheduleBkashAutoRecheck(attemptId: number): boolean {
  if (autoRecheckTimers.has(attemptId)) return false;
  const delays = bkashAutoRecheckDelaysMs();
  const tries = autoRecheckTries.get(attemptId) ?? 0;
  if (tries >= delays.length) return false;
  const timer = setTimeout(() => {
    autoRecheckTimers.delete(attemptId);
    autoRecheckTries.set(attemptId, tries + 1);
    void (async () => {
      try {
        const attempt = await getPaymentAttempt(attemptId);
        if (!attempt || attempt.status !== "pending_verification") {
          autoRecheckTries.delete(attemptId);
          return;
        }
        const outcome = await verifyBkashAttempt(attempt, { recheck: true });
        if (outcome.kind !== "retryable") autoRecheckTries.delete(attemptId);
      } catch {
        // Best-effort: the attempt remains pending_verification and
        // visible for the owner re-check; never crash the server
        // from a background timer.
      }
    })();
  }, delays[tries]);
  timer.unref?.();
  autoRecheckTimers.set(attemptId, timer);
  return true;
}

export type BkashQueryClass =
  | { kind: "completed"; trxID: string }
  | { kind: "retry"; reason: string }
  | { kind: "terminal"; reason: string; trxID?: string };

/** Classify ONE payment-status query answer for an attempt.
 *  Strict query-only proof: every field comes from the query
 *  response. 'completed' only for transactionStatus Completed, the
 *  exact attempt amount, a transaction ID, an explicit BDT currency,
 *  and (when present) this attempt's paymentID. 'terminal' only for
 *  a definitive Failed/Cancelled/Expired or a Completed mismatch.
 *  Everything else — pending, missing/unknown status, a coded error
 *  body (2033 …), an operational answer that does not name this
 *  payment — is 'retry': the answer is not known yet. */
export function classifyBkashQuery(
  queried: Record<string, unknown>,
  attempt: { amount: number; paymentID: string; operational: boolean }
): BkashQueryClass {
  const rawCode = queried.errorCode ?? queried.statusCode;
  const code =
    rawCode === undefined || rawCode === null || rawCode === "" ? "" : String(rawCode);
  if (code !== "" && code !== "0000") {
    const msg =
      typeof queried.errorMessage === "string"
        ? queried.errorMessage
        : typeof queried.statusMessage === "string"
          ? queried.statusMessage
          : "";
    return {
      kind: "retry",
      reason: `bKash could not confirm this payment yet (${code}${msg ? `: ${msg}` : ""}) — checking again`,
    };
  }
  const status = typeof queried.transactionStatus === "string" ? queried.transactionStatus : "";
  const queryPaymentID = typeof queried.paymentID === "string" ? queried.paymentID.trim() : "";
  if (attempt.operational && queryPaymentID !== attempt.paymentID) {
    return { kind: "retry", reason: "Payment identity requires provider verification" };
  }
  if (PENDING_STATUSES.has(status)) {
    return {
      kind: "retry",
      reason: `bKash reports the payment as ${status} — not completed yet`,
    };
  }
  if (TERMINAL_STATUSES.has(status)) {
    const trxID = typeof queried.trxID === "string" ? queried.trxID.trim() : "";
    return {
      kind: "terminal",
      reason: `bKash reports the payment as ${status}`,
      trxID: trxID || undefined,
    };
  }
  if (status !== "Completed") {
    // Missing or unrecognised status: bKash has not given a usable
    // answer. This used to be terminal — that is exactly how the
    // 2033 race stranded a completed payment. Retry, never fail.
    return {
      kind: "retry",
      reason: status
        ? `bKash reports the payment as ${status} — not completed yet`
        : "bKash has not confirmed this payment yet — checking again",
    };
  }
  const queryAmount = Number(queried.amount);
  // Trimmed: a whitespace-padded (or whitespace-only) trxID must not
  // be stored verbatim / pass as an ID — the stored record and the
  // callback answer carry the same canonical ID.
  const trxID = typeof queried.trxID === "string" ? queried.trxID.trim() : "";
  // P2 2f: currency must be EXPLICITLY 'BDT'. A missing (or
  // non-string) currency is "" — never silently defaulted to BDT.
  const currency = typeof queried.currency === "string" ? queried.currency : "";
  if (
    Number.isFinite(queryAmount) &&
    queryAmount === attempt.amount &&
    trxID !== "" &&
    currency === "BDT" &&
    (queryPaymentID === "" || queryPaymentID === attempt.paymentID)
  ) {
    return { kind: "completed", trxID };
  }
  const reason =
    !Number.isFinite(queryAmount) || queryAmount !== attempt.amount
      ? `bKash reports ${Number.isFinite(queryAmount) ? formatTaka(queryAmount) : "an unknown amount"} — expected ${formatTaka(attempt.amount)}`
      : trxID === ""
        ? "bKash reported no transaction ID"
        : currency === ""
          ? "bKash reported no currency — expected BDT"
          : queryPaymentID !== "" && queryPaymentID !== attempt.paymentID
            ? "bKash answered for a different payment"
            : `bKash reports currency ${currency} — expected BDT`;
  return { kind: "terminal", reason, trxID: trxID || undefined };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Already-verified answer carrying the STORED trxID, so a duplicate
 *  callback reports the transaction on record — never a fresh query
 *  value that could differ from what was stored. */
async function alreadyVerified(attempt: PaymentAttemptRow): Promise<BkashVerifyOutcome> {
  const fresh = attempt.bkash_payment_id
    ? await getPaymentAttemptByBkashId(attempt.bkash_payment_id).catch(() => null)
    : null;
  const trxID = (fresh?.bkash_trx_id ?? attempt.bkash_trx_id ?? "").trim();
  return { kind: "already-verified", attemptId: attempt.id, ...(trxID ? { trxID } : {}) };
}

export async function verifyBkashAttempt(
  attempt: PaymentAttemptRow,
  opts: { recheck?: boolean } = {}
): Promise<BkashVerifyOutcome> {
  if (attempt.status === "verified") {
    return alreadyVerified(attempt);
  }
  if (!attempt.bkash_payment_id) {
    return { kind: "failed", attemptId: attempt.id, reason: "payment attempt has no bKash paymentID" };
  }
  if (attempt.environment !== (bkashSandbox() ? "sandbox" : "operational"))
    return { kind: "retryable", attemptId: attempt.id, reason: "Provider environment changed. Owner review required." };
  const paymentID = attempt.bkash_payment_id;
  try {
    const idToken = await grantToken();
    // Execute runs so the payment completes at bKash and the attempt
    // is recorded as executed — its result is NEVER used to settle.
    // Only the query below decides. The transition is conditional
    // (never out of 'verified'): a duplicate callback that arrives
    // after a sibling verified the attempt must not reset it back.
    try {
      await executePayment(idToken, paymentID);
      await markPaymentAttemptExecuted(attempt.id);
    } catch (executeError) {
      // A first execute that cannot reach bKash leaves the payment's
      // state unknown: park retryable (the outer catch), as before.
      // But an attempt that already executed once — pending a
      // re-check, or failed and being recovered — may be REFUSED a
      // second execute precisely because the money already moved.
      // That refusal must not block the query, which is the proof.
      const freshStatus = (await getPaymentAttemptByBkashId(paymentID))?.status;
      if (freshStatus === "verified") {
        return alreadyVerified(attempt);
      }
      if (freshStatus === undefined || freshStatus === "created") throw executeError;
    }
    // Query with backoff: right after execute, bKash may not see its
    // own completed transaction yet (2033 "Transaction not found",
    // a pending status, or no status at all). Those answers retry
    // here instead of failing the attempt; only a definitive answer
    // (Completed, Failed/Cancelled/Expired, Completed mismatch)
    // stops the loop early.
    const delays = opts.recheck ? bkashRecheckRetryDelaysMs() : bkashQueryRetryDelaysMs();
    let classified: BkashQueryClass = {
      kind: "retry",
      reason: "bKash has not confirmed this payment yet — checking again",
    };
    for (let i = 0; i <= delays.length; i++) {
      try {
        const queried = await queryPayment(idToken, paymentID);
        classified = classifyBkashQuery(queried, {
          amount: attempt.amount,
          paymentID,
          operational: attempt.environment === "operational",
        });
      } catch (queryError) {
        // Thrown query failures include coded bKash errors (2033 …)
        // surfaced by lib/bkash.ts, network errors, and 5xx — all
        // "not known yet", all retryable.
        classified = {
          kind: "retry",
          reason:
            queryError instanceof Error
              ? queryError.message
              : "bKash verification failed.",
        };
      }
      if (classified.kind !== "retry" || i === delays.length) break;
      await sleep(delays[i]!);
    }
    // A sibling callback may have verified the attempt while this one
    // was talking to bKash — re-check before doing anything else.
    if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
      return alreadyVerified(attempt);
    }
    if (classified.kind === "retry" && attempt.status === "failed") {
      // A re-check of an already-failed attempt that still cannot
      // confirm must not resurrect it as "in progress" on Today /
      // Follow-up (2026-12-21 E2E). It stays failed — still listed
      // for owner re-check for a week, and a fresh Completed query
      // on a later re-check still settles it.
      await markPaymentAttemptFailed(attempt.id);
      return { kind: "failed", attemptId: attempt.id,
        reason: "bKash still has not confirmed this payment, so it stays marked failed — nothing was recorded. Re-check again later; if bKash then confirms it, it will be recorded." };
    }
    if (classified.kind === "retry") {
      // Still no definitive answer after the backoff window: park
      // retryable. The callback answers 502 so bKash retries, and
      // the owner can re-check from Settlement → bKash
      // reconciliation. Never failed on an unknown.
      await markPaymentAttemptPendingVerification(attempt.id);
      scheduleBkashAutoRecheck(attempt.id);
      return { kind: "retryable", attemptId: attempt.id, reason: classified.reason };
    }
    if (classified.kind === "terminal") {
      // Definitive outcome. Conditional as well: a sibling may have
      // verified meanwhile.
      if (!(await markPaymentAttemptFailed(attempt.id, classified.trxID))) {
        if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
          return alreadyVerified(attempt);
        }
      }
      return { kind: "failed", attemptId: attempt.id, reason: classified.reason };
    }
    const trxID = classified.trxID;
    const result = await settleBkashPaymentAtomic(attempt.id, attempt.invoice_id, attempt.amount, trxID);
    if (result.alreadyVerified) {
      return alreadyVerified(attempt);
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
    // The atomic step refused (e.g. the provider transaction was
    // already recorded under another attempt) — no payment was
    // recorded for this attempt, so this is a genuine failure.
    // If a sibling verified it in the meantime, say so — never mark
    // a verified attempt failed.
    if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
      return alreadyVerified(attempt);
    }
    await markPaymentAttemptFailed(attempt.id, trxID);
    return {
      kind: "failed",
      attemptId: attempt.id,
      reason: result.reason ?? "payment could not be settled",
    };
  } catch (e) {
    // Transient failure (network/timeout/5xx from bKash at grant or
    // a first execute): the payment's state is UNKNOWN, so the
    // attempt stays retryable — never failed on an error. The caller
    // answers 502 so the provider retries.
    if ((await getPaymentAttemptByBkashId(paymentID))?.status === "verified") {
      return alreadyVerified(attempt);
    }
    if (attempt.status === "failed") {
      await markPaymentAttemptFailed(attempt.id).catch(() => false);
      return { kind: "failed", attemptId: attempt.id,
        reason: "bKash could not be reached to re-check this payment, so it stays marked failed — nothing was recorded. Re-check again later." };
    }
    await markPaymentAttemptPendingVerification(attempt.id);
    scheduleBkashAutoRecheck(attempt.id);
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
      return NextResponse.json({ ok: true, attemptId: outcome.attemptId, alreadyVerified: true,
        ...(outcome.trxID ? { trxID: outcome.trxID } : {}) });
    case "failed":
      return NextResponse.json({ ok: false, error: outcome.reason, attemptId: outcome.attemptId });
    case "retryable":
      return NextResponse.json(
        { ok: false, error: outcome.reason, attemptId: outcome.attemptId, retryable: true,
          pendingVerification: true, autoRecheck: bkashAutoRecheckScheduled(outcome.attemptId) },
        { status: 502 }
      );
  }
}
