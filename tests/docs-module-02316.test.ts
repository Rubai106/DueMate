// /docs module (v0.23.16): visibility rule + settings validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync, existsSync } from "node:fs";

register("./auth-hooks.mjs", import.meta.url);
const { docsVisible, validateDocsSettings, DEFAULT_DOCS_SETTINGS } =
  await import("../lib/docs-settings.ts");

const base = { ...DEFAULT_DOCS_SETTINGS };
const now = new Date("2026-12-15T12:00:00Z");

test("default is public now (June window would hide it during judging)", () => {
  assert.equal(docsVisible(base, now), true);
});
test("disabled hides /docs", () => {
  assert.equal(docsVisible({ ...base, enabled: false }, now), false);
});
test("before window start hides, inside shows, after end hides", () => {
  const s = { ...base, startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-26T23:59:00Z" };
  assert.equal(docsVisible(s, now), false);
  assert.equal(docsVisible(s, new Date("2026-12-24T00:00:00Z")), true);
  assert.equal(docsVisible(s, new Date("2026-12-27T00:00:00Z")), false);
});
test("validate rejects end before start and bad dates", () => {
  assert.throws(() => validateDocsSettings({ enabled: true, startsAt: "2026-12-26", endsAt: "2026-12-20" }));
  assert.throws(() => validateDocsSettings({ enabled: true, startsAt: "nope" }));
});
test("validate normalises empty window to null", () => {
  assert.deepEqual(validateDocsSettings({ enabled: true, startsAt: "", endsAt: null }),
    { enabled: true, startsAt: null, endsAt: null });
});
test("migration 0029 creates docs_settings default ON", () => {
  const m = readFileSync(new URL("../migrations/0029_docs_settings.js", import.meta.url), "utf8");
  assert.match(m, /docs_settings/);
  assert.match(m, /enabled BOOLEAN NOT NULL DEFAULT TRUE/);
});
test("/docs page + platform API exist and API is platform-admin gated", () => {
  assert.ok(existsSync(new URL("../app/docs/page.tsx", import.meta.url)));
  const api = readFileSync(new URL("../app/api/platform/docs-settings/route.ts", import.meta.url), "utf8");
  assert.match(api, /requirePlatformAdminUser/);
  assert.match(api, /requireCsrf/);
});
test("docs content is honest: no invented traction, team without fake emails", () => {
  const c = readFileSync(new URL("../app/docs/DocsClient.tsx", import.meta.url), "utf8");
  assert.match(c, /No pilot, no paying customers, no interviews yet/);
  assert.match(c, /SCREWERS/);
  assert.doesNotMatch(c, /@gmail|@example/);
});
