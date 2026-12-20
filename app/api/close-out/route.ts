import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { canExport } from "@/lib/roles";
import { closeOutReport } from "@/lib/intelligence-db";
import { closeOutRows } from "@/lib/close-out-export";
import { csvResponse, toCsv } from "@/lib/csv";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";

export const runtime = "nodejs";

// Period close-out download (owner/accountant). Same figures as the
// /dashboard/close-out page — one report function, two renderings.
// Unknown figures (missing snapshot) stay blank/null, never zero.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  if (!canExport(session.role)) {
    return NextResponse.json({ error: "only the owner or an accountant can export the close-out" }, { status: 403 });
  }
  const url = new URL(req.url);
  const toParam = url.searchParams.get("to");
  const fromParam = url.searchParams.get("from");
  // Validate BEFORE deriving the default range: an invalid `to`
  // used to reach Date.parse/toISOString and throw a 500.
  if ((toParam !== null && !isRealCalendarDate(toParam)) || (fromParam !== null && !isRealCalendarDate(fromParam))) {
    return NextResponse.json({ error: "from and to must be real dates with from before to" }, { status: 400 });
  }
  const to = toParam ?? dhakaToday();
  // Default period = last 30 days, same as the close-out page
  // (was from=to=today, which the from<to check then rejected).
  const from = fromParam
    ?? new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  if (!isRealCalendarDate(from) || !isRealCalendarDate(to) || from >= to) {
    return NextResponse.json({ error: "from and to must be real dates with from before to" }, { status: 400 });
  }
  if (to > dhakaToday()) {
    return NextResponse.json({ error: "the end date cannot be in the future" }, { status: 400 });
  }
  const report = await closeOutReport(session.distributorId, from, to);
  if (url.searchParams.get("format") === "csv") {
    return csvResponse(
      `duemate-close-out-${from}-to-${to}.csv`,
      toCsv(["figure", "value"], closeOutRows(report).map(([k, v]) => [k, v ?? ""]))
    );
  }
  return NextResponse.json({ closeOut: report });
}
