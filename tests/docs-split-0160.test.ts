// J-P2-06 — docs: README/Changelog split + API-doc caveats.
// The README is a one-page product README; the version history lives in
// CHANGELOG.md; the media-stream caveat sits next to the `mode` parameter
// in CALLING_API.md; DEPLOY.md's current status is v0.16.0.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("docs_split_0160");

function readDoc(p: string): string {
  return readFileSync(new URL(p, import.meta.url), "utf8");
}

test("README is one page and links to the changelog, with no version entries in it", () => {
  const readme = readDoc("../README.md");
  assert.match(readme, /\[CHANGELOG\.md\]\(CHANGELOG\.md\)/, "README links to the changelog");
  assert.doesNotMatch(readme, /^v0\.\d+\.\d+ \(/m, "README carries no changelog entries");
  assert.ok(readme.split("\n").length <= 100, `README fits one page (got ${readme.split("\n").length} lines)`);
});

test("README records the vendored three.js version", () => {
  const readme = readDoc("../README.md");
  assert.match(readme, /three\.js.*r149/, "README names three.js r149");
  assert.match(readme, /public\/three\.min\.js/, "README names the vendored file");
  assert.match(readme, /never a CDN/, "README states it is never a CDN");
});

test("CHANGELOG holds the full version history, newest first", () => {
  const log = readDoc("../CHANGELOG.md");
  assert.match(log, /^v0\.16\.0 \(2026-12-04\)/m, "CHANGELOG starts with v0.16.0");
  assert.match(log, /^v0\.11\.16 \(2026-12-02\)/m, "CHANGELOG still holds the v0.11.16 entry");
  const first = log.indexOf("v0.16.0");
  const last = log.indexOf("v0.6.1");
  assert.ok(first < last, "newest first");
});

test("the media-stream caveat sits next to the mode parameter in CALLING_API.md", () => {
  const api = readDoc("../docs/CALLING_API.md");
  const lines = api.split("\n");
  const modeIdx = lines.findIndex((l) => l.includes('"mode": "media-stream"'));
  assert.ok(modeIdx >= 0, "the mode example exists");
  const window = lines.slice(modeIdx, modeIdx + 6).join("\n");
  assert.match(window, /unavailable on Render/, "the caveat is next to the mode parameter");
  assert.match(window, /DEPLOY\.md/, "the caveat points at DEPLOY.md");
});

test("DEPLOY.md current status is v0.16.0 and the receipt code length is right", () => {
  const deploy = readDoc("../DEPLOY.md");
  assert.match(deploy, /Current status \(v0\.16\.0/, "DEPLOY.md status is v0.16.0");
  assert.match(deploy, /DM-` \+ 16 random characters/, "receipt codes are DM- + 16 characters");
  assert.doesNotMatch(deploy, /DM-` \+ 6 random/, "the old 6-character receipt length is gone");
  assert.match(deploy, /scripts\/preflight\.mjs/, "DEPLOY.md names the preflight check");
});
