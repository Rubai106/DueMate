import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { retailerInvoices, openDispute, DISPUTE_CATEGORIES, type DisputeCategory } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { shopWorkspace } from "@/lib/db";

export const runtime = "nodejs";

// Retailer-raised dispute: the retailer reports a problem with one of
// their own invoices. Identity is the retailer session opened by a
// signed one-time link (v0.11.0, Phase 1 item 1b) — the session's shop
// must own the invoice. No phone number is accepted, in the body or
// anywhere else: a phone number is not a credential. This is the
// retailer side of the generic staff-only /api/disputes route: the
// staff route takes no identity at all, so it must stay behind
// sign-in, while this one proves the caller is the shop before
// anything is frozen. A missing session is 401; another shop's
// invoice is 403, never a dispute.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkWs = await shopWorkspace(retailer.shopId);
  const bkGate = bkWs ? await bookkeepingGate(bkWs.distributor_id) : { ok: false, status: 404, error: "shop not found" };
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const reason = String(body?.reason ?? "").trim();
  const category = String(body?.category ?? "OTHER").toUpperCase();
  if (!invoiceId || !reason) {
    return NextResponse.json(
      { error: "Choose the invoice and give a reason." },
      { status: 400 }
    );
  }
  if (!(DISPUTE_CATEGORIES as readonly string[]).includes(category)) {
    return NextResponse.json(
      { error: `category must be one of ${DISPUTE_CATEGORIES.join(", ")}` },
      { status: 400 }
    );
  }
  const invoice = (await retailerInvoices(retailer.shopId)).find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.shop_id !== retailer.shopId) {
    return NextResponse.json(
      { error: "that invoice does not belong to your shop" },
      { status: 403 }
    );
  }
  if (invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  // v0.24.0: the retailer may dispute part of the balance.
  const disputedAmount = body?.disputedAmount === undefined || body?.disputedAmount === null || body?.disputedAmount === "" ? null : parseTakaInput(body.disputedAmount);
  if (disputedAmount !== null && (!Number.isSafeInteger(disputedAmount) || disputedAmount <= 0))
    return NextResponse.json({ error: "The disputed amount must be a whole taka amount." }, { status: 400 });
  let id: number;
  try { id = await openDispute(invoiceId, reason, category as DisputeCategory, undefined, { openedBy: "retailer", disputedAmount }); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: /disputed amount/.test((e as Error).message) ? 400 : 409 }); }
  return NextResponse.json({ id, invoiceId, category, message: "Dispute open. Payment asks are paused for this invoice." }, { status: 201 });
}
