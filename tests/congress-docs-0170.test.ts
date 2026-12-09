// Congress docs refresh (v0.17.0, F-10): the five Congress docs must
// carry the current version, the current verification status, and the
// verified 8 Dec 2026 Congress facts — update window 7–15 Dec (not
// 7–14), team-leader-only edit, Final Submission deadline 24 Dec
// 24:00 BST, YouTube demo (<=3 min) mandatory, six criteria with
// weights, final day 26 Dec DIU Ashulia 1 min transition + 3 min pitch
// + 1 min scoring, morning pre-judging 9:00–11:00, arrive by 07:15,
// SCREWERS qualified (portal announcement 24 Nov; the finalist list
// is alphabetical and unranked — never a rank). Nothing unverified
// may be claimed: no pilot, no measured impact, no live gateway, no
// production deploy. The test-count pin is a floor (>= 727), not an
// exact number, because later items in this cycle add tests; the
// literal count in the summary is set to the suite total at push time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("congress_docs_0170");

function readDoc(p: string): string {
  return readFileSync(new URL(p, import.meta.url), "utf8");
}

test("one-page summary: v0.17.0, current count, verified Congress facts, no rank, honest identity", () => {
  const s = readDoc("../CONGRESS/one-page-summary.md");
  assert.match(s, /v0\.17\.0/, "summary is v0.17.0");
  const count = s.match(/(\d+) automated tests passing/);
  assert.ok(count, "summary states a test count");
  assert.ok(Number(count[1]) >= 727, `count is at least 727 (got ${count[1]})`);
  assert.match(s, /Verified 8 December 2026/, "summary is verified 8 Dec 2026");
  assert.match(s, /1 min transition \+ 3 min pitch \+ 1 min scoring/, "final format is transition, not setup");
  assert.match(s, /Update window 7–15 December/, "update window is 7–15 Dec");
  assert.match(s, /team-leader-only edit/, "team-leader-only edit stated");
  assert.match(s, /Final Submission deadline 24 December 24:00 BST/, "Final Submission deadline stated");
  assert.match(s, /YouTube demo video \(3 minutes or less\) is mandatory/, "mandatory YouTube video stated");
  assert.match(s, /Innovation 20, Technical Execution 20, Business Model \+ Global Readiness 20, Real-World Impact \+ Ethical AI Compliance 20, Scalability \+ NRB Collaboration 10, Presentation 10/, "six criteria with weights");
  assert.match(s, /morning pre-judging 9:00–11:00, arrive by 07:15/, "pre-judging and arrival stated");
  assert.match(s, /alphabetical and unranked; no rank is claimed/, "no rank is claimed");
  assert.doesNotMatch(s, /#10 of 21|ranked #/, "no rank anywhere");
  assert.match(s, /retailer identity is the canonical phone number/, "identity model is the phone, not the old denial");
  assert.doesNotMatch(s, /no phone number is ever treated as identity/, "old identity denial is gone");
  assert.match(s, /What changed in v0\.17\.0/, "v0.17.0 changes section exists");
  assert.match(s, /final-day dates warning/i, "final-day dates warning noted");
});

test("demo video plan: v0.17.0, mandatory video, transition format, final-day pointer", () => {
  const p = readDoc("../CONGRESS/demo-video-plan.md");
  assert.match(p, /v0\.17\.0/, "plan is v0.17.0");
  assert.match(p, /1 min transition \+ 3 min pitch \+ 1 min scoring/, "final format is transition");
  assert.match(p, /mandatory YouTube demo video \(3 minutes or less\) for the Final Submission — deadline 24 December 24:00 BST/, "mandatory video + deadline stated");
  assert.match(p, /Retailer identity is the phone number/, "identity line fixed");
  assert.doesNotMatch(p, /No phone number is identity/, "old identity denial is gone");
  assert.match(p, /re-stage in week W52 per `CONGRESS\/lock-refusal-demo\.md`, "Final-day dates"/, "final-day pointer exists");
});

test("pitch rehearsal: v0.17.0, gateway line honest, final-day pointer", () => {
  const r = readDoc("../CONGRESS/pitch-rehearsal.md");
  assert.match(r, /v0\.17\.0/, "script is v0.17.0");
  assert.match(r, /has not run yet; it is next, on our own phone/, "gateway line is honest");
  assert.match(r, /the gateway test/, "gateway line names the test");
  assert.doesNotMatch(r, /the gateway test is running on our own phone/, "old gateway claim is gone");
  assert.match(r, /re-stage in week W52/, "final-day re-stage pointer exists");
});

test("lock-refusal runbook: re-verified 8 Dec, final-day dates, oracle honest limit", () => {
  const d = readDoc("../CONGRESS/lock-refusal-demo.md");
  assert.match(d, /re-verified 2026-12-08/, "runbook re-verified 8 Dec");
  assert.match(d, /Final-day dates \(read before 26 Dec\)/, "final-day dates section exists");
  assert.match(d, /the room would be the full ৳50,000 and the refusal would not fire/, "final-day failure mode stated");
  assert.match(d, /Re-verify this\s+exact sequence on final-day dates the morning of the final/, "morning re-verification required");
  assert.match(d, /Honest limit \(v0\.17\.0,\s+F-09\)/, "oracle honest limit noted");
});

test("gateway checklist: v0.17.0, PoC has not run yet", () => {
  const g = readDoc("../gateway/DEMO_DAY.md");
  assert.match(g, /v0\.17\.0/, "checklist is v0.17.0");
  assert.match(g, /the gateway is NOT integrated in v0\.17\.0/, "gateway not integrated in v0.17.0");
  assert.match(g, /has not run yet/, "PoC status is honest");
});
