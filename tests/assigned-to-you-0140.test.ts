// "Assigned to you" visible in the TopBar (audit J-P1-12, Batch 3 item 6).
//
// The count is the signed-in staff member's OPEN escalations, in
// their distributor only — DONE cases never count, an unassigned
// case counts for nobody, and staff never see another distributor's
// cases. It renders on every dashboard page because every one of
// them renders the shared TopBar.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-assigned-0140-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");

after(() => removeTestDir(dir, db));

const conn = db.getDb();
conn.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (1, ?)").run("DueMate demo distributor");
conn.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (2, ?)").run("Demo Distributor 2");
const shopA = db.createShop("Assigned Shop A", "01710000090", 50000, 1);
const shopB = db.createShop("Assigned Shop B", "01710000091", 50000, 2);
const invA = db.createInvoice(shopA, "INV-AS1", 5000, "2026-12-20");
const invA2 = db.createInvoice(shopA, "INV-AS2", 4000, "2026-12-20");
const invB = db.createInvoice(shopB, "INV-AS3", 3000, "2026-12-20");

test("countAssignedOpenEscalations counts only the assignee's open cases, in their distributor", () => {
  const e1 = db.createEscalation(invA, "case for staff-a", "staff-a");
  const e2 = db.createEscalation(invA2, "second case for staff-a", "staff-a");
  const e3 = db.createEscalation(invA, "case for staff-b", "staff-b");
  const e4 = db.createEscalation(invA, "unassigned case", "");
  const e5 = db.createEscalation(invB, "distributor 2 case for staff-a", "staff-a");
  // One of staff-a's cases is DONE — it must stop counting.
  db.getDb().prepare("UPDATE escalations SET status = 'DONE' WHERE id = ?").run(e2);

  assert.equal(db.countAssignedOpenEscalations(1, "staff-a"), 1, "only e1 counts: e2 is DONE, e5 is another distributor");
  assert.equal(db.countAssignedOpenEscalations(1, "staff-b"), 1, "e3 only");
  assert.equal(db.countAssignedOpenEscalations(1, "staff-c"), 0, "unassigned-to-them is 0 — the unassigned case counts for nobody");
  assert.equal(db.countAssignedOpenEscalations(2, "staff-a"), 1, "distributor 2 sees only its own case");
  assert.equal(db.countAssignedOpenEscalations(2, "staff-b"), 0, "staff-b owns nothing in distributor 2");
});

test("the TopBar shows the count on every dashboard page and links to Disputes", () => {
  const src = readFileSync(new URL("../app/dashboard/ui.tsx", import.meta.url), "utf8");
  assert.match(src, /countAssignedOpenEscalations/, "the TopBar uses the scoped counter");
  assert.match(src, /Assigned to you \(\{\s*assigned\s*\}\)/, "the count renders as “Assigned to you (N)”");
  assert.match(src, /href="\/dashboard\/disputes"/, "the count links to the Disputes page");
  assert.match(src, /assigned > 0/, "owned cases are highlighted");
  // Every dashboard page renders the shared TopBar, so the count is
  // on every page — not just the overview.
  const pages = [
    "../app/dashboard/page.tsx",
    "../app/dashboard/ledger/page.tsx",
    "../app/dashboard/queue/page.tsx",
    "../app/dashboard/promises/page.tsx",
    "../app/dashboard/settlement/page.tsx",
    "../app/dashboard/disputes/page.tsx",
    "../app/dashboard/add-records/page.tsx",
  ];
  for (const p of pages) {
    const page = readFileSync(new URL(p, import.meta.url), "utf8");
    assert.match(page, /<TopBar/, `${p} renders the TopBar`);
  }
});
