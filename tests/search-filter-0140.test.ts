// Search + filter on Ledger and Queue (audit J-P1-10, Batch 3 item 4).
//
// Both lists filter client-side by shop name / invoice number through
// the shared matchesQuery() helper. The filter runs over the rows
// already rendered (no fetch), the Queue filters AFTER the sort so
// the rule order is the default and returns untouched when the
// filter clears, and the Queue rank shown is the row's place in the
// full queue — a filtered row never pretends to be rank 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matchesQuery } from "../lib/search-filter.ts";

test("matchesQuery: empty query matches everything", () => {
  assert.equal(matchesQuery("Alam Store INV-223", ""), true);
  assert.equal(matchesQuery("Alam Store INV-223", "   "), true);
});

test("matchesQuery: case-insensitive substring on shop name", () => {
  assert.equal(matchesQuery("Alam Store INV-223", "alam"), true);
  assert.equal(matchesQuery("Alam Store INV-223", "ALAM STORE"), true);
  assert.equal(matchesQuery("Alam Store INV-223", "store"), true);
});

test("matchesQuery: invoice number matches", () => {
  assert.equal(matchesQuery("Alam Store INV-223", "INV-223"), true);
  assert.equal(matchesQuery("Alam Store INV-223", "223"), true);
  assert.equal(matchesQuery("Alam Store INV-223", "inv-22"), true);
});

test("matchesQuery: no match, and stray whitespace is forgiven", () => {
  assert.equal(matchesQuery("Alam Store INV-223", "karim"), false);
  assert.equal(matchesQuery("Alam Store INV-223", "  alam  "), true);
  assert.equal(matchesQuery("Alam Store  INV-223", "alam store"), true);
});

test("Ledger has one search: shop, phone, or invoice number (server-side)", () => {
  const page = readFileSync(new URL("../app/dashboard/ledger/page.tsx", import.meta.url), "utf8");
  const cards = readFileSync(new URL("../app/LedgerCards.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(cards, /type="search"/, "no duplicate client-side search box");
  assert.match(page, /invoiceShopIds/, "invoice-number matching is preserved server-side");
  assert.match(page, /Search by shop, phone, or invoice number/, "the one search says what it covers");
  assert.match(page, /name="q"/, "the search input exists");
});

test("PriorityQueue filters after the sort, ranks from the full queue", () => {
  const src = readFileSync(new URL("../app/PriorityQueue.tsx", import.meta.url), "utf8");
  assert.match(src, /type="search"/, "a search input exists");
  assert.match(src, /matchesQuery\(`\$\{r\.shopName\} \$\{r\.number\}`/, "the filter covers shop name + invoice number");
  // The filter is applied to `sorted`, never before it.
  assert.match(src, /sorted\.filter\(\(r\) => matchesQuery/, "filtering happens after sorting");
  assert.match(src, /visible\.map/, "the list renders the filtered rows");
  assert.match(src, /rankOf\(r\)/, "the rank comes from the row's place in the full queue");
  // v0.21.3 (R3): the sort mode comes from the server (?sort=), which
  // orders the full candidate set before the display limit; the
  // component default is still rule order.
  assert.match(src, /sortMode = "rule"/, "rule order stays the default");
  assert.match(src, /Clear search/, "the filter can be cleared");
});
