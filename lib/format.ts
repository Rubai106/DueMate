// One formatter for every taka amount in the product (audit J-P2-07).
// Before this, the same 4-line function was copy-pasted into ~10 files
// and `toLocaleString("en-IN")` was inlined at ~20 more sites.
//
// The "en-IN" grouping (lakh/crore: 1,00,000) is a DELIBERATE choice, not
// an accident: it matches Bangladeshi convention for taka figures.
// Every amount renders identically before/after this consolidation —
// zero behaviour change.
export function formatTaka(n: number): string {
  return "৳" + Math.round(Number.isFinite(n) ? n : 0).toLocaleString("en-IN");
}
