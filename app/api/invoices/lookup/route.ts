import { NextResponse } from "next/server";
import { lookupInvoices } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";

export const runtime = "nodejs";

// v0.22.0 — find an open or disputed invoice by number or shop name.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const query = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80);
  if (query.length < 1) return NextResponse.json({ invoices: [] });
  return NextResponse.json({ invoices: await lookupInvoices(session.distributorId, query) });
}
