import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { getImportBatch } from "@/lib/db";
import { csvResponse, toCsv } from "@/lib/csv";

export const runtime = "nodejs";

// v0.22.0 — one import batch: every row's outcome. ?format=csv returns the
// full row report (created, already exists, invalid with reason) for Excel.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const id = positiveInt((await params).id) ?? 0;
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "batch id is required" }, { status: 400 });
  const batch = await getImportBatch(session.distributorId, id);
  if (!batch) return NextResponse.json({ error: "import batch not found" }, { status: 404 });
  if (new URL(req.url).searchParams.get("format") === "csv") {
    const label: Record<string, string> = { created: "Imported", already_exists: "Already in ledger — not changed", invalid: "Not imported — fix and re-upload" };
    return csvResponse(
      `duemate-import-${batch.id}-report.csv`,
      toCsv(
        ["row", "shop_name", "invoice_number", "amount_bdt", "due_date", "result", "reason"],
        batch.outcomes.map((o) => [o.row, o.shopName, o.number, o.amount, o.dueDate, label[o.outcome] ?? o.outcome, o.reason])
      )
    );
  }
  return NextResponse.json({ batch });
}
