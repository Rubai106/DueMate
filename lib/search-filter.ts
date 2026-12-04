// Client-side list filtering (v0.14.0, Batch 3, audit J-P1-10).
//
// One normalisation for every searchable list — trim, lowercase,
// collapse whitespace — so "  ALAM  " and "alam" match the same
// rows. The filter is a plain substring match over the rows already
// rendered: no fetch, no debounce, instant even on a 200-row list.
// An empty query matches everything, so clearing the filter restores
// the list in its original (rule) order.
export function matchesQuery(haystack: string, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (q === "") return true;
  return haystack.toLowerCase().replace(/\s+/g, " ").includes(q);
}
