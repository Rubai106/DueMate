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
  // v0.25.0: Retailers replaced the Ledger.
  const page = readFileSync(new URL("../app/dashboard/retailers/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /type="search"/, "no duplicate client-side search box");
  assert.match(page, /hitShops/, "invoice-number matching is preserved server-side");
  assert.match(page, /[Nn]ame, phone or invoice number/, "the one search says what it covers"); // v0.26.0 wording
  assert.match(page, /name="q"/, "the search input exists");
});

// v0.25.0: one server-side search over the whole queue, after ranking.
test("the queue searches after the ranking, over every bill, server-side", () => {
  const src = readFileSync(new URL("../app/dashboard/queue/page.tsx", import.meta.url), "utf8");
  // v0.26.0: reasons come from prioritise() and the order from orderWorklist(),
  // both over every unpaid bill before the search filter.
  assert.match(src, /prioritise\(input, todayISO\)/, "every unpaid bill is ranked first");
  assert.match(src, /orderWorklist\(rows\)[\s\S]*const ordered = orderedAll\.filter/, "ranking happens before the search filter");
  assert.match(src, /const ordered = orderedAll\.filter\(\(r\) => \{/, "filtering happens after ranking"); // v0.26.0
  assert.match(src, /matchesQuery\(`\$\{shopById\.get\(i\.shop_id\)\?\.name \?\? ""\} \$\{i\.number\}`, find\)/, "the search covers shop name + invoice number");
  assert.match(src, /ordered\.slice\(\(page - 1\) \* PAGE_SIZE, page \* PAGE_SIZE\)/, "paging comes after search, so nothing is hidden");
  assert.match(src, />Show all</, "the search can be cleared");
});
