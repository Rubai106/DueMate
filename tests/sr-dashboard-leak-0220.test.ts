// v0.22.0 (security) — Next.js renders the dashboard layout and the page
// in parallel, so the layout's redirect does not stop a page from loading
// data: the page payload was streamed in the 307's body. Found in the
// v0.22.0 audit: an SR requesting /dashboard/settlement received the whole
// workspace's shop names and amounts in the redirect body. Every dashboard
// page must take its tenant from app/dashboard/tenant.ts, which returns no
// tenant (-1) for a session the layout sends away. Verified live by
// scripts/browser-check.mjs ("SR redirect body carries no workspace data").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const root = path.join(process.cwd(), "app", "dashboard");
const pages: string[] = [];
(function walk(dir: string) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else if (e.name === "page.tsx") pages.push(p);
  }
})(root);

test("the tenant helper gives no tenant to SR, must-change and signed-out sessions", () => {
  const src = readFileSync(path.join(root, "tenant.ts"), "utf8");
  assert.match(src, /me\.loggedIn && !me\.mustChangePassword && me\.role !== "sr"/);
  assert.match(src, /distributorId: allowed \? \(me\.distributorId \?\? 1\) : -1/);
});

test("no dashboard page reads the session itself — all go through tenant.ts", () => {
  assert.ok(pages.length >= 10, `found ${pages.length} pages`);
  for (const p of pages) {
    const src = readFileSync(p, "utf8");
    assert.doesNotMatch(src, /getMePayload|getSessionUser|resolveSession/, `${path.relative(process.cwd(), p)} must use dashboardSession/dashboardDistributorId`);
    // v0.25.0: a redirect-only page (old URL) reads no data and needs no tenant.
    if (/\bredirect\(/.test(src) && !/TopBar/.test(src)) { assert.doesNotMatch(src, /from "@\/lib\/db"/); continue; }
    assert.match(src, /dashboardSession\((\{ ?userId: true ?\})?\)|dashboardDistributorId\(\)/, `${path.relative(process.cwd(), p)} takes its tenant from tenant.ts`);
  }
});

test("v0.24.0: the opt-in user id is resolved only for a session the dashboard serves", () => {
  const src = readFileSync(path.join(root, "tenant.ts"), "utf8");
  assert.match(src, /const userId = allowed && opts\.userId \?/);
});

test("the TopBar shows counts only for a session the dashboard serves", () => {
  const src = readFileSync(path.join(root, "ui.tsx"), "utf8");
  assert.match(src, /const served = me\.loggedIn && !me\.mustChangePassword && me\.role !== "sr"/);
});
