import { NextResponse } from "next/server";
import { ageingInvoices, listFieldVisits } from "@/lib/db";
import { requireSr } from "@/lib/sr";
import { dhakaToday } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — the SR's task list: open and disputed invoices of THEIR shops
// only, most overdue first, plus their own visits today.
export async function GET(req: Request) {
  const g = await requireSr(req);
  if (g instanceof Response) return g;
  const shopIds = [...g.shopIds];
  if (shopIds.length === 0) return NextResponse.json({ invoices: [], total: 0, visits: [], note: "No route is assigned to you yet — ask the owner." });
  const list = await ageingInvoices(g.session.distributorId, { asOf: dhakaToday(), shopIds }, "overdue", 300, 0);
  const visits = await listFieldVisits(g.session.distributorId, { recordedBy: g.session.id, limit: 30 });
  return NextResponse.json({ invoices: list.rows, total: list.total, visits });
}
