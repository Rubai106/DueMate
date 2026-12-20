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
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("assigned_to_you_0140");



after(() => teardownTestSchema(schema, db));

await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["DueMate sample distributor"]);
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT DO NOTHING", ["Sample Distributor 2"]);
const shopA = await db.createShop("Assigned Shop A", "01710000090", 50000, 1);
const shopB = await db.createShop("Assigned Shop B", "01710000091", 50000, 2);
const invA = await db.createInvoice(shopA, "INV-AS1", 5000, "2026-12-20");
const invA2 = await db.createInvoice(shopA, "INV-AS2", 4000, "2026-12-20");
const invB = await db.createInvoice(shopB, "INV-AS3", 3000, "2026-12-20");

test("countAssignedOpenEscalations counts only the assignee's open cases, in their distributor", async () => {
  const e1 = await db.createEscalation(invA, "case for staff-a", "staff-a");
  const e2 = await db.createEscalation(invA2, "second case for staff-a", "staff-a");
  const e3 = await db.createEscalation(invA, "case for staff-b", "staff-b");
  const e4 = await db.createEscalation(invA, "unassigned case", "");
  const e5 = await db.createEscalation(invB, "distributor 2 case for staff-a", "staff-a");
  // One of staff-a's cases is DONE — it must stop counting.
  await db.getPool().query("UPDATE escalations SET status = 'DONE' WHERE id = $1", [e2]);

  assert.equal(await db.countAssignedOpenEscalations(1, "staff-a"), 1, "only e1 counts: e2 is DONE, e5 is another distributor");
  assert.equal(await db.countAssignedOpenEscalations(1, "staff-b"), 1, "e3 only");
  assert.equal(await db.countAssignedOpenEscalations(1, "staff-c"), 0, "unassigned-to-them is 0 — the unassigned case counts for nobody");
  assert.equal(await db.countAssignedOpenEscalations(2, "staff-a"), 1, "distributor 2 sees only its own case");
  assert.equal(await db.countAssignedOpenEscalations(2, "staff-b"), 0, "staff-b owns nothing in distributor 2");
});

test("the TopBar shows the count on every dashboard page and links to Disputes", () => {
  const src = readFileSync(new URL("../app/dashboard/ui.tsx", import.meta.url), "utf8");
  assert.match(src, /countAssignedToYou/, "the TopBar uses the scoped counter (escalations + assigned disputes, v0.25.7 D6)");
  assert.match(src, /Assigned to you \(\{\s*assigned\s*\}\)/, "the count renders as “Assigned to you (N)”");
  assert.match(src, /href="\/dashboard\/disputes\?filter=assigned"/, "the count links to the Disputes page");
  assert.match(src, /assigned > 0/, "owned cases are highlighted");
  // Every dashboard page renders the shared TopBar, so the count is
  // on every page — not just the overview.
  const pages = [
    "../app/dashboard/page.tsx",
    // v0.25.0: /dashboard/ledger only redirects to /dashboard/retailers.
    "../app/dashboard/retailers/page.tsx",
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
