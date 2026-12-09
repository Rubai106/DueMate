// J-P2-11 — queue skip-reasons promotion + table scroll: the skip
// reasons are a visible section (never a <details>), the same
// explanation is not repeated in three places, and the Live table
// scrolls below ~560px.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("queue_skip_reasons_0160");

const readSrc = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");
const live = () => readSrc("app/AutoCallLive.tsx");

test("the skip reasons are a visible section, not a <details>", () => {
  const src = live();
  assert.doesNotMatch(src, /<details/, "no <details> left in the live call view");
  assert.match(src, /<section aria-label="Why the others were not called"/, "the skip reasons are a labelled visible section");
  assert.match(src, /Why the others were not called \(\{data\.skipped\.length\}\)/, "the section heading carries the count");
  assert.match(src, /data\.skipped\.map\(\(s\)/, "the section lists the skipped invoices with their reasons");
});

test("the skip-reasons explanation lives in one place only", () => {
  const src = live();
  // The preview box no longer repeats the skipped list — the visible
  // section below is the one home for skip reasons.
  const preview = src.match(/\{preview && \([\s\S]*?\)\}/);
  assert.ok(preview, "the preview box still exists");
  assert.doesNotMatch(preview![0], /preview\.skipped/, "the preview does not repeat the skipped list");
  // The empty state no longer re-explains the gating rules in prose.
  assert.doesNotMatch(src, /Invoices appear here once they are past due/, "the empty state does not re-explain the gating rules");
  assert.match(src, /Nothing due for an auto-call right now\./, "the empty state is one short line");
  // The three renderings are now one: count the skip-reasons lists.
  const lists = src.match(/skipped\.map\(\(s\)/g) ?? [];
  assert.equal(lists.length, 1, `exactly one skip-reasons list renders, found ${lists.length}`);
});

test("the Live table scrolls below ~560px", () => {
  const src = live();
  assert.match(src, /<div className="mt-2 overflow-x-auto">/, "the table sits in a horizontally scrolling wrapper");
  assert.match(src, /<table className="w-full min-w-\[560px\] text-sm">/, "the table keeps a 560px minimum width, so the wrapper scrolls instead of squeezing");
});
