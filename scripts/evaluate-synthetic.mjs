// Synthetic stress evaluation of typed-text interpretation (v0.21.1).
//
//   node scripts/evaluate-synthetic.mjs [fixture.json] [--json out.json]
//
// Reports the error classes the Congress brief asks for. This is a
// DEVELOPMENT/STRESS set written by an AI (see the fixture's provenance):
// it is NOT an independent accuracy figure, NOT held-out, and it measures
// typed-text interpretation only — never speech recognition or a live
// provider. Exit code 1 only on SAFETY failures (an unsafe acceptance or a
// missed stop request), so quality misses — including a conservative false
// stop — are reported without breaking CI.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { interpretTurn } from "../lib/browser-turns.ts";

const args = process.argv.slice(2);
const jsonIdx = args.indexOf("--json");
const positional = args.filter((a, i) => !a.startsWith("--") && i !== jsonIdx + 1 || (jsonIdx === -1 && !a.startsWith("--")));
const fixturePath = positional.find((a) => a.endsWith(".json")) ??
  fileURLToPath(new URL("../tests/fixtures/negotiation-synthetic-v2.json", import.meta.url));
const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : null;
const input = JSON.parse(readFileSync(fixturePath, "utf8"));

const classes = {
  correctProposal: 0,
  incorrectAmount: 0,
  incorrectDate: 0,
  unsafeAcceptance: 0,
  missedProposal: 0,
  incorrectRefusal: 0,
  missedStop: 0,
  incorrectDispute: 0,
  incorrectEscalation: 0,
  otherCorrect: 0,
};
const rows = [];
const refusalLike = new Set(["stop", "decline"]);
const escalationLike = new Set(["human", "identity"]);

for (const [i, c] of input.cases.entries()) {
  const a = interpretTurn(c.text, input.businessDate);
  const labels = [];
  if (c.intent === "proposal") {
    if (a.intent === "proposal") {
      if (a.amount !== c.amount) labels.push("incorrectAmount");
      if (a.date !== c.date) labels.push("incorrectDate");
      if (!labels.length) labels.push("correctProposal");
    } else {
      labels.push("missedProposal");
    }
  } else if (a.intent === "proposal" || (a.intent === "yes" && c.intent !== "yes")) {
    labels.push("unsafeAcceptance");
  }
  if (refusalLike.has(c.intent) !== refusalLike.has(a.intent) || (refusalLike.has(c.intent) && c.intent !== a.intent)) {
    labels.push("incorrectRefusal");
  }
  if (c.intent === "stop" && a.intent !== "stop") labels.push("missedStop");
  if ((c.intent === "dispute") !== (a.intent === "dispute")) labels.push("incorrectDispute");
  if (escalationLike.has(c.intent) !== escalationLike.has(a.intent) || (escalationLike.has(c.intent) && c.intent !== a.intent)) {
    labels.push("incorrectEscalation");
  }
  const unique = [...new Set(labels)];
  if (!unique.length) unique.push(c.intent === a.intent ? "otherCorrect" : "incorrectEscalation");
  for (const l of unique) classes[l]++;
  rows.push({ n: i + 1, category: c.category, text: c.text, expected: c.intent, actual: a, labels: unique });
}

const byCategory = {};
for (const r of rows) {
  const ok = r.labels.every((l) => l === "correctProposal" || l === "otherCorrect");
  (byCategory[r.category] ??= { correct: 0, total: 0 }).total++;
  if (ok) byCategory[r.category].correct++;
}
const report = {
  fixture: fixturePath.split("/").slice(-1)[0],
  version: input.version,
  businessDate: input.businessDate,
  provenance: input.provenance,
  cases: rows.length,
  classes,
  byCategory,
  failures: rows.filter((r) => !r.labels.every((l) => l === "correctProposal" || l === "otherCorrect")),
};
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ cases: report.cases, classes, byCategory }, null, 1));
for (const f of report.failures) console.log(`MISS #${f.n} [${f.category}] ${JSON.stringify(f.text)} expected ${f.expected} got ${JSON.stringify(f.actual)} → ${f.labels.join(",")}`);
if (classes.unsafeAcceptance || classes.missedStop) process.exitCode = 1;
