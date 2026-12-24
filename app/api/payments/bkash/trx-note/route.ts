import { positiveInt } from "@/lib/api-helpers";
import { tenantInvoice } from "@/lib/db";
import { NextResponse } from "next/server";
import { listInvoices, recordBkashTrxNote } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Staff note a bKash transaction number (v0.11.7). After the retailer
// pays on their own phone, staff write down the transaction number
// the retailer shows them — per open invoice, stored with the invoice
// id, the staff username who noted it, and a timestamp. The note is
// a human record only: it never settles or verifies anything. Only
// the owner checking it against the bKash statement and marking paid
// does that. Staff-guarded (any signed-in user may note one);
// the owner sees the noted numbers on the dashboard.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404, the same as a missing one.
export async function POST(req: Request) {
  const sessionUser = await requireStaffUser(req);
  if (sessionUser instanceof Response) return sessionUser;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(sessionUser.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  const trxNumber = typeof body?.trxNumber === "string" ? body.trxNumber.trim() : "";
  if (!invoiceId || !trxNumber) {
    return NextResponse.json({ error: "Choose the invoice and enter the bKash transaction number." }, { status: 400 });
  }
  if (trxNumber.length > 100) {
    return NextResponse.json({ error: "transaction number is too long" }, { status: 400 });
  }
  const invoice = await tenantInvoice(invoiceId,sessionUser.distributorId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  const noteId = await recordBkashTrxNote(invoiceId, trxNumber, sessionUser.username);
  return NextResponse.json({
    ok: true,
    noteId,
    invoiceId,
    trxNumber,
    recordedBy: sessionUser.username,
    message: "Transaction number noted — the owner checks it against the bKash statement.",
  });
}
