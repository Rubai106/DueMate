// v0.15.1, Batch 4 — consent honest-labelling (audit J-P1-07).
// The honest-labelling option: the product states plainly, wherever
// a call can be placed, how the permission to call was granted. A
// staff toggle is labelled exactly that — never as verified retailer
// consent.
//
// v0.19.0, item A1 — STRICT CONSENT IS NOW IMPLEMENTED (the last
// test in this file changed with that decision): the call gate
// requires a recorded retailer grant (consent version + timestamp),
// a staff toggle alone no longer authorises a call, and the seeded
// demo shops keep working only through their recorded demo grant
// (channel 'seed-demo', consent_version 'demo-1').
//
// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { removeTestDir } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("consent_labelling_0151");


const consent = await import("../lib/consent.ts");

after(() => teardownTestSchema(schema, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (p: string) => readFileSync(path.join(repoRoot, p), "utf8").replace(/\r\n/g, "\n");

test("J-P1-07: a retailer-channel grant is verified retailer consent", () => {
  assert.equal(
    consent.consentVerdict({ calls_allowed: 1, channel: "retailer-phone" }),
    "Verified retailer consent",
  );
  assert.equal(
    consent.consentVerdict({ calls_allowed: 1, channel: "retailer-in-person" }),
    "Verified retailer consent",
  );
});

test("J-P1-07: a staff toggle is labelled a staff-recorded grant, never retailer consent", () => {
  const line = consent.consentVerdict({ calls_allowed: 1, channel: "staff-toggle" });
  assert.equal(line, "Staff-recorded grant — not verified retailer consent");
  assert.ok(!/verified retailer consent/i.test(line.replace("not verified retailer consent", "")), "the line must not claim verified consent anywhere else");
});

test("J-P1-07: the demo seed is labelled a fixture, not consent", () => {
  assert.equal(
    consent.consentVerdict({ calls_allowed: 1, channel: "seed-demo" }),
    "Demo seed — a fixture, not consent",
  );
});

test("J-P1-07: no record, a revoked grant, or an unknown channel never reads as consent", () => {
  assert.equal(consent.consentVerdict(undefined), "No permission — calls blocked");
  assert.equal(consent.consentVerdict(null), "No permission — calls blocked");
  assert.equal(
    consent.consentVerdict({ calls_allowed: 0, channel: "retailer-phone" }),
    "No permission — calls blocked",
    "a revoked retailer grant is blocked, not consent",
  );
  assert.equal(
    consent.consentVerdict({ calls_allowed: 1, channel: "something-new" }),
    "Recorded grant — not verified retailer consent",
    "an unknown channel defaults to not-verified, never to verified",
  );
});

test("J-P1-07: the verdict follows the real permission records the app writes", async () => {
  const staffShop = await db.createShop("Staff Grant Store", "01710000011", 50000, 1);
  await db.setPermission(staffShop, true, { capturedBy: "demo-staff-d1", channel: "staff-toggle" });
  assert.equal(
    consent.consentVerdict((await db.getPermissionRecords()).get(staffShop)),
    "Staff-recorded grant — not verified retailer consent",
  );
  const seedShop = await db.createShop("Seed Fixture Store", "01710000012", 50000, 1);
  await db.setPermission(seedShop, true, { capturedBy: "seed", channel: "seed-demo" });
  assert.equal(
    consent.consentVerdict((await db.getPermissionRecords()).get(seedShop)),
    "Demo seed — a fixture, not consent",
  );
  const retailerShop = await db.createShop("Retailer Said Yes Store", "01710000013", 50000, 1);
  await db.setPermission(retailerShop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  assert.equal(
    consent.consentVerdict((await db.getPermissionRecords()).get(retailerShop)),
    "Verified retailer consent",
  );
  assert.ok(db.isRetailerVerifiedConsent((await db.getPermissionRecords()).get(retailerShop)), "the canonical helper agrees for the retailer channel");
  assert.equal(
    db.isRetailerVerifiedConsent((await db.getPermissionRecords()).get(staffShop)),
    false,
    "the canonical helper disagrees for the staff toggle — only the channel proves it",
  );
});

test("J-P1-07: the verdict wording matches PolicyPanel's provenance line", () => {
  // The same four verdicts live in two places by design: PolicyPanel
  // renders the full provenance line on the Disputes page (pinned by
  // tests/review-01116-demo-flow.test.ts), and lib/consent.ts renders
  // the one-line verdict wherever a call is placed. If the wording
  // changes, change both files.
  const helper = readSrc("lib/consent.ts");
  const panel = readSrc("app/PolicyPanel.tsx");
  for (const verdict of [
    "Verified retailer consent",
    "Demo seed — a fixture, not consent",
    "Staff-recorded grant — not verified retailer consent",
    "Recorded grant — not verified retailer consent",
  ]) {
    assert.ok(helper.includes(verdict), `lib/consent.ts must carry "${verdict}"`);
    assert.ok(panel.includes(verdict), `PolicyPanel.tsx must carry "${verdict}"`);
  }
});

test("J-P1-07: the queue page passes the consent line into rows and call controls", () => {
  const page = readSrc("app/dashboard/queue/page.tsx");
  assert.match(page, /getPermissionRecords/, "the queue page reads the full permission records");
  assert.match(page, /consentVerdict\(permissionRecords\.get\(q\.inv\.shop_id\)\)/, "each queue row carries its consent line");
  assert.match(page, /consentVerdict\(permissionRecords\.get\(shop\.id\)\)/, "each call control carries its consent line");
});

test("J-P1-07: the consent line renders on the queue row, next to the call button", () => {
  const queue = readSrc("app/PriorityQueue.tsx");
  assert.match(queue, /consentLabel: string/, "the queue row carries the consent line");
  assert.match(queue, /Consent — \{r\.consentLabel\}/, "the row renders the consent line");
  assert.ok(
    queue.indexOf("Consent — {r.consentLabel}") < queue.indexOf("<PhoneCallButton"),
    "the consent line sits above the call button on the row, not below it",
  );
});

test("J-P1-07: the consent line renders in the manual-call area too", () => {
  const panel = readSrc("app/CallPanel.tsx");
  assert.match(panel, /consentLabel: string/, "CallShop carries the consent line");
  assert.match(panel, /Consent — \{shop\.consentLabel\}/, "the sample script shows it under the shop picker");
  const live = readSrc("app/LiveCall.tsx");
  assert.match(live, /Consent — \{shop\.consentLabel\}/, "the live demo call shows it under the shop picker");
});

test("J-P1-07 / v0.19.0 A1: strict consent IS implemented — the gate requires a recorded retailer grant", () => {
  // Changed with the v0.19.0 strict-consent decision (was: "the
  // strict option is not implemented — the gate stays boolean, by
  // decision"). The gate now consults hasCallConsent — a staff
  // toggle alone does NOT authorise a call — and the seeded demo
  // shops keep working only through their recorded demo grant
  // (channel 'seed-demo', consent_version 'demo-1'). A silent
  // return to the boolean gate would let a staff toggle authorise
  // calls again, so this test pins the strict gate.
  const call = readSrc("lib/call.ts");
  assert.ok(call.includes("hasCallConsent"), "the call gate must consult the recorded-grant rule");
  assert.ok(!call.includes("getPermissions()"), "the call gate must not use the boolean permission map — only the full records carry the grant");
  assert.ok(!readSrc("lib/consent.ts").includes("THE STRICT OPTION IS NOT IMPLEMENTED"), "the open decision is closed: strict consent is implemented");
  assert.match(readSrc("lib/consent.ts"), /STRICT CONSENT IS NOW IMPLEMENTED/, "the code records that strict consent is implemented");
});
