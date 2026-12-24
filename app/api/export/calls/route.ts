import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { canExport } from "@/lib/roles";
import { csvResponse, toCsv } from "@/lib/csv";
import { dhakaToday } from "@/lib/api-helpers";
import { callHistory, readCallFilter } from "@/lib/call-history";

export const runtime = "nodejs";

/** The call history as CSV, with the filters of the page (owner and
 *  accountant). What was said word for word is left out on purpose: it is
 *  erased after 90 days, and a file would outlive that. */
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  if (!canExport(session.role)) return NextResponse.json({ error: "only the owner or an accountant can export" }, { status: 403 });
  const rows = await callHistory(session.distributorId, readCallFilter(Object.fromEntries(new URL(req.url).searchParams)), 1, 20000);
  return csvResponse(`duemate-calls-${dhakaToday()}.csv`, toCsv(["date", "time", "shop", "bill", "by", "how", "result_as_said", "amount_said_bdt", "date_said", "state"],
    rows.map((r) => [r.day, new Date(r.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" }), r.shop, r.number ?? "", r.who, r.how, r.result, r.amount ?? "", r.date ?? "", r.review?.text ?? ""])));
}
