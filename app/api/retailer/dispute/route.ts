import { positiveInt } from "@/lib/api-helpers";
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
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  const reason = String(body?.reason ?? "").trim();
  // v0.26.0 — no silent defaults for a financial dispute. The category
  // must be chosen (no "OTHER"/"WRONG_CHARGE" fallback), the retailer
  // must say whole or part, explain in their own words, and confirm on
  // a review screen; an accidental single tap can no longer open one.
  const category = String(body?.category ?? "").toUpperCase();
  // Ownership first: another shop's invoice is "not found" whatever else
  // the request carries, so nothing about it leaks through validation.
  if (!invoiceId) return NextResponse.json({ error: "Choose the invoice." }, { status: 400 });
  const invoice = (await retailerInvoices(retailer.shopId)).find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.shop_id !== retailer.shopId) {
    return NextResponse.json(
      { error: "that invoice does not belong to your shop" },
      { status: 403 }
    );
  }
  if (body?.confirmed !== true) {
    return NextResponse.json({ error: "Review the dispute and press Confirm to send it." }, { status: 400 });
  }
  if (!(DISPUTE_CATEGORIES as readonly string[]).includes(category)) {
    return NextResponse.json({ error: "Choose what is wrong with the bill." }, { status: 400 });
  }
  if (reason.length < 4 || reason.length > 300) {
    return NextResponse.json({ error: "Say what happened in 4–300 characters." }, { status: 400 });
  }
  const scope = String(body?.scope ?? "");
  if (scope !== "whole" && scope !== "part") {
    return NextResponse.json({ error: "Say whether you dispute the whole amount or only part of it." }, { status: 400 });
  }
  if (invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const disputedAmount = scope === "whole" ? null : parseTakaInput(body?.disputedAmount);
  if (scope === "part" && (!Number.isSafeInteger(disputedAmount) || (disputedAmount as number) <= 0))
    return NextResponse.json({ error: "The disputed amount must be a whole taka amount." }, { status: 400 });
  let id: number;
  try { id = await openDispute(invoiceId, reason, category as DisputeCategory, undefined, { openedBy: "retailer", disputedAmount }); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: /disputed amount/.test((e as Error).message) ? 400 : 409 }); }
  return NextResponse.json({ id, invoiceId, category, message: "Dispute open. The whole bill is paused — no payment will be asked for on any part of it until a person decides." }, { status: 201 });
}
