// Cap-threshold oracle (v0.17.0, F-09, option a — accept + document
// honestly): no response ever carries the cap, the locked total, or
// the room as a number, but WHICH options appear depends on the room
// — pay-in-full iff the amount fits, partial iff the room is positive
// but smaller than the amount, instalments iff the first instalment
// fits. A distributor staging invoices of varying amounts can infer
// the room by presence or absence, including room consumed by another
// distributor's locks. This is accepted and documented, not fixed:
// showing every option and refusing at lock time would offer promises
// the Lock then refuses. These tests pin both the mechanism and the
// disclosure, so neither can silently drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { promiseOptions } from "../lib/rules.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("cap_oracle_disclosure_0170");

function readDoc(p: string): string {
  return readFileSync(new URL(p, import.meta.url), "utf8");
}

test("README states the oracle honestly: options reveal the room by presence or absence", () => {
  const readme = readDoc("../README.md");
  assert.match(readme, /presence or absence/, "README names the presence/absence leak");
  assert.match(readme, /another distributor/, "README names the cross-distributor room");
  assert.match(readme, /never shown as a number|as a number/, "README states no figure ever appears");
});

test("DEPLOY.md carries the Cap privacy section with the three option conditions", () => {
  const deploy = readDoc("../DEPLOY.md");
  assert.match(deploy, /Cap privacy/, "DEPLOY.md has the Cap privacy section");
  assert.match(deploy, /pay-in-full only when/, "DEPLOY.md states the pay-in-full condition");
  assert.match(deploy, /partial only when/, "DEPLOY.md states the partial condition");
  assert.match(deploy, /instalments only when/, "DEPLOY.md states the instalment condition");
  assert.match(deploy, /accepted, not fixed/, "DEPLOY.md states the decision");
});

test("the mechanism the docs describe: option presence follows the room, no figures anywhere", () => {
  const shop = { weeklyCap: 50000, distributorName: "DueMate demo distributor" };
  // Room 20000 (locked 30000), invoice 25000: full does not fit,
  // partial does (room > 0), instalments do (first 8334 <= 20000).
  const wide = promiseOptions({ amount: 25000, dueDateISO: "2026-12-20" }, shop, 30000, "2026-12-01");
  assert.ok(!wide.options.some((o) => o.label.startsWith("Pay in full")), "full hidden when it does not fit");
  assert.ok(wide.options.some((o) => o.label.startsWith("Partial payment")), "partial shown while room is positive");
  assert.ok(wide.options.some((o) => o.installments !== undefined), "instalments shown while the first fits");
  // Room 5000 (locked 45000), invoice 25000: full hidden, partial
  // shown, instalments hidden (first 8334 > 5000).
  const narrow = promiseOptions({ amount: 25000, dueDateISO: "2026-12-20" }, shop, 45000, "2026-12-01");
  assert.ok(!narrow.options.some((o) => o.label.startsWith("Pay in full")), "full hidden");
  assert.ok(narrow.options.some((o) => o.label.startsWith("Partial payment")), "partial shown");
  assert.ok(!narrow.options.some((o) => o.installments !== undefined), "instalments hidden when the first does not fit");
  // No figure anywhere in either option list: no 20000, no 5000,
  // no 45000, no 30000.
  const allText = JSON.stringify(wide.options) + JSON.stringify(narrow.options);
  for (const figure of ["20000", "5000", "45000", "30000", "20,000", "5,000", "45,000", "30,000"]) {
    assert.ok(!allText.includes(figure), `no figure ${figure} in the options`);
  }
});
