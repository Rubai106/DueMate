import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { canExport } from "@/lib/roles";
import { csvResponse, toCsv } from "@/lib/csv";
import { dhakaToday } from "@/lib/api-helpers";
import { callHistory, readCallFilter, type CallRow } from "@/lib/call-history";

export const runtime = "nodejs";

/** The call history as CSV, with the filters of the page (owner and
 *  accountant). What was said word for word is left out on purpose: it is
 *  erased after 90 days, and a file would outlive that. */
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  if (!canExport(session.role)) return NextResponse.json({ error: "only the owner or an accountant can export" }, { status: 403 });
  const f = readCallFilter(Object.fromEntries(new URL(req.url).searchParams)), rows: CallRow[] = [];
  // Every row, however many: a file that stops early would look complete.
  for (let page = 1; ; page++) { const some = await callHistory(session.distributorId, f, page, 5000); rows.push(...some); if (some.length < 5000) break; }
  return csvResponse(`duemate-calls-${dhakaToday()}.csv`, toCsv(["date", "time", "shop", "bill", "by", "how", "result_as_said", "amount_said_bdt", "date_said", "next_try", "state"],
    rows.map((r) => [r.day, new Date(r.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" }), r.shop, r.number ?? "", r.who, r.how, r.result, r.amount ?? "", r.date ?? "", r.next ?? "", r.review?.text ?? ""])));
}
