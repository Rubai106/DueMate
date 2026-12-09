// v0.11.17 (final): plain-text actions ("linear lines") are proper buttons.
// Rubai: inside the website, especially inside the sign-in area, a few plain
// lines of text act as actions — they must look like buttons, never be
// removed, and must keep their destination/action. Source-level pins (the
// repo's established pattern for .tsx, which node --test cannot import)
// plus a project-wide sweep: no underlined plain-text action may exist
// anywhere under app/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("plain_text_actions_01117");

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches (same class as the v0.11.9
// render.yaml failure). Every source read in this file goes through here.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));
const allTsx: string[] = [];
(function walk(dir: string) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".tsx")) allTsx.push(p);
  }
})(path.join(process.cwd(), "app"));

test("v0.11.17: sign-in area actions in PolicyPanel are buttons, destinations kept", () => {
  const src = app("PolicyPanel.tsx");
  assert(!src.includes("underline"), "PolicyPanel still has underlined text");
  // "Change password →" still goes to /login, now a gold button.
  assert(src.includes('href="/login"'), "PolicyPanel lost a /login link");
  assert(src.includes("Change password →"), "Change password action is gone");
  assert(src.includes("Sign in →"), "Sign in action is gone");
  assert(src.includes("Sign out"), "Sign out action is gone");
  assert(src.includes("goldBtn"), "PolicyPanel has no gold button style");
  assert(src.includes("ghostBtn"), "PolicyPanel has no ghost button style");
  // Both /login links sit on a button class, not bare text.
  const loginLinks = src.match(/<a href="\/login" className=\{`?\$\{goldBtn\}[^>]*>/g) ?? [];
  assert(loginLinks.length >= 2, `expected both /login links on goldBtn, found ${loginLinks.length}`);
});

test("v0.11.17: retailer back link is a ghost button in both states", () => {
  const src = app("retailer/page.tsx");
  assert(!src.includes("underline"), "retailer page still has underlined text");
  // v0.15.1, Batch 4, audit J-P1-13: the back-link text lives in the
  // retailer dictionary now; the page renders it in both states.
  const dict = app("../lib/retailer-i18n.ts");
  assert(dict.includes("← Back to the distributor view"), "back link text is gone");
  assert(src.includes("{t.backLink}"), "the page renders the back link from the dictionary");
  // v0.16.0, P2 batch, audit J-P2-02: the ghost-button hover border
  // is the Vault gold token now (hover:border-vault-gold) — same
  // ghost button, same strength; only the token name changed.
  const ghost = 'inline-block rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-vault-gold hover:text-white';
  const count = src.split(ghost).length - 1;
  assert(count === 2, `expected the back link as a ghost button in both page states, found ${count}`);
});

test("v0.11.17: receipt verify back link is a ghost button", () => {
  const src = app("receipts/verify/page.tsx");
  assert(!src.includes("underline"), "receipt verify page still has underlined text");
  assert(src.includes("Back to DueMate"), "Back to DueMate link is gone");
  assert(src.includes('href="/"'), "Back to DueMate lost its destination");
  assert(src.includes("ghostBtn"), "receipt verify page has no ghost button style");
});

test("v0.11.17: dashboard settlement and receipt-check links are gold buttons", () => {
  const settle = app("dashboard/settlement/page.tsx");
  assert(!settle.includes("underline"), "settlement page still has underlined text");
  assert(settle.includes('href="#settlement-full"'), "Open settlement lost its anchor");
  assert(settle.includes("Open settlement →"), "Open settlement action is gone");
  assert(settle.includes("bg-vault-gold"), "Open settlement is not a gold button");
  const prom = app("dashboard/promises/page.tsx");
  assert(!prom.includes("underline"), "promises page still has underlined text");
  assert(prom.includes("Check this receipt — anyone can verify it"), "receipt-check action is gone");
  assert(prom.includes("receipts/verify?code="), "receipt-check lost its destination");
  assert(prom.includes("bg-vault-gold"), "receipt-check is not a gold button");
});

test("v0.11.17: ledger card section link is a gold button", () => {
  const src = app("LedgerCards.tsx");
  assert(!src.includes("underline"), "LedgerCards still has underlined text");
  assert(src.includes("Open in its section →"), "ledger section link is gone");
  assert(src.includes("href={c.href}"), "ledger section link lost its destination");
  assert(src.includes("bg-vault-gold"), "ledger section link is not a gold button");
});

test("v0.11.17: promise panel retry is a ghost button", () => {
  const src = app("PromisePanel.tsx");
  assert(!src.includes("underline"), "PromisePanel still has underlined text");
  assert(src.includes("Retry loading the ways to pay"), "retry action is gone");
  assert(src.includes("setOptionsError(null); setOptions([]); router.refresh();"), "retry lost its action");
  assert(src.includes("ghostBtn"), "PromisePanel retry is not on a button style");
});

test("v0.11.17: login page itself — every action is already a button", () => {
  const src = app("login/page.tsx");
  assert(!src.includes("underline"), "login page has underlined text");
  assert(!src.includes("Back to the dashboard"), "removed dashboard link is back on the login page");
  assert(src.includes("Sign in"), "Sign in button is gone");
  assert(src.includes("Go to the dashboard"), "Go to the dashboard button is gone");
  assert(src.includes("goldBtn"), "login page has no gold button style");
});

test("v0.11.17: project-wide sweep — no underlined text anywhere under app/", () => {
  const offenders = allTsx.filter((f) => readSrc(f).includes("underline"));
  assert(offenders.length === 0, `underlined text remains in: ${offenders.join(", ")}`);
});
