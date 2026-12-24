// Settings, Team, Plan, Practice: what these pages say must equal what the
// server does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { roi as serverRoi } from "../lib/intelligence.ts";
import { roi } from "../lib/roi.ts";
import { interpretTurn } from "../lib/browser-turns.ts";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

test("the calculator in the browser gives the same answers as roi() on the server", () => {
  for (const staff of [-2, 0, 2, NaN]) for (const reductionPct of [-5, 0, 25, 150]) for (const subscription of [null, 0, 900, -1]) for (const otherCost of [0, 500]) {
    const i = { staff, hoursPerMonth: 40, costPerHour: 200, reductionPct, subscription, otherCost };
    assert.deepEqual(roi(i), serverRoi(i), JSON.stringify(i));
  }
});

test("each suggested reply in Practice is read by the fixed rules as what its label says", () => {
  const src = read("app/LiveCall.tsx");
  const want: [string, string][] = [["হ্যাঁ", "yes"], ["এখন দিতে পারব না", "decline"], ["আমি টাকা দিয়ে দিয়েছি", "dispute"], ["বিলটা ভুল আছে", "dispute"], ["মালিকের সাথে কথা বলতে চাই", "human"], ["আর ফোন করবেন না", "stop"]];
  for (const [bn, intent] of want) {
    assert.ok(src.includes(`"${bn}"]`), `${bn} is offered`);
    assert.equal(interpretTurn(bn, "2026-12-24").intent, intent, bn);
  }
  assert.deepEqual(interpretTurn("আগামীকাল 5,000 টাকা দেব", "2026-12-24"), { intent: "proposal", amount: 5000, date: "2026-12-25" });
  assert.match(src, /onClick=\{\(\) => \{ setTyped\(bn\); reply\.current\?\.focus\(\); \}\}/, "a suggestion fills the box; it never sends");
});

test("the role grid takes its answers from the functions the server checks", () => {
  const src = read("app/dashboard/team/page.tsx");
  for (const [task, fn] of [["Confirm cash, so it counts as paid", "isOwner"], ["Decide problems with bills", "canDecideDisputes"], ["Check field visits", "canReviewFieldVisits"], ["See late bills and totals, and export", "canExport"], ["Manage the team, plan and settings", "isOwner"]])
    assert.ok(src.includes(`row("${task}", ${fn})`), task);
  assert.match(src, /canApproveAdjustment\(r, policy\.adjustment_approval\)/);
  assert.match(read("app/api/payments/cash/confirm/route.ts"), /requireAdminUser/);
});

test("Impact shows every measure once, and no figure for sample data", () => {
  const src = read("app/dashboard/impact/page.tsx"), keys = [...read("lib/impact.ts").matchAll(/^ {4}key: "(\w+)"/gm)].map((m) => m[1]);
  assert.equal(keys.length, 12);
  for (const k of keys) assert.ok(src.includes(`"${k}"`), k);
  assert.match(src, /Sample data is not measured/);
});
