import type { CloseOutReport } from "./intelligence-db.ts";

// One row per figure, shared by the CSV download and tests.
// Unknown figures stay null here and blank in CSV — never zero.
export function closeOutRows(r: CloseOutReport): [string, number | string | null][] {
  return [
    ["period_from", r.from],
    ["period_to", r.to],
    ["opening_outstanding_bdt", r.opening],
    ["opening_snapshot_date", r.openingSnapshotDate],
    ["new_invoices_bdt", r.newInvoices],
    ["verified_allocations_bdt", r.verifiedAllocations],
    ["approved_credits_bdt", r.approvedCredits],
    ["reversals_bdt", r.reversals],
    ["write_offs_bdt", r.writeOffs],
    ["pending_cash_bdt", r.pendingCash],
    ["pending_credits_bdt", r.pendingCredits],
    ["expected_closing_bdt", r.expectedClosing],
    ["actual_closing_bdt", r.actualClosing],
    ["closing_snapshot_date", r.closingSnapshotDate],
    ["discrepancy_bdt", r.discrepancy],
    ["reconciles", r.reconciles === null ? null : String(r.reconciles)],
    ["unallocated_confirmed_cash_bdt", r.unallocated],
    ["disputed_outstanding_bdt", r.disputedOutstanding],
    ["open_disputes", r.openDisputes],
  ];
}

