// v0.16.0, P2 batch, audit J-P2-04 — cut the repeated explanations:
// the demo disclaimer three times on the Queue page, the payment-state
// legend in the Settlement header/intro/per-row meanings, the Lock
// privacy explanation in PromisePanel/the Promises intro/the lock
// verdict, and the landing's 140px section padding.
//
// Acceptance criteria (J-P2-04): each of the three repeated
// explanations appears once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches. Every source read in
// this file goes through here.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));

test("J-P2-04: the demo disclaimer appears once on the Queue page", () => {
  // v0.25.0: the demo lives on Follow-up · Practice, not the work queue.
  const page = app("dashboard/practice/page.tsx");
  const live = app("LiveCall.tsx");
  // The canonical one: the AI-demo section note (browser-only, no
  // provider yet, the call button is not a working call either).
  const count = (page.match(/Practice — browser only, not a phone call/g) ?? []).length;
  assert.equal(count, 1, `the demo disclaimer appears ${count} times on the queue page, expected 1`);
  assert.doesNotMatch(live, /Practice — browser only, not a phone call/, "the LiveCall panel no longer repeats it");
  // The sample-script note is a one-line pointer now, not a second
  // explanation — and it still says what it is.
  assert.match(page, /fixed wording, for training/, "the sample script is still labelled training material");
  assert.doesNotMatch(page, /It is not a call and not the demo/, "the sample note no longer re-explains the demo");
  assert.doesNotMatch(app("dashboard/queue/page.tsx"), /Practice — browser only/, "the work queue carries no demo");
});

test("J-P2-04: the payment-state legend appears once (per-row meanings gone)", () => {
  const page = app("dashboard/settlement/page.tsx");
  // The legend paragraph defines all four states in one place.
  for (const [state, words] of [
    ["Recorded", "Recorded — written down, counts for nothing yet"],
    ["Confirmed", "Confirmed — the owner confirmed the cash"],
    ["Matched", "Matched — verified and linked to an invoice"],
    ["Settled", "Settled — the payment closed the invoice"],
  ] as const) {
    assert.match(page, new RegExp(words), `the legend still defines ${state}`);
  }
  // No per-row meaning text any more — the row keeps its state pill.
  assert.doesNotMatch(page, /st\.meaning/, "no per-row meaning is rendered");
  assert.doesNotMatch(page, /it counts against what is still owed/, "the Matched meaning is not repeated per row");
  assert.doesNotMatch(page, /nothing more is owed on it/, "the Settled meaning is not repeated per row");
});

test("J-P2-04: the Lock privacy explanation appears once", () => {
  const panel = app("PromisePanel.tsx");
  const promises = app("dashboard/promises/page.tsx");
  // The canonical one: the Promises page intro (fullest version).
  // (The source spells the apostrophe as &apos; in JSX.)
  assert.match(promises, /never another distributor&apos;s promises, and never how much room is left/, "the Promises intro still explains the Lock privacy");
  assert.match(promises, /The limit figure itself is owner-only/, "the intro is honest that the owner can see the limit figure");
  // The panel no longer re-explains it, and the lock verdict no
  // longer carries the privacy line.
  assert.doesNotMatch(panel, /This screen never sees the cap/, "the panel intro repeat is gone");
  assert.doesNotMatch(panel, /This screen never sees the retailer's cap/, "the verdict no longer carries the privacy line");
  // v0.24.0: the staff verdict says a PROPOSAL was recorded, never that
  // a promise was locked — only the retailer confirms.
  assert.match(panel, /✓ Proposal recorded — it passes every Lock check\./, "the verdict is the proposal, not a lock");
  assert.doesNotMatch(panel, /✓ Locked — promise accepted/, "staff never see a lock acceptance");
});

test("J-P2-04: landing section padding is cut to the dashboard rhythm", () => {
  const landing = app("page.tsx") + app("Landing.tsx");
  assert.doesNotMatch(landing, /pt-\[140px\]/, "no 140px section gap remains");
  assert.doesNotMatch(landing, /pt-\[150px\]/, "no 150px CTA gap remains");
  const gaps = (landing.match(/pt-11 min-\[901px\]:pt-24/g) ?? []).length;
  assert.ok(gaps >= 4, `expected the cut sections to share one gap, found ${gaps}`);
});
