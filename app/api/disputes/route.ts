import { positiveInt } from "@/lib/api-helpers";
import { tenantInvoice } from "@/lib/db";
import { parseTakaInput } from "@/lib/format";
import { NextResponse } from "next/server";
import { listInvoices, openDispute, DISPUTE_CATEGORIES, type DisputeCategory } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Open a dispute: the invoice flips to DISPUTED, which switches the
// Dispute-First Gate on — no payment asks, no new promises, until resolved.
// The problem is recorded with a structured category (MISSING_PAYMENT,
// RETURN, WRONG_CHARGE, OTHER) plus free-text detail — never free text alone.
// Staff-only: a retailer reporting a problem uses /api/retailer/dispute
// instead, which checks the shop's phone number first.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404, the same as a missing one.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  const reason = String(body?.reason ?? "").trim();
  const category = String(body?.category ?? "OTHER").toUpperCase();
  if (!invoiceId || !reason) {
    return NextResponse.json({ error: "Choose the invoice and give a reason." }, { status: 400 });
  }
  if (!(DISPUTE_CATEGORIES as readonly string[]).includes(category)) {
    return NextResponse.json(
      { error: `category must be one of ${DISPUTE_CATEGORIES.join(", ")}` },
      { status: 400 }
    );
  }
  const invoice = await tenantInvoice(invoiceId,session.distributorId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const disputedAmount = body?.disputedAmount === undefined || body?.disputedAmount === null || body?.disputedAmount === "" ? null : parseTakaInput(body.disputedAmount);
  if (disputedAmount !== null && (!Number.isSafeInteger(disputedAmount) || disputedAmount <= 0))
    return NextResponse.json({ error: "The disputed amount must be a whole taka amount." }, { status: 400 });
  let id: number;
  try { id = await openDispute(invoiceId, reason, category as DisputeCategory, undefined, { openedBy: `staff:${session.id}`, disputedAmount }); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: /disputed amount/.test((e as Error).message) ? 400 : 409 }); }
  return NextResponse.json({ id, invoiceId, category, message: "Dispute open. The whole bill is paused — no payment will be asked for on any part of it until a person decides." }, { status: 201 });
}
