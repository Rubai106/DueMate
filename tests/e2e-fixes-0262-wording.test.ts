// v0.26.2 — wording/grammar/version only. A part dispute already froze
// the whole bill; these static assertions pin copy that says so, in
// retailer English + Bangla and on shop/admin screens, plus the
// grammar fixes and the Settings version stamp. No money logic here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("retailer EN+BN: part dispute pauses the whole bill until decided", () => {
  const i18n = read("lib/retailer-i18n.ts");
  assert.match(i18n, /The whole bill is paused — no payment will be asked for on any part of it until a person decides/);
  assert.match(i18n, /even if you dispute only part of it, the whole bill is paused/);
  assert.match(i18n, /Only part of it \(the whole bill still pauses until a person decides\)/);
  assert.match(i18n, /পুরো বিলটি স্থগিত আছে — একজন মানুষ সিদ্ধান্ত না দেওয়া পর্যন্ত এই বিলের কোনো অংশের টাকাই চাওয়া হবে না/);
  assert.match(i18n, /শুধু কিছু অংশ \(তবু সিদ্ধান্ত না হওয়া পর্যন্ত পুরো বিল স্থগিত থাকবে\)/);
  assert.doesNotMatch(i18n, /Payment asks are paused for this invoice/);
});

test("shop/admin + APIs say whole bill paused, not just the disputed part", () => {
  for (const f of ["app/api/disputes/route.ts", "app/api/retailer/dispute/route.ts"])
    assert.match(read(f), /Dispute open\. The whole bill is paused/, f);
  assert.match(read("app/FollowUpWorkflow.tsx"), /even if only part of it is disputed, nothing on it may be asked for until a person decides/);
  assert.match(read("lib/follow-up-case.ts"), /The whole bill is paused — nothing on any part of it may be asked for until a person decides/);
  assert.match(read("app/DisputeResolveCard.tsx"), /Open — whole bill paused until decided/);
  assert.match(read("app/dashboard/shops/[id]/page.tsx"), /whole bill paused until decided/);
  assert.match(read("app/dashboard/page.tsx"), /Dispute — bill paused/);
  assert.doesNotMatch(read("app/dashboard/page.tsx"), /Disputed part/);
});

test("credit-note search does not imply a disputed bill should appear", () => {
  const panel = read("app/AdjustmentsPanel.tsx");
  assert.match(panel, /No invoice that can take a credit note matches/);
  assert.match(panel, /A disputed or held bill does not appear here — the whole bill is paused until a person decides/);
  assert.doesNotMatch(panel, /No open or disputed invoice matches/);
});

test("grammar: disputed when opened vs still owed now; plurals; duplicate error", () => {
  assert.match(read("app/DisputeResolveCard.tsx"), /disputed when opened · .* still owed now/);
  assert.match(read("app/dashboard/shops/[id]/page.tsx"), /disputed when opened · .* still owed now/);
  assert.doesNotMatch(read("app/DisputeResolveCard.tsx"), /disputed of .* remaining/);
  assert.match(read("app/dashboard/retailers/page.tsx"),
    /\{rows\.length\} retailer\{rows\.length === 1 \? "" : "s"\}, most overdue first/);
  const intel = read("lib/intelligence-db.ts");
  assert.doesNotMatch(intel, /retailer\(s\)|invoice\(s\)|bill link\(s\)|shop\(s\)|follow-up\(s\)/);
  assert.match(intel, /plural\(shops, "retailer", "retailers"\)/);
  assert.match(intel, /plural\(real\(n\(r\?\.retailer_links\)\), "bill link", "bill links"\)/);
  const settings = read("app/dashboard/settings/page.tsx");
  assert.doesNotMatch(settings, /day\(s\)/);
  assert.match(read("app/api/invoices/route.ts"),
    /error: "You already have an invoice with this number\."/);
});

test("version stamp: package version, Settings footer reads it, changelogs entry", () => {
  const pkg = JSON.parse(read("package.json")) as { version: string };
  // v0.27.0 (UI/UX refresh) bumped the package; the v0.26.2 changelog
  // entries below must still be there.
  assert.equal(pkg.version, "0.27.2"); // v0.27.2 remaining-E2E fixes
  const settings = read("app/dashboard/settings/page.tsx");
  assert.match(settings, /import pkg from "\.\.\/\.\.\/\.\.\/package\.json"/);
  assert.match(settings, /<footer[^>]*>DueMate v\{pkg\.version\}<\/footer>/);
  for (const f of ["CHANGELOG.md", "docs/CHANGELOG.md"])
    assert.match(read(f), /## v0\.26\.2 — Wording, grammar and version stamp/, f);
  assert.match(read("app/docs/DocsClient.tsx"), /v0\.26\.2 — wording\/grammar/);
});
