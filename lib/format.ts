// One formatter for every taka amount in the product (audit J-P2-07).
// Before this, the same 4-line function was copy-pasted into ~10 files
// and `toLocaleString("en-IN")` was inlined at ~20 more sites.
//
// The "en-IN" grouping (lakh/crore: 1,00,000) is a DELIBERATE choice, not
// an accident: it matches Bangladeshi convention for taka figures.
// Every amount renders identically before/after this consolidation —
// zero behaviour change.
const GROUPED = new Intl.NumberFormat("en-IN"); // made once, used thousands of times a page
export function formatTaka(n: number): string {
  return "৳" + GROUPED.format(Math.round(Number.isFinite(n) ? n : 0));
}

/** A plain count in the same digit grouping, without the taka sign. */
export function formatCount(n: number): string {
  return GROUPED.format(Math.round(Number.isFinite(n) ? n : 0));
}

/** What an amount box keeps while someone types: Western or Bangla digits.
 *  Read the result with parseTakaInput, never Number(). */
export function takaDigits(typed: string): string {
  return typed.replace(/[^0-9০-৯]/g, "");
}

/** Parse a taka amount a person typed. People write "30,000" (and
 *  ৩০,০০০, "৳30,000", "30 000"); Number("30,000") is NaN, which used
 *  to surface as ৳NaN / a silently disabled button. Returns NaN for
 *  anything that is not a plain number, so existing validation
 *  still refuses it. */
export function parseTakaInput(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return NaN;
  const cleaned = value
    .replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 2534))
    .replace(/[৳,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}
