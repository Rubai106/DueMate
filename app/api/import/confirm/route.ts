import { NextResponse } from "next/server";
import { confirmImportAtomic, TrialLimitError } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import {
  ImportRequestValidationError,
  parseImportConfirmRequest,
} from "@/lib/importConfirmValidation";
import { importPlanLimits, bookkeepingGate } from "@/lib/workspace";
import { emitInvoiceCreatedSafe } from "@/lib/partner";
import { triggerWebhookDeliverySafe } from "@/lib/webhook-sender";

export const runtime = "nodejs";

// Save the human-confirmed rows. New shop names create shops (default cap
// ৳50,000, which the retailer can change). Duplicate invoice numbers are
// skipped and reported, never overwritten. A row that fails validation —
// including an impossible due date (2026-02-31 is not a real calendar
// date, v0.11.16 review item 6) — is NOT saved: it is listed in
// `errors` with its reason, so a malformed row fails clearly instead
// of being silently accepted. `skipped` stays the plain identifier
// list the ImportPanel already renders; `errors` carries the reasons.
//
// v0.12.0, §16 item 18 — ATOMIC: the whole batch goes through
// confirmImportAtomic (lib/db.ts): every row is validated first,
// then the inserts run in ONE transaction. A failed batch persists
// nothing partial (500, nothing saved); per-row problems are skipped
// with row-level reasons and the valid rows still save.
//
// v0.11.16, tenant isolation (review P0): every row lands in the
// caller's distributor — new shops are created there, and a shop name
// or invoice number that already exists under ANOTHER distributor is
// never matched or overwritten: a name match only counts inside this
// distributor, and an invoice number that exists anywhere else is
// skipped (invoice numbers are globally unique, so the insert would
// fail — it is reported as a skip, never a crash).
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  // v0.22.2: the browser guards are not a security boundary. Bound the
  // request bytes while streaming (before JSON parsing), cap the row
  // count, and strictly validate types/fields/lengths before any
  // database read or write. A structurally invalid batch is refused
  // whole and leaves shops, invoices, balances and import_batches
  // unchanged.
  let parsed;
  try {
    parsed = await parseImportConfirmRequest(req);
  } catch (e) {
    if (e instanceof ImportRequestValidationError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
  const { rows, sourceKind, sourceName, uncheckedRows: unchecked } = parsed;
  // v0.21.2 (final audit B6): a row the OCR was not sure about must be
  // checked by a person — edited, marked as checked, or removed — before
  // anything is saved. A batch that still carries one is refused whole.
  if (unchecked > 0) {
    return NextResponse.json(
      { error: `${unchecked} row(s) are still marked "not sure". Check, correct or remove them first — nothing was saved.` },
      { status: 400 }
    );
  }
  try {
    // Plan caps: imports run under the same shop/invoice caps as
    // manual entry (trial caps, or the assigned plan's), judged on
    // what would actually be created.
    const bk = await bookkeepingGate(session.distributorId);
    if (!bk.ok) return NextResponse.json({ error: bk.error }, { status: bk.status });
    const limits = await importPlanLimits(session.distributorId);
    // v0.22.0: every confirmed import is a recorded batch (who, when, file
    // name, content hash, per-row outcomes, totals). Identical content sent
    // again returns the earlier batch and writes nothing (409).
    const result = await confirmImportAtomic(rows, session.distributorId, limits, {
      createdBy: session.id,
      sourceKind,
      sourceName,
    });
    // v0.23.5: imported invoices emit invoice.created like manual
    // ones — after the import transaction has committed, one event
    // per created invoice, then one opportunistic drain.
    for (const inv of result.createdInvoices ?? []) {
      await emitInvoiceCreatedSafe({ distributorId: session.distributorId, invoice: inv });
    }
    if ((result.createdInvoices ?? []).length) void triggerWebhookDeliverySafe(session.distributorId);
    if (result.duplicateOf) {
      return NextResponse.json(
        {
          ...result,
          error: `This exact data was already imported (batch #${result.duplicateOf.batchId}, ${result.duplicateOf.rowsCreated} invoice(s), by ${result.duplicateOf.createdBy}). Nothing was imported again.`,
        },
        { status: 409 }
      );
    }
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ImportRequestValidationError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (e instanceof TrialLimitError) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    console.error("[DueMate] import failed", { distributorId: session.distributorId, code: (e as { code?: string })?.code });
    return NextResponse.json(
      { error: "Import failed — nothing was saved. Check the rows and try again." },
      { status: 500 }
    );
  }
}
