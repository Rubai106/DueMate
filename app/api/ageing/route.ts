import { NextResponse } from "next/server";
import { ageingInvoices, ageingReport, AGEING_BUCKETS, type AgeingBucket } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { dhakaToday, positiveInt } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { canViewOfficeReports } from "@/lib/roles";

export const runtime = "nodejs";

// v0.22.0 — overdue ageing by due date. ?route=<id|none>&sr=<id>&q=<shop>
// &status=OPEN|DISPUTED|HISTORICAL_REVIEW&bucket=<key>&sort=overdue|amount&page=<n>&from=yyyy-mm-dd&to=yyyy-mm-dd (due date)
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  // Office report (nav matrix): owner/accountant only — staff opening
  // the API directly get the same refusal as the hidden nav entry.
  if (!canViewOfficeReports(session.role))
    return NextResponse.json({ error: "only the owner or an accountant can view ageing" }, { status: 403 });
  const u = new URL(req.url).searchParams;
  const routeParam = u.get("route");
  const filter = {
    asOf: dhakaToday(),
    routeId: routeParam === "none" ? ("none" as const) : positiveInt(routeParam) ?? undefined,
    srUserId: positiveInt(u.get("sr")) ?? undefined,
    shopQuery: (u.get("q") ?? "").trim().slice(0, 80) || undefined,
    dueFrom: isRealCalendarDate(u.get("from") ?? "") ? u.get("from")! : undefined,
    dueTo: isRealCalendarDate(u.get("to") ?? "") ? u.get("to")! : undefined,
  };
  const bucket = AGEING_BUCKETS.some((b) => b.key === u.get("bucket")) ? (u.get("bucket") as AgeingBucket) : undefined;
  const status = ["OPEN", "DISPUTED", "HISTORICAL_REVIEW"].includes(u.get("status") ?? "") ? u.get("status")! : undefined;
  const page = positiveInt(u.get("page")) ?? 1;
  const [summary, list] = await Promise.all([
    ageingReport(session.distributorId, filter),
    ageingInvoices(session.distributorId, { ...filter, bucket, status }, u.get("sort") === "amount" ? "amount" : "overdue", 100, (page - 1) * 100),
  ]);
  return NextResponse.json({ asOf: filter.asOf, summary, invoices: list.rows, total: list.total, page, pageSize: 100 });
}
