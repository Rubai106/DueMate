import { NextResponse } from "next/server";
import { ageingInvoices, listFieldVisits } from "@/lib/db";
import { requireSr } from "@/lib/sr";
import { visitsToday } from "@/lib/insights";
import { dhakaToday } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — the SR's task list: open and disputed invoices of THEIR shops
// only, most overdue first, plus their own visits today.
export async function GET(req: Request) {
  const g = await requireSr(req);
  if (g instanceof Response) return g;
  const shopIds = [...g.shopIds];
  if (shopIds.length === 0) return NextResponse.json({ invoices: [], total: 0, visits: [], today: { count: 0, shopIds: [] }, note: "No route is assigned to you yet — ask the owner." });
  const list = await ageingInvoices(g.session.distributorId, { asOf: dhakaToday(), shopIds }, "overdue", 300, 0);
  // Held bills (disputed, on hold, or with a person) rank after every
  // bill an SR may actually chase, however overdue they are.
  list.rows.sort((a, b) =>
    Number(a.status !== "OPEN" || a.human_help) - Number(b.status !== "OPEN" || b.human_help));
  const [visits, today] = await Promise.all([
    listFieldVisits(g.session.distributorId, { recordedBy: g.session.id, limit: 30 }),
    visitsToday(g.session.distributorId, g.session.id, dhakaToday())]);
  return NextResponse.json({ invoices: list.rows, total: list.total, visits, today });
}
