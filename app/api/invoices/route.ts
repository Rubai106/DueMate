import { isRealCalendarDate } from "@/lib/importRows";
import { NextResponse } from "next/server";
import { createInvoice, listInvoices, listShops } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { invoiceLimitGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.11.16, tenant isolation (review P0): a staff member lists only
// their own distributor's invoices, and an invoice they create must
// belong to one of their own distributor's shops — another
// distributor's shop answers 404, the same as a missing one.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json(await listInvoices(session.distributorId));
}

export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const shopId = Number(body?.shopId);
  const number = String(body?.number ?? "").trim();
  const amount = Number(body?.amount);
  const dueDate = String(body?.dueDate ?? "");
  if (!shopId || !number || !Number.isInteger(amount) || amount <= 0 || amount>2147483647 || !isRealCalendarDate(dueDate) || number.length>100) {
    return NextResponse.json({ error: "shopId, number, positive amount and dueDate (yyyy-mm-dd) are required" }, { status: 400 });
  }
  if (!(await listShops(session.distributorId)).some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  // v0.21.0: trial workspaces are capped at 100 invoices.
  const limit = await invoiceLimitGate(session.distributorId);
  if (!limit.ok) return NextResponse.json({ error: limit.error }, { status: limit.status });
  try {
    const id = await createInvoice(shopId, number, amount, dueDate);
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    // v0.21.1: numbers are unique per workspace (migration 0013), so this
    // only ever refers to the caller's own invoices.
    if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505") {
      return NextResponse.json({ error: "you already have an invoice with this number" }, { status: 409 });
    }
    throw e;
  }
}
