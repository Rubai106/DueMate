// J-P2-06 — docs: README/Changelog split + API-doc caveats.
// The README is a one-page product README; the version history lives in
// CHANGELOG.md; the media-stream caveat sits next to the `mode` parameter
// in CALLING_API.md; DEPLOY.md's current status is v0.16.0.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

function readDoc(p: string): string {
  return readFileSync(new URL(p, import.meta.url), "utf8");
}

test("README is one page and links to the changelog, with no version entries in it", () => {
  const readme = readDoc("../README.md");
  assert.match(readme, /\[CHANGELOG\.md\]\(CHANGELOG\.md\)/, "README links to the changelog");
  assert.doesNotMatch(readme, /^v0\.\d+\.\d+ \(/m, "README carries no changelog entries");
  assert.ok(readme.split("\n").length <= 100, `README fits one page (got ${readme.split("\n").length} lines)`);
});

// The 3D coin left the home page, and its vendored library left with it.
test("no unused 3D library is shipped or described", () => {
  assert.ok(!existsSync(new URL("../public/three.min.js", import.meta.url)), "public/three.min.js is gone");
  assert.doesNotMatch(readDoc("../README.md"), /three\.js/, "README no longer mentions it");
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
  // v0.25.0: telephony docs are archived (automated calling is frozen).
  const api = readDoc("../docs/archive/CALLING_API.md");
  const lines = api.split("\n");
  const modeIdx = lines.findIndex((l) => l.includes('"mode": "media-stream"'));
  assert.ok(modeIdx >= 0, "the mode example exists");
  const window = lines.slice(modeIdx, modeIdx + 6).join("\n");
  assert.match(window, /unavailable on Render/, "the caveat is next to the mode parameter");
  assert.match(window, /DEPLOY\.md/, "the caveat points at DEPLOY.md");
});

test("DEPLOY.md identifies the release candidate and the receipt code length is right", () => {
  const deploy = readDoc("../DEPLOY.md");
  assert.match(deploy, /v0\.22\.1/, "release version");
  assert.match(deploy, /DM-` \+ 16 random characters/, "receipt codes are DM- + 16 characters");
  assert.doesNotMatch(deploy, /DM-` \+ 6 random/, "the old 6-character receipt length is gone");
  assert.match(deploy, /scripts\/preflight\.mjs/, "DEPLOY.md names the preflight check");
});
