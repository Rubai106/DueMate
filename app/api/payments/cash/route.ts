import { positiveInt } from "@/lib/api-helpers";
import { tenantInvoice } from "@/lib/db";
import { parseTakaInput } from "@/lib/format";
import { netFace } from "@/lib/db";
import { NextResponse } from "next/server";
import { legacyCashKey } from "@/lib/db";
import { createHash, randomUUID } from "node:crypto";
import { listInvoices, recordCashPaymentAtomic } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Cash RECORD (v0.11.7: staff record, owner confirms — this route no
// longer settles anything). Real money changes hands offline, so the
// signed-in staff member's own account records it — the recorder is
// the authenticated session user, never a free-text name from the
// client (v0.11.0, Phase 1 item 1a-ii: a client-supplied `authorizer`
// value is ignored entirely). The payment is stored UNMATCHED
// (matched = 0): it does NOT count toward the invoice's paid total
// and does NOT settle the invoice until the owner confirms it at
// POST /api/payments/cash/confirm. Partial payments accumulate as
// installments once confirmed; the invoice settles only when matched
// payments cover it in full. Paying MORE than the invoice still
// settles it on confirm (the money was received) but is reported as
// "overpaid" with the excess, never silently swallowed.
//
// IDEMPOTENCY (v0.11.0, Phase 2 item 2f): the client supplies an
// idempotency key as the `Idempotency-Key` header or the
// `idempotencyKey` body field (header wins). The key is stored UNIQUE
// on the payment row; a repeat submission with the same key returns
// the ORIGINAL result — same paymentId, same outcome — without
// inserting a second row. A key reused for a different invoice or
// amount is a 409, never a silent match. When the client sends no key
// the server generates one and returns it (header + body), so the
// client can retry the same submission safely. Payment insert +
// balance re-check happen in ONE transaction
// (recordCashPaymentAtomic), so a concurrent submission cannot
// record on a stale balance.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404, the same as a missing one. The recorder is the session user
// (requireStaffUser), never a second session resolution.
export async function POST(req: Request) {
  const sessionUser = await requireStaffUser(req);
  if (sessionUser instanceof Response) return sessionUser;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(sessionUser.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  const amount = parseTakaInput(body?.amount);
  if (!invoiceId || !Number.isInteger(amount) || amount <= 0 || amount>2147483647) {
    return NextResponse.json({ error: "Choose the invoice and enter the cash amount in whole taka." }, { status: 400 });
  }
  const invoice = await tenantInvoice(invoiceId,sessionUser.distributorId);
  if (!invoice) return NextResponse.json({ error: "That invoice was not found in your workspace." }, { status: 404 });
  // No OPEN pre-check here on purpose: a retry with the same key must
  // return the ORIGINAL result even after the first payment was
  // confirmed and settled the invoice. recordCashPaymentAtomic looks
  // the key up first (duplicate → original result) and only then
  // re-checks OPEN inside the transaction for genuinely new payments.
  const headerKey = (req.headers.get("idempotency-key") ?? "").trim();
  const bodyKey = String(body?.idempotencyKey ?? "").trim();
  const idempotencyKey = headerKey || bodyKey || randomUUID();
  if(idempotencyKey.length>200) return NextResponse.json({error:"Command key exceeds 200 characters"},{status:400});
  const legacy = await legacyCashKey(sessionUser.distributorId,sessionUser.username,"invoice",idempotencyKey);
  const scopedKey=legacy ? idempotencyKey : "rc2:" + createHash("sha256").update(JSON.stringify([sessionUser.distributorId,sessionUser.id,"invoice",idempotencyKey])).digest("hex");
  const result = await recordCashPaymentAtomic(
    invoiceId,
    amount,
    "CASH",
    `CASH · recorded by ${sessionUser.username}`,
    scopedKey
  );
  if (!result.ok) {
    const status = result.reason === "invoice not found" ? 404 : result.reason.startsWith("idempotency key") ? 409 : 409;
    return NextResponse.json({ error: result.reason }, { status });
  }
  const { outcome, excess, paidTotal } = result;
  return NextResponse.json(
    {
      outcome,
      paymentId: result.paymentId,
      duplicate: result.duplicate,
      idempotencyKey,
      recordedBy: sessionUser.username,
      paidTotal,
      remaining: Math.max(0, netFace(invoice) - paidTotal),
      excess,
      message:
        outcome === "pending"
          ? "Recorded — waiting for the owner to confirm before it counts as paid."
          : outcome === "overpaid"
            ? `Overpaid by ${formatTaka(excess)} — invoice settled, but ${formatTaka(excess)} too much was taken. Return or credit the excess.`
            : outcome === "settled"
              ? "Fully paid — invoice settled."
              : `Installment recorded. ${formatTaka((netFace(invoice) - paidTotal))} still outstanding.`,
    },
    { headers: { "Idempotency-Key": idempotencyKey } }
  );
}
