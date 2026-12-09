// J-P2-10 — first-step card + demo badge conditional: the full
// import card shows only with zero invoices (otherwise one line),
// and the demo badge lives once in the shared TopBar, shown only
// on seeded demo data — never pasted per page, never unconditional.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("first_step_demo_badge_0160");

const readSrc = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const dash = (p: string) => readSrc(path.join("app", "dashboard", p));
const BADGE = /Demo data — seeded shops · Sandbox payments/;

test("the demo badge lives once in the TopBar, gated on seeded data", async () => {
  const top = dash("ui.tsx");
  assert.match(top, BADGE, "the exact badge text is in the TopBar");
  assert.match(top, /isDemoSeedData\(me\.distributorId\)/, "the badge is gated on the signed-in distributor's seed state");
  assert.match(top, /me\.loggedIn && me\.distributorId !== undefined && await isDemoSeedData/, "the badge needs a signed-in distributor");
});

test("the Overview and Settlement pages carry no badge copy of their own", () => {
  assert.doesNotMatch(dash("page.tsx"), BADGE, "the Overview renders the badge through the TopBar only");
  assert.doesNotMatch(dash("settlement/page.tsx"), BADGE, "the Settlement page renders the badge through the TopBar only");
  assert.doesNotMatch(dash("page.tsx"), /isDemoSeedData/, "the Overview no longer checks the seed itself");
});

test("the first-step card shows only with zero invoices, else one line", () => {
  const page = dash("page.tsx");
  assert.match(page, /invoices\.length === 0 \? \(/, "the card is a branch on zero invoices");
  assert.match(page, /aria-label="First step"/, "the full card still exists for an empty distributor");
  // The collapsed line: one muted line with the same link, no card.
  assert.match(page, /Import a khata →/, "the collapsed line keeps the import link");
  const collapsed = page.match(/: \(\s*<p className="mt-3 text-sm text-vault-muted">[\s\S]*?Import a khata →[\s\S]*?<\/p>\s*\)/);
  assert.ok(collapsed, "the else branch is a single muted line, not a card");
  assert.doesNotMatch(collapsed![0], /aria-label="First step"/, "the collapsed line is not the card");
});

test("every dashboard page renders the TopBar, so the badge reaches them all", () => {
  const pages: string[] = [];
  (function walk(dir: string) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "page.tsx") pages.push(p);
    }
  })(path.join(process.cwd(), "app", "dashboard"));
  assert.ok(pages.length >= 7, `expected the dashboard pages, found ${pages.length}`);
  for (const p of pages) {
    assert.match(readFileSync(p, "utf8").replace(/\r\n/g, "\n"), /<TopBar section=/, `${path.relative(process.cwd(), p)} renders the shared TopBar`);
  }
});
