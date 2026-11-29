import { NextResponse } from "next/server";
import { createInvoice, listInvoices } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(listInvoices());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const shopId = Number(body?.shopId);
  const number = String(body?.number ?? "").trim();
  const amount = Number(body?.amount);
  const dueDate = String(body?.dueDate ?? "");
  if (!shopId || !number || !Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return NextResponse.json({ error: "shopId, number, positive amount and dueDate (yyyy-mm-dd) are required" }, { status: 400 });
  }
  try {
    const id = createInvoice(shopId, number, amount, dueDate);
    return NextResponse.json({ id }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "invoice number must be unique" }, { status: 409 });
  }
}
