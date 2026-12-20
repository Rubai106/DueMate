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

test("consent provenance requires version, scope and time",()=>{
  const at="2026-12-10T10:00:00Z";
  for(const channel of ["retailer-link","retailer-in-person","retailer-phone","seed-demo"]){
    assert.equal(consent.hasCallConsent({calls_allowed:1,channel}),false);
    assert.match(consent.consentVerdict({calls_allowed:1,channel}),/blocked/);
  }
  const grant={calls_allowed:1,channel:"retailer-link",scope:"ai-calls",consent_version:"1",consent_granted_at:at};
  assert.equal(consent.consentVerdict(grant),"Verified retailer consent");
  assert.equal(consent.consentVerdict({...grant,channel:"retailer-phone"}),"Staff-attested retailer consent");
  assert.equal(consent.hasCallConsent({...grant,withdrawn_at:at}),false);
  assert.equal(consent.hasCallConsent({...grant,channel:"staff-toggle"}),false);
  assert.equal(consent.hasCallConsent(undefined),false);
  assert.equal(consent.hasCallConsent({...grant,scope:"capacity"}),false);
});
test("policy and queue use the same consent verdict",()=>{
  assert.match(readSrc("app/dashboard/disputes/page.tsx"),/consentVerdict\(rec\)/);
  assert.match(readSrc("app/PolicyPanel.tsx"),/p\.verdict/);
});
// v0.25.0: the queue row shows one status; the follow-up page — where the
// Call button is — states how permission was given, in plain words, and a
// staff-only record is never labelled as the retailer's permission.
test("J-P1-07: the follow-up brief states how call permission was given, next to the Call button", () => {
  const page = readSrc("app/dashboard/follow-up/[invoiceId]/page.tsx");
  assert.match(page, /\["Call permission", CONSENT_TEXT\[c\.consent\]\]/, "the brief carries the permission line");
  assert.match(page, /retailer: "Allowed — the retailer said yes on their bill link"/);
  assert.match(page, /attested: "Allowed — the retailer agreed in person or on a call they started \(recorded by staff\)"/);
  assert.match(page, /incomplete: "Not given by the retailer \(staff-only record\)"/);
  const practice = readSrc("app/dashboard/practice/page.tsx");
  assert.match(practice, /consentLabel: gate\.label/, "the practice tools still carry the consent line (gate.label is consentVerdict)");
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
  assert.ok(call.includes("practiceConsentGate"), "the call gate must consult the recorded-grant rule (practiceConsentGate wraps consentKind/hasCallConsent)");
  assert.ok(!call.includes("getPermissions()"), "the call gate must not use the boolean permission map — only the full records carry the grant");
  assert.ok(!readSrc("lib/consent.ts").includes("THE STRICT OPTION IS NOT IMPLEMENTED"), "the open decision is closed: strict consent is implemented");
  assert.match(readSrc("lib/consent.ts"), /STRICT CONSENT IS NOW IMPLEMENTED/, "the code records that strict consent is implemented");
});
