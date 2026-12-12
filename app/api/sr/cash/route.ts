import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { recordCashPaymentAtomic, recordFieldVisit, tenantInvoice } from "@/lib/db";
import { notYourShop, requireSr } from "@/lib/sr";
import { requireCsrf } from "@/lib/csrf";
import { positiveInt } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — an SR reports cash received at the shop. It is recorded as
// PENDING (not collected) until the owner confirms it in Settlement; the
// balance does not move. A retried request with the same key returns the
// first result (no second payment).
export async function POST(req: Request) {
  const g = await requireSr(req);
  if (g instanceof Response) return g;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId);
  const amount = positiveInt(body?.amount);
  if (!invoiceId || !amount) return NextResponse.json({ error: "choose the invoice and enter the amount received" }, { status: 400 });
  const invoice = await tenantInvoice(invoiceId, g.session.distributorId);
  if (!invoice || !g.shopIds.has(invoice.shop_id)) return notYourShop();
  const key = String(body?.idempotencyKey ?? "").trim().slice(0, 200) || randomUUID();
  const scopedKey = "sr:" + createHash("sha256").update(JSON.stringify([g.session.distributorId, g.session.id, invoiceId, key])).digest("hex");
  const receipt = String(body?.receipt ?? "").trim().slice(0, 80);
  const result = await recordCashPaymentAtomic(invoiceId, amount, "CASH", `CASH · reported by SR ${g.session.username}${receipt ? ` · receipt ${receipt}` : ""}`, scopedKey);
  if (!result.ok) return NextResponse.json({ error: result.reason }, { status: result.reason === "invoice not found" ? 404 : 409 });
  if (!result.duplicate) {
    await recordFieldVisit({ distributorId: g.session.distributorId, userId: g.session.id, shopId: invoice.shop_id, invoiceId,
      outcome: "payment_reported", proposedAmount: amount, proposedDate: null, note: receipt ? `receipt ${receipt}` : "" });
  }
  return NextResponse.json({ ok: true, duplicate: Boolean(result.duplicate), status: "pending_owner_check",
    message: "Recorded as cash waiting for the owner's check. The balance changes only after the owner confirms it." }, { status: result.duplicate ? 200 : 201 });
}
