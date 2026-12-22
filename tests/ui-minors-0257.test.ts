// UI minors (v0.25.7): add-invoice shop preselect + dropdown refresh,
// blank weekly limit stated, retailer link URL displayed / QR
// clickable, submit disabled over balance, find-invoice clear,
// assigned/human filter links, revoked invite hidden, ageing held
// label, Bangla receipt labels, chip contrast, copy typos.
// Source-contract tests: these are client components / server pages
// node --test cannot render, so the contracts are pinned in source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("add-invoice preselects the shop and the dropdown refreshes", () => {
  const shop = read("app/dashboard/shops/[id]/page.tsx");
  assert.match(shop, /href=\{`\/dashboard\/add-records\?shopId=\$\{p\.shop\.id\}`\}/, "retailer profile carries its shop");
  const page = read("app/dashboard/add-records/page.tsx");
  assert.match(page, /initialShopId=\{initialShopId\}/);
  assert.match(page, /shops\.some\(\(s\) => s\.id === wantedShopId\)/, "only own shops preselect");
  const forms = read("app/AddForms.tsx");
  assert.match(forms, /value=\{shopId \|\| ""\} onChange=/, "shop picker is controlled");
  assert.match(forms, /router\.replace\(`\/dashboard\/add-records\?shopId=\$\{Number\(data\.id\)\}`/, "new shop preselected after add");
  const panel = read("app/RetailerLinkPanel.tsx");
  assert.match(panel, /const selShopId = shops\.some/, "link panel dropdown survives refresh");
});

test("blank weekly limit states the ৳50,000 starting limit", () => {
  const forms = read("app/AddForms.tsx");
  assert.match(forms, /Blank = ৳50,000 starting limit/);
  assert.match(forms, /starting limit of ৳50,000 a week/);
});

test("retailer link URL is displayed and the QR is clickable", () => {
  const panel = read("app/RetailerLinkPanel.tsx");
  assert.match(panel, /href=\{link\}[^>]*>[\s\S]{0,200}?\{link\}<\/a>/);
  assert.match(panel, /aria-label="Open the retailer link \(same as scanning the QR code\)"/);
});

test("submit is disabled over balance (credit note + cash)", () => {
  const adj = read("app/AdjustmentsPanel.tsx");
  assert.match(adj, /const overBalance = !!picked && form\.amount !== "" && noteAmount > remainingOf\(picked\)/);
  assert.match(adj, /disabled=\{busy \|\| overBalance\}/);
  const settle = read("app/SettlementBlocks.tsx");
  assert.match(settle, /const cashOverBalance = !!cashSel && cashAmount !== "" && parseTakaInput\(cashAmount\) > cashSel\.remaining/);
  assert.match(settle, /!cashAmount \|\| cashOverBalance/);
});

test("find-invoice has a clear action", () => {
  const adj = read("app/AdjustmentsPanel.tsx");
  assert.match(adj, /setQuery\(""\); setFound\(\[\]\); setSearched\(null\); setPicked\(null\)/);
  assert.match(adj, />Clear<\/button>/);
});

test("assigned/human chips link to filtered disputes", () => {
  const ui = read("app/dashboard/ui.tsx");
  assert.match(ui, /href="\/dashboard\/disputes\?filter=assigned"/);
  assert.match(ui, /href="\/dashboard\/disputes\?filter=human"/);
  const page = read("app/dashboard/disputes/page.tsx");
  assert.match(page, /filter === "assigned" \? openCaseRows\.filter\(\(d\) => d\.assigned_to === meId\)/);
  assert.match(page, /filter === "assigned" \? escalationRows\.filter\(\(e\) => e\.assignee === meUsername\)/);
  assert.match(page, /filter === "human" \? " order-1"/, "human cases first");
});

test("revoked invite is hidden at once and its link box cleared", () => {
  const panel = read("app/admin/InvitePanel.tsx");
  assert.match(panel, /setInvites\(\(prev\) => prev\.filter\(\(i\) => i\.id !== invite\.id\)\)/);
  assert.match(panel, /setLink\(null\);\s*\n\s*setMsg\(`✓ Invite for/);
});

test("ageing held is labelled paused, human review included", () => {
  const page = read("app/dashboard/ageing/page.tsx");
  assert.match(page, /Held \(paused — not chased\)/);
  assert.match(page, /r\.human_help \? \["Held — human review", "stop"\]/);
  assert.doesNotMatch(page, /<th>Held<\/th>/);
});

test("receipt verify carries Bangla labels", () => {
  const page = read("app/receipts/verify/page.tsx");
  assert.match(page, /রসিদ যাচাই করুন/);
  assert.match(page, /Amount · টাকার পরিমাণ/);
  assert.match(page, /Valid receipt · সঠিক রসিদ/);
});

test("chips are readable and copy typos fixed", () => {
  const docs = read("app/docs/DocsClient.tsx");
  assert.match(docs, /text-\[#0f4a2c\]/);
  assert.match(docs, /text-\[#5c3f00\]/);
  assert.doesNotMatch(docs, /discretion, deciding/);
  assert.doesNotMatch(docs, /collectable excludes/);
  const settle = read("app/dashboard/settlement/page.tsx");
  assert.doesNotMatch(settle, /text-\[0\.6rem\]/, "no 9.6px chips");
});
