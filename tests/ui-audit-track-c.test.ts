// Track C screenshot audit (20 Dec 2026, every page at 1440px and 390px
// against a seeded local database): the scroll-shadow gradient painted a
// fade over the right column of every table/tab row even when nothing
// scrolled, and the evidence recent-invoices table forced sideways
// scrolling at 390px so the still-owed amounts were cut off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (p: string) => readFileSync(path.join(root, p), "utf8");

test("overflow-x-auto carries no always-on scroll-shadow fade", () => {
  const css = src("app/globals.css");
  const rule = css.match(/\.overflow-x-auto \{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /-webkit-overflow-scrolling: touch/);
  assert.doesNotMatch(rule, /linear-gradient/);
});

test("evidence recent-invoices table fits a 390px screen without sideways scrolling", () => {
  const page = src("app/dashboard/evidence/page.tsx");
  assert.doesNotMatch(page, /min-w-\[420px\]/);
});

test("counts read as singular/plural, not 1 entries / 1 dispute(s) / 1 users", () => {
  assert.doesNotMatch(src("app/dashboard/shops/[id]/page.tsx"), /\} entries\)/);
  assert.doesNotMatch(src("app/dashboard/close-out/page.tsx"), /dispute\(s\)/);
  assert.doesNotMatch(src("lib/shop-profile.ts"), /dispute\(s\)/);
  assert.doesNotMatch(src("app/admin/WorkspaceConsole.tsx"), /\} users/);
});

test("docs changelog names the current release line", () => {
  const docs = src("app/docs/DocsClient.tsx");
  assert.match(docs, /v0\.25\.2 — bKash Pay retry/);
  assert.match(docs, /v0\.25\.1 — bKash sandbox checkout/);
});
