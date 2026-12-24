// Second-overhaul frontend fixes (batch B) — static/source assertions:
// (5) in-person answer is staff-attested everywhere, typed amount needed
//     to decline as well as confirm;
// (8) money tables fit 390px (no min-width clipping, stacked ageing);
// (9) blocked Phone-call tab points at the inbound/visit tabs;
// (10) duplicate panels/selectors removed or merged;
// retailer English toggle translates the action buttons.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (p: string) => readFileSync(path.join(root, p), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(path.join(root, dir))) {
    const rel = path.join(dir, name);
    if (statSync(path.join(root, rel)).isDirectory()) {
      if (!rel.includes("evidence") && !rel.includes("archive")) walk(rel, out);
    } else if (/\.(tsx?|md)$/.test(name)) out.push(rel);
  }
  return out;
}

test("5: no UI/doc claims staff can never confirm or only the retailer confirms", () => {
  const banned = [
    /staff can never confirm/i,
    /staff still cannot confirm/i,
    /only the retailer confirms/i,
    /only the retailer can confirm/i,
    /types the amount themselves/i,
    /type the amount themselves/i,
    /retailer confirms in person by typing/i,
    /proposals withdrawable by staff, never confirmable/i,
  ];
  for (const file of [...walk("app"), ...walk("docs"), "README.md", "CHANGELOG.md"]) {
    const text = src(file);
    for (const re of banned) assert.doesNotMatch(text, re, `${file} still claims ${re}`);
  }
});

test("5: in-person wording is honest staff-attested with retailer present", () => {
  for (const file of [
    "README.md",
    "docs/SECURITY.md",
    "docs/API.md",
    "docs/CALLING-AND-CONFIRMATION.md",
    "docs/KNOWN-LIMITATIONS.md",
    "app/FollowUpWorkflow.tsx",
    "app/api/proposals/[id]/in-person/route.ts",
  ]) {
    assert.match(src(file), /staff-attested/i, `${file} must say staff-attested`);
    assert.match(src(file), /cannot verify who typed/i, `${file} must state the limit`);
  }
});

test("5: typed amount required for decline too, server and UI", () => {
  const route = src("app/api/proposals/[id]/in-person/route.ts");
  assert.doesNotMatch(route, /if \(decision === "confirm"\) \{\s*\n\s*const typed/);
  assert.match(route, /Both answers need the typed amount \(confirm AND decline\)/);
  assert.match(route, /if \(!typed \|\| Number\(typed\) !== Number\(p\.amount\)\)/);
  const ui = src("app/FollowUpWorkflow.tsx");
  assert.match(ui, /disabled=\{busy \|\| !typed\} onClick=\{\(\) => answer\("decline"\)\}/);
  assert.match(ui, /needed to confirm and to decline/);
});

test("8: global table CSS no longer clips the right column", () => {
  const css = src("app/globals.css");
  assert.doesNotMatch(css, /table \{\s*\n\s*display: block;/);
  assert.match(css, /\.overflow-x-auto \{/); // scroll affordance for wide tables
});

test("8: named money tables have no mobile min-width clipping", () => {
  for (const file of [
    "app/dashboard/retailers/page.tsx",
    "app/dashboard/shops/[id]/page.tsx",
    "app/dashboard/close-out/page.tsx",
    "app/dashboard/settings/page.tsx",
    "app/Landing.tsx",
  ]) {
    assert.doesNotMatch(src(file), /<table[^>]*min-w-\[/, `${file} table must fit 390px`);
  }
  // amounts stay whole, secondary columns yield instead
  assert.match(src("app/dashboard/retailers/page.tsx"), /hidden whitespace-nowrap pr-4 min-\[1400px\]:table-cell`\}>Last contact/); // v0.28.0: shown when there is room
  // v0.28.0: phones get stacked rows with the whole amount, not a table.
  assert.match(src("app/dashboard/retailers/page.tsx"), /<ul className="[^"]*sm:hidden">[\s\S]*formatTaka\(r\.p\.owed\)[\s\S]*hidden border-t border-hairline sm:table/);
  assert.match(src("app/dashboard/shops/[id]/page.tsx"), /<ul className="[^"]*sm:hidden">[\s\S]*formatTaka\(i\.remaining\)[\s\S]*hidden sm:table`[\s\S]*Paid and still owed/); // v0.28.0: stacked on phones, every column from sm
  assert.match(src("app/dashboard/close-out/page.tsx"), /\[overflow-wrap:anywhere\]/);
});

test("8: ageing stacks buckets and invoices on mobile with all amounts", () => {
  const ageing = src("app/dashboard/ageing/page.tsx");
  assert.match(ageing, /<ul className="grid gap-3 sm:hidden">/);
  assert.match(ageing, /Outstanding \(undisputed\)/);
  assert.match(ageing, /Still owed/);
  assert.match(ageing, /hidden overflow-x-auto sm:block/);
});

test("9: blocked phone tab offers inbound and visit recording, not a dead end", () => {
  const ui = src("app/FollowUpWorkflow.tsx");
  assert.match(ui, /They contacted us — record it/);
  assert.match(ui, /Shop visit — record it/);
  assert.match(ui, /setMode\("inbound"\)/);
  assert.match(ui, /setMode\("visit"\)/);
});

test("10: disputes legacy panel collapsed unless human review waits, duplicate sign-out gone, controls kept", () => {
  const page = src("app/dashboard/disputes/page.tsx");
  assert.doesNotMatch(page, /Responsible AI/);
  assert.match(page, /Contact permission, delivery rules and human review/);
  assert.match(page, /<details open=\{humanReviewCount > 0\} className=/);
  const panel = src("app/PolicyPanel.tsx");
  assert.doesNotMatch(panel, /Sign out/);
  assert.doesNotMatch(panel, /Staff access/);
  assert.doesNotMatch(panel, /scope \$\{p\.scope\}/);
  assert.match(panel, /Contact permission/);
  assert.match(panel, /Delivery rules/);
  assert.match(panel, /Escalate to a person/);
});

test("10: profile money rail drops zero rows and repeated definitions", () => {
  const profile = src("app/dashboard/shops/[id]/page.tsx");
  // One balance panel: owed, split by state, with zero parts left out. Money
  // that is not verified or not on a bill is listed apart and says so.
  assert.match(profile, />Owed<\/h2>[\s\S]*\{formatTaka\(m\.owed\)\}/);
  assert.match(profile, /value: m\.collectible - m\.overdue[\s\S]*\.filter\(\(x\) => x\.value > 0\)/);
  assert.match(profile, /Not taken off the balance yet/);
  assert.match(profile, /"Cash waiting to be confirmed", m\.reported/);
  assert.doesNotMatch(profile, /<dt title=\{help\}>\{label\}<span/);
  // The rail became the last tab: bills open first, contact is last.
  assert.match(profile, /<Tabs label="Sections" tabs=\{\[\s*\{ id: "invoices"[\s\S]*id: "contact"/);
  assert.match(src("app/dashboard/kit.tsx"), /<div className="grid min-w-0 gap-5">\{children\}<\/div>\s*<aside className="grid min-w-0/);
});

test("10: agreements has one shared commitment selector", () => {
  const panel = src("app/PromisePanel.tsx");
  assert.equal((panel.match(/lockedPromises\.map/g) ?? []).length, 1);
  assert.match(panel, /delivery and closing below act on this one/);
  assert.doesNotMatch(panel, /Promise to close out/);
  assert.doesNotMatch(panel, /selCloseId/);
});

test("retailer toggle: action buttons come from the language table", async () => {
  const i18n = await import("../lib/retailer-i18n.ts");
  const en = i18n.RETAILER_STRINGS.en;
  const bn = i18n.RETAILER_STRINGS.bn;
  for (const key of ["consentWithdrawButton", "consentStopped", "connectionError"] as const) {
    assert.ok(en[key].length > 0 && bn[key].length > 0, key);
    assert.doesNotMatch(en[key], /[\u0980-\u09FF]/, `${key} English must not contain Bangla`);
  }
  const actions = src("app/retailer/RetailerActions.tsx");
  assert.match(actions, /t\.consentWithdrawButton/);
  assert.doesNotMatch(actions, /Withdraw call permission"/); // no hardcoded bilingual button
  assert.doesNotMatch(actions, /Connection interrupted\. Please retry\."\)/);
});
