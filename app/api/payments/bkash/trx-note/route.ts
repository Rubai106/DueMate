import { NextResponse } from "next/server";
import { listInvoices, recordBkashTrxNote } from "@/lib/db";
import { requireStaff, getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

// Staff note a bKash transaction number (v0.11.7). After the retailer
// pays on their own phone, staff write down the transaction number
// the retailer shows them — per open invoice, stored with the invoice
// id, the staff username who noted it, and a timestamp. The note is
// a human record only: it never settles or verifies anything. Only
// the owner checking it against the bKash statement and marking paid
// does that. Staff-guarded (any signed-in user may note one);
// the owner sees the noted numbers on the dashboard.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return NextResponse.json({ error: "sign in required — staff sign in at /login" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const invoiceId = Number(body?.invoiceId);
  const trxNumber = typeof body?.trxNumber === "string" ? body.trxNumber.trim() : "";
  if (!invoiceId || !trxNumber) {
    return NextResponse.json({ error: "invoiceId and a transaction number are required" }, { status: 400 });
  }
  if (trxNumber.length > 100) {
    return NextResponse.json({ error: "transaction number is too long" }, { status: 400 });
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  const noteId = recordBkashTrxNote(invoiceId, trxNumber, sessionUser.username);
  return NextResponse.json({
    ok: true,
    noteId,
    invoiceId,
    trxNumber,
    recordedBy: sessionUser.username,
    message: "Transaction number noted — the owner checks it against the bKash statement.",
  });
}
