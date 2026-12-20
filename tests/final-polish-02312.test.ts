// Final polish corrections (v0.23.12): snapshot refresh metadata,
// ledger collectible balances, settled search state, close-out
// invalid-date 400, mobile demo badge.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("final_polish_02312");
after(() => teardownTestSchema(schema, db));
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("A: snapshot refresh updates captured_at and definition_version", async () => {
  const intel = await import("../lib/intelligence-db.ts");
  const dist = (await db.getPool().query("SELECT id FROM distributors ORDER BY id LIMIT 1")).rows[0].id;
  const day = (await db.getPool().query("SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date::text AS day")).rows[0].day;
  const s1: any = await intel.captureSnapshot(dist, day, "test");
  // Simulate a stale row captured under an old definition long ago.
  await db.getPool().query(
    "UPDATE receivables_snapshots SET captured_at = now() - interval '2 days', definition_version = 1 WHERE distributor_id=$1 AND business_date=$2",
    [dist, day]
  );
  const s2: any = await intel.captureSnapshot(dist, day, "test", { refresh: true });
  assert.equal(Number(s2.definition_version), 2);
  assert.ok(new Date(s2.captured_at).getTime() > Date.now() - 60_000, "captured_at refreshed to now");
  assert.equal(s2.id, s1.id, "same row updated in place");
});

// v0.25.0: Retailers replaced the Ledger. Balances come from one definition
// (lib/money.ts): remaining = amount − verified payments − approved credit
// notes, and a settled bill is never counted as owed.
test("B: retailer balances use the accounting remainder (approved credit notes subtracted)", () => {
  const money = src("lib/money.ts");
  assert.match(money, /CASE WHEN f\.status = 'SETTLED' THEN 0 ELSE greatest\(f\.accounting_remainder, 0\) END AS remaining/);
  assert.match(src("app/dashboard/retailers/page.tsx"), /moneyByShop\(distributorId, todayISO\)/);
});

test("C: a search for a settled invoice still finds its retailer", () => {
  const page = src("app/dashboard/retailers/page.tsx");
  assert.match(page, /if \(query \|\| show === "all"\) return true;/, "a search shows every match, settled or not");
  assert.match(page, /const statusOf = shopStatusLabel;/, "the retailers list uses the shared status label");
  assert.match(src("lib/money.ts"), /if \(p\.owed <= 0\) return \{ text: "Nothing owed", tone: "grey" \}/, "a settled retailer reads Nothing owed, not paused");
});

test("D: close-out validates dates before deriving default range", () => {
  const route = src("app/api/close-out/route.ts");
  assert.ok(route.indexOf("isRealCalendarDate(toParam)") < route.indexOf("new Date(Date.parse"));
  assert.match(route, /status: 400/);
});

test("E: demo-data badge visible below 901px", () => {
  const ui = src("app/dashboard/ui.tsx");
  const badge = ui.slice(ui.indexOf("Sample data — seeded shops") - 400, ui.indexOf("Sample data — seeded shops"));
  assert.doesNotMatch(badge, /hidden[^"]*min-\[901px\]:/);
  // v0.25.0: a full-width banner on every screen size, not a small pill.
  assert.match(badge, /<p role="note" className="border-b/);
});
