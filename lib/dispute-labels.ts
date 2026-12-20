// Pure dispute wording shared by staff and retailer surfaces (no DB
// imports, so client components can use it). The stored decision
// text starts with the outcome label ("Partly right — part of the
// balance to be corrected. <reason>"); surfaces that already show
// the outcome as a heading strip that prefix instead of printing
// "Partly right" twice.
export const DISPUTE_OUTCOME_PREFIXES = [
  "Retailer is right — balance to be corrected",
  "Partly right — part of the balance to be corrected",
  "Balance stands — explained to the retailer",
  "Withdrawn by the retailer",
] as const;

export function decisionTextWithoutOutcome(decision: string): string {
  const text = String(decision ?? "").trim();
  for (const prefix of DISPUTE_OUTCOME_PREFIXES) {
    if (text.startsWith(prefix)) {
      return text.slice(prefix.length).replace(/^[.\s—-]+/, "").trim() || text;
    }
  }
  return text;
}

/** Plain words for invoice/dispute/credit-note status codes, so a
 *  raw code (HISTORICAL_REVIEW, awaiting_retailer) never reaches a
 *  screen. Unknown codes read as spaced lower-case words. */
const STATUS_LABELS: Record<string, string> = {
  OPEN: "Open — still owed",
  SETTLED: "Settled — nothing owed",
  DISPUTED: "Disputed — not asked for",
  HISTORICAL_REVIEW: "Historical payment under review — held",
  ALLOCATION_REVIEW: "Allocation under review — held",
  DELIVERY_REVIEW: "Delivery under review — held",
  RETAILER_HOLD: "Collection paused at retailer's request — held",
  WRITTEN_OFF: "Written off",
  draft: "Draft",
  submitted: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  awaiting_retailer: "Waiting for the retailer's answer",
  confirmed: "Confirmed",
  declined: "Declined",
  LOCKED: "Confirmed commitment",
  KEPT: "Kept",
  BROKEN: "Missed",
  CLOSED: "Closed — invoice settled",
  TO_ARRANGE: "To arrange — not locked yet",
};

export function statusLabel(status: string | null | undefined): string {
  if (!status) return "";
  return STATUS_LABELS[status] ?? status.replaceAll("_", " ").toLowerCase();
}
