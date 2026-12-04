// Consent provenance, in one plain line (v0.15.1, Batch 4, audit
// J-P1-07 — honest-labelling option): wherever a call can be placed,
// the row says how the permission to call was granted, in the same
// words everywhere. A staff toggle is labelled exactly that — never
// as verified retailer consent — because only a retailer channel
// (the retailer themself, by phone or in person) counts as retailer
// consent. The gate and the label agree: staff-attested consent is
// what the product runs on, and the product says so plainly instead
// of presenting a staff toggle as the retailer's own yes.
//
// THE STRICT OPTION IS NOT IMPLEMENTED: requiring a retailer-channel
// grant before the first call needs the owner's word and may block
// the demo's seeded shops. It stays open (see FIX_REPORT.md, Batch
// 4, item 5). This helper labels what the gate allows; it does not
// change what the gate allows.
//
// The four verdict strings are the same words as PolicyPanel.tsx's
// provenanceLine — that copy is pinned by
// tests/review-01116-demo-flow.test.ts, so the two copies are kept
// in sync by tests/consent-labelling-0151.test.ts, which asserts
// both files carry the same verdicts. If the wording changes, change
// both files and both tests.

/** The permission record fields this verdict reads. Structural, not
 *  the full PermissionRow from lib/db.ts — this module stays free of
 *  the database so the queue page, the call panels, and the tests can
 *  all use it without opening a DB. */
export interface ConsentRecord {
  calls_allowed: number;
  channel: string;
}

/** One plain line: how this shop's permission to call was granted.
 *  No record, or a revoked one, is "No permission — calls blocked"
 *  — the same words the call button already shows when it is greyed
 *  out, so the label and the button never disagree. */
export function consentVerdict(record: ConsentRecord | undefined | null): string {
  if (!record || record.calls_allowed !== 1) return "No permission — calls blocked";
  if (record.channel === "retailer-phone" || record.channel === "retailer-in-person") {
    return "Verified retailer consent";
  }
  if (record.channel === "seed-demo") return "Demo seed — a fixture, not consent";
  if (record.channel === "staff-toggle") return "Staff-recorded grant — not verified retailer consent";
  return "Recorded grant — not verified retailer consent";
}
