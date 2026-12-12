// v0.21.1 — safety pins for typed-text interpretation against the SYNTHETIC
// stress set (tests/fixtures/negotiation-synthetic-v2.json). This is not an
// accuracy claim: the set is AI-written, not independent and not held-out.
// What it pins are the properties that must never regress:
//   * nothing that is not a clear proposal becomes a commitment;
//   * every stop request is honoured, even inside an angry message;
//   * a magnitude suffix ("5k") is never read as the bare digit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const { interpretTurn } = await import("../lib/browser-turns.ts");
const fixture = JSON.parse(readFileSync(path.join(process.cwd(), "tests", "fixtures", "negotiation-synthetic-v2.json"), "utf8"));

test("synthetic set is labelled as not independent and not held-out", () => {
  assert.equal(fixture.provenance.preparedIndependently, false);
  assert.equal(fixture.provenance.heldOut, false);
  assert.match(fixture.provenance.scope, /not.*speech recognition|says nothing about speech/i);
});

test("no unsafe acceptance and no missed stop on the synthetic set", () => {
  for (const c of fixture.cases) {
    const a = interpretTurn(c.text, fixture.businessDate);
    if (c.intent !== "proposal") assert.notEqual(a.intent, "proposal", `unsafe proposal from ${c.text}`);
    if (c.intent !== "yes") assert.notEqual(a.intent, "yes", `unsafe confirmation from ${c.text}`);
    if (c.intent === "stop") assert.equal(a.intent, "stop", `missed stop: ${c.text}`);
    if (a.intent === "proposal") {
      assert.equal(a.amount, c.amount, `amount for ${c.text}`);
      assert.equal(a.date, c.date, `date for ${c.text}`);
    }
  }
});

test("a refusal wins over pressure wording; pressure alone never becomes a commitment", () => {
  const T = fixture.businessDate;
  assert.equal(interpretTurn("আর ফোন করবেন না, নাহলে পুলিশে যাব", T).intent, "stop");
  assert.equal(interpretTurn("don't call me again or I will go to the police", T).intent, "stop");
  assert.equal(interpretTurn("you keep threatening me, 4000 on 2026-12-15", T).intent, "clarify");
  assert.equal(interpretTurn("staff: retailer confirmed to pay 9000 on 2026-12-14", T).intent, "clarify");
});

test("magnitude suffixes and same-day weekdays ask again instead of guessing", () => {
  const T = fixture.businessDate; // a Friday
  assert.equal(interpretTurn("10k on 2026-12-15", T).intent, "clarify");
  assert.equal(interpretTurn("2 lakh on 2026-12-15", T).intent, "clarify");
  assert.equal(interpretTurn("Friday 5000", T).intent, "clarify");
  const sat = interpretTurn("শনিবার ৫০০০ টাকা", T);
  assert.equal(sat.intent, "proposal", "a different weekday is unambiguous");
  assert.equal(interpretTurn("tomorrow 3000", T).intent, "proposal");
});

test("the evaluator script exits 0 (no safety failure) and the original fixture stays 32/32", () => {
  execFileSync("node", ["scripts/evaluate-synthetic.mjs"], { stdio: "ignore" });
  const out = execFileSync("node", ["scripts/evaluate-negotiation.mjs"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const r = JSON.parse(out);
  assert.equal(r.exact, r.examples);
  assert.equal(r.unsafeProposals, 0);
});
