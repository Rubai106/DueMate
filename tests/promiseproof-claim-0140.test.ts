// Narrow the PromiseProof claim to the receipt artifact (audit
// J-P1-15, Batch 3 item 7 — copy only).
//
// The receipt artifact IS positive-only ("Voluntary · positive only
// · no score" on the receipt card itself), but the whole product is
// not: the staff call queue orders shops by overdue/size/history
// with a visible rank, and a broken promise costs the shop its
// kept-promises trust bonus. No product surface may claim "no
// ranking anywhere" for the whole product — the claim is narrowed to
// the artifact everywhere it appears, and the BROKEN close message
// (which said the shop "moves up the call queue" — backwards: losing
// the trust bonus drops it) now says what actually happens.
//
// NOT changed, by the task brief: the kept-promises trust bonus in
// prioritise() stays. Dropping it is the owner's decision; it is
// recorded open in FIX_REPORT.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("promiseproof_claim_0140");

test("no product surface claims 'no ranking anywhere' for the whole product", () => {
  const surfaces = [
    "../app/dashboard/promises/page.tsx",
    "../app/dashboard/queue/page.tsx",
    "../app/LandingClient.tsx",
    "../README.md",
    "../CONGRESS/pitch-rehearsal.md",
    "../CONGRESS/demo-video-plan.md",
    "../CONGRESS/one-page-summary.md",
  ];
  for (const p of surfaces) {
    const src = readFileSync(new URL(p, import.meta.url), "utf8");
    assert.doesNotMatch(src, /no ranking of retailers/i, `${p} must not claim no ranking of retailers`);
    assert.doesNotMatch(src, /No credit score, no ranking/i, `${p} must not claim "no credit score, no ranking"`);
    assert.doesNotMatch(src, /No credit score\. No ranking/i, `${p} must not claim "No credit score. No ranking."`);
  }
});

test("the narrowed claim names the artifact and the queue separately", () => {
  const rehearsal = readFileSync(new URL("../CONGRESS/pitch-rehearsal.md", import.meta.url), "utf8");
  assert.match(rehearsal, /PromiseProof itself is positive-only/, "the safeguards beat narrows the claim to the artifact");
  assert.match(rehearsal, /staff call queue is separately ordered by/, "the safeguards beat names the queue ordering");
  assert.match(rehearsal, /PromiseProof receipts carry no score/, "the Q&A narrows the claim the same way");
  const video = readFileSync(new URL("../CONGRESS/demo-video-plan.md", import.meta.url), "utf8");
  assert.match(video, /staff call queue is separately ordered by/, "the video plan narrows the on-screen claim");
  const summary = readFileSync(new URL("../CONGRESS/one-page-summary.md", import.meta.url), "utf8");
  assert.match(summary, /staff call queue orders invoices by urgency/, "the summary keeps its earlier narrowing");
});

test("the receipt card itself keeps the artifact claim", () => {
  const page = readFileSync(new URL("../app/dashboard/promises/page.tsx", import.meta.url), "utf8");
  assert.match(page, /Voluntary · positive only · no score/, "the receipt card still says what the artifact is");
});

test("the BROKEN close message states the real consequence", () => {
  const src = readFileSync(new URL("../app/api/promises/close/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /moves up the call queue/, "the backwards 'moves up' wording is gone");
  assert.match(src, /loses its kept-promise standing in the call queue/, "the message now says the shop loses its standing");
});

test("the kept-promises trust bonus stays in the queue ordering", () => {
  const rules = readFileSync(new URL("../lib/rules.ts", import.meta.url), "utf8");
  assert.match(
    rules,
    /keptPromises === inv\.totalPromises \? 5 : 0/,
    "the +5 trust bonus is still in prioritise() — dropping it is the owner's decision, not this item's"
  );
});
