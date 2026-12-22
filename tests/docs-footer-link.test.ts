import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("homepage footer links Docs to /docs beside Privacy/Terms", () => {
  const page = readFileSync(new URL("../app/Landing.tsx", import.meta.url), "utf8");
  const footer = page.slice(page.indexOf('aria-label="Footer"'));
  assert.match(footer, /href="\/privacy"[\s\S]*href="\/terms"[\s\S]*href="\/docs"[\s\S]*>\s*Docs\s*</);
});
