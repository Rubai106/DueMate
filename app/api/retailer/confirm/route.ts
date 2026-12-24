import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { confirmCurrentBalance } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { shopWorkspace } from "@/lib/db";

export const runtime = "nodejs";

// Retailer balance confirmation: the retailer agrees an amount for one of
// their own invoices. Identity is the retailer session opened by a
// signed one-time link (v0.11.0, Phase 1 item 1b) — the session's shop
// must own the invoice. No phone number is accepted, in the body or
// anywhere else: a phone number is not a credential. This records an
// agreement, not a payment — money still moves through settlement.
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
  const amount = parseTakaInput(body?.amount);
  const note = String(body?.note ?? "").trim();
  const version = Number(body?.balanceVersion);
  if (!Number.isSafeInteger(invoiceId) || !Number.isSafeInteger(amount) || amount<=0 || !Number.isSafeInteger(version) || version<1 || note.length>500)
    return NextResponse.json({error:"Review the current balance and submit whole taka"},{status:400});
  const result=await confirmCurrentBalance(retailer.shopId,invoiceId,amount,version,note);
  return NextResponse.json(result,{status:result.status});
}
