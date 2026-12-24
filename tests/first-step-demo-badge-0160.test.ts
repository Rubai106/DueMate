// J-P2-10 — first-step card + demo badge conditional: the full
// import card shows only with zero invoices (otherwise one line),
// and the demo badge lives once in the shared TopBar, shown only
// on seeded demo data — never pasted per page, never unconditional.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const readSrc = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const dash = (p: string) => readSrc(path.join("app", "dashboard", p));
const BADGE = /Sample data\.<\/b> These shops and payments are not real/;

test("no page carries the old sample-data banner (removed at the owner's request)", () => {
  for (const f of ["ui.tsx", "page.tsx", "settlement/page.tsx"]) assert.doesNotMatch(dash(f), BADGE, f);
  assert.doesNotMatch(dash("page.tsx"), /isSampleScopeWorkspace/, "the Overview no longer checks the seed itself");
});

// v0.25.0: the separate "First step" card is replaced by the four-step
// setup checklist on Today (owner only, until done or dismissed), and an
// empty Retailers list shows "Add your first retailer" with the same link.
test("the first step for an empty workspace is the setup checklist, not a separate card", () => {
  const page = dash("page.tsx");
  assert.match(page, /showChecklist && workspace/, "the checklist shows while setup is unfinished");
  assert.match(page, /checklist\.some\(\(i\) => !i\.done\)/, "it hides once every step is done");
  assert.match(page, /href: "\/dashboard\/add-records"/, "Today links straight to adding retailers and invoices");
  assert.match(dash("retailers/page.tsx"), /Add your first retailer/, "an empty retailer list says what to do first");
});

test("every dashboard page renders the TopBar", () => {
  const pages: string[] = [];
  (function walk(dir: string) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "page.tsx") pages.push(p);
    }
  })(path.join(process.cwd(), "app", "dashboard"));
  // v0.25.0: redirect-only pages (old URLs) render nothing of their own.
  const redirectOnly = (s: string) => /\bredirect\(/.test(s) && !/TopBar/.test(s);
  for (let i = pages.length - 1; i >= 0; i--) if (redirectOnly(readFileSync(pages[i], "utf8"))) pages.splice(i, 1);
  assert.ok(pages.length >= 7, `expected the dashboard pages, found ${pages.length}`);
  for (const p of pages) {
    assert.match(readFileSync(p, "utf8").replace(/\r\n/g, "\n"), /<TopBar section=/, `${path.relative(process.cwd(), p)} renders the shared TopBar`);
  }
});
