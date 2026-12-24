import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import {
  getPaymentAttempt,
  getPaymentReconciliation,
  applyPaymentReconciliation,
  resolvePaymentReconciliation,
  tenantInvoice,
} from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { verifyBkashAttempt, bkashVerifyResponse } from "@/lib/bkash-verify";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Owner-only bKash reconciliation (v0.11.7: was staff-only; verify /
// mark-paid is the owner's job alone — staff get 403, logged-out
// gets 401, via requireAdmin).
//
// v0.11.16, tenant isolation (review P0): the attempt or the
// reconciliation item must belong to the admin's own distributor —
// another distributor's attempt/item answers 404, the same as a
// missing one, so no other distributor's bKash money is ever
// re-verified or applied from here.
// Two actions, one endpoint:
//
// 1. Re-verify a retryable or failed attempt —
//    { "action": "reverify", "attemptId": 123 }
//    An attempt in 'pending_verification' can be re-verified: a
//    transient failure (network/timeout/5xx, or a query saying the
//    transaction is still pending) parked it there, and this runs the
//    exact same execute + query verification as the callback
//    (lib/bkash-verify.ts), so a retry settles exactly like the first
//    callback would have. A 'failed' attempt can be re-verified too:
//    a failed verdict can be wrong — the status query racing the
//    execute (2033 "Transaction not found") once terminally failed a
//    payment that had Completed at bKash, stranding the money. The
//    re-check settles ONLY on a fresh query saying Completed for the
//    exact amount; a genuinely failed/cancelled payment simply
//    fails again, and verified money that no longer fits the invoice
//    lands as an unmatched reconciliation item. Any other status is
//    a 409 — a verified attempt needs nothing, and a created/executed
//    one has not been verified yet (its callback is still expected,
//    or it never left bKash).
//
// 2. Resolve an open reconciliation item —
//    { "action": "resolve", "reconciliationId": 5,
//      "resolution": "apply" } — apply the unmatched payment to the
//      same invoice, but ONLY when room has opened: the invoice must
//      still be OPEN and the remaining balance must cover the amount
//      (checked atomically inside applyPaymentReconciliation). Room
//      opens when the invoice is corrected upward, or an earlier
//      matched payment is reversed. With no room yet the item stays
//      OPEN (409) for a later retry — never force-applied over the
//      balance.
//    { "action": "resolve", "reconciliationId": 5,
//      "resolution": "note", "note": "refunded to the retailer
//      offline on 2026-11-30" } — close the item with a note and no
//      ledger change (e.g. refunded offline, written off). The note
//      is required and is stored on the item, so its history says
//      HOW it closed.
export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const action = body?.action;
  // Tenant check, shared by both actions: the row's invoice must be
  // one of this admin's distributor's invoices.
  const invoiceIsMine = async (invoiceId: number) =>
    (await tenantInvoice(invoiceId, session.distributorId)) !== undefined;

  if (action === "reverify") {
    const attemptId = positiveInt(body?.attemptId) ?? 0;
    if (!attemptId) {
      return NextResponse.json({ error: "attemptId is required" }, { status: 400 });
    }
    const attempt = await getPaymentAttempt(attemptId);
    if (!attempt || !(await invoiceIsMine(attempt.invoice_id))) {
      return NextResponse.json({ error: "payment attempt not found" }, { status: 404 });
    }
    if (!attempt.bkash_payment_id) {
      return NextResponse.json(
        { error: "payment attempt has no bKash paymentID — it never reached bKash" },
        { status: 409 }
      );
    }
    if (attempt.status !== "pending_verification" && attempt.status !== "failed") {
      return NextResponse.json(
        { error: `payment attempt is ${attempt.status} — only a pending_verification or failed attempt can be re-verified` },
        { status: 409 }
      );
    }
    // Manual re-check: short query-retry window (lib/bkash-verify.ts
    // bkashRecheckRetryDelaysMs) — the owner is waiting on this
    // request, and anything still unknown parks and auto-rechecks.
    return bkashVerifyResponse(await verifyBkashAttempt(attempt, { recheck: true }));
  }

  if (action === "resolve") {
    const reconciliationId = positiveInt(body?.reconciliationId) ?? 0;
    if (!reconciliationId) {
      return NextResponse.json({ error: "reconciliationId is required" }, { status: 400 });
    }
    const rec = await getPaymentReconciliation(reconciliationId);
    if (!rec || !(await invoiceIsMine(rec.invoice_id))) {
      return NextResponse.json({ error: "reconciliation not found" }, { status: 404 });
    }
    if (rec.status !== "OPEN") {
      return NextResponse.json(
        { error: `reconciliation is ${rec.status.toLowerCase()}` },
        { status: 409 }
      );
    }
    const resolution = body?.resolution;
    if (resolution === "apply") {
      const result = await applyPaymentReconciliation(reconciliationId);
      if (!result.applied) {
        return NextResponse.json({ ok: false, error: result.reason }, { status: 409 });
      }
      return NextResponse.json({
        ok: true,
        applied: true,
        reconciliationId,
        paymentId: result.paymentId,
        settled: result.settled,
        remaining: result.remaining,
        invoiceStatus: result.invoiceStatus,
      });
    }
    if (resolution === "note") {
      const note = typeof body?.note === "string" ? body.note.trim() : "";
      if (!note) {
        return NextResponse.json(
          { error: "a note is required to resolve with a note — say how the money was handled" },
          { status: 400 }
        );
      }
      // v0.28.0 (FIN-6): false means another tab closed the item first, so
      // this note was not stored. Never answer "resolved" for it.
      if (!(await resolvePaymentReconciliation(reconciliationId, note))) {
        return NextResponse.json({ error: "this item was already resolved — refresh to see how" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, resolved: true, reconciliationId });
    }
    return NextResponse.json(
      { error: "resolution must be \"apply\" or \"note\"" },
      { status: 400 }
    );
  }

  return NextResponse.json(
    { error: "action must be \"reverify\" or \"resolve\"" },
    { status: 400 }
  );
}
