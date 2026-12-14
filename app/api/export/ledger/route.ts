import { NextResponse } from "next/server";
import { exportLedgerRows } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { canExport } from "@/lib/roles";
import { csvResponse, toCsv } from "@/lib/csv";
import { dhakaToday } from "@/lib/api-helpers";

export const runtime = "nodejs";

// v0.22.0 — the workspace ledger as CSV (owner and accountant). Every
// component is its own column: face value, verified payments, approved
// credit notes, undisputed outstanding, disputed remainder, pending cash,
// pending credit notes, written off. Nothing is netted silently.
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  if (!canExport(session.role)) return NextResponse.json({ error: "only the owner or an accountant can export" }, { status: 403 });
  const asOf = dhakaToday();
  const rows = await exportLedgerRows(session.distributorId, asOf);
  const header = ["shop", "route", "invoice", "due_date", "days_overdue", "status", "face_value_bdt", "verified_paid_bdt",
    "approved_credits_bdt", "outstanding_undisputed_bdt", "disputed_remainder_bdt", "held_remainder_bdt", "remainder_bdt", "pending_cash_bdt", "pending_credits_bdt",
    "written_off_bdt", "shop_credit_limit_bdt", "import_batch"];
  return csvResponse(`duemate-ledger-${asOf}.csv`, toCsv(header, rows.map((r) => [
    r.shop, r.route ?? "", r.invoice, String(r.due_date).slice(0, 10), Number(r.days_overdue), r.status, Number(r.face_value),
    Number(r.verified_paid), Number(r.approved_credits), Number(r.outstanding), Number(r.disputed_remainder), Number(r.held_remainder), Number(r.remainder),
    Number(r.pending_cash), Number(r.pending_credits), Number(r.written_off), r.credit_limit === null ? "" : Number(r.credit_limit),
    r.import_batch_id ?? "",
  ])));
}
