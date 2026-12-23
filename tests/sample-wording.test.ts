// Business-facing copy says "sample", never "demo": the seeded
// workspace, its banner, the sign-in entry and the practice screen
// are labelled honestly (invented records, sandbox payments) without
// demo wording. Internal identifiers (is_demo, env flags, seed
// usernames) are unchanged and never displayed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { displayUsername } from "../lib/ui.ts";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("visible surfaces carry sample wording, not demo wording", () => {
  assert.match(read("app/dashboard/ui.tsx"), /Sample data\.<\/b> These shops and payments are not real/);
  assert.match(read("lib/nav.ts"), /label: "Practice"/);
  assert.doesNotMatch(read("lib/nav.ts"), /Practice \(demo\)/);
  const login = read("app/login/page.tsx");
  assert.match(login, /Explore the sample workspace/);
  assert.doesNotMatch(login, /demo-staff/);
  assert.match(read("app/dashboard/practice/page.tsx"), /Practice — browser only, not a phone call/);
  assert.match(read("lib/landing-copy.ts"), /label: "Sample · commitment receipt"/);
  assert.match(read("app/docs/DocsClient.tsx"), /"Product tour"/);
  assert.match(read("README.md"), /\*\*Live product:\*\*/);
  assert.doesNotMatch(read("README.md"), /Live demo|demo workspace|demo-grade/);
});

test("seed account usernames display as sample staff", () => {
  assert.equal(displayUsername("demo-staff-d1"), "Sample staff");
  assert.equal(displayUsername("demo-staff-d2"), "Sample staff");
  assert.equal(displayUsername("rubai"), "rubai");
});

test("migration 0036 renames only the exact seeded workspace names", () => {
  const mig = read("migrations/0036_sample_workspace_names.js");
  assert.match(mig, /name = 'DueMate sample distributor'/);
  assert.match(mig, /WHERE id = 1 AND name = 'DueMate demo distributor'/);
  assert.match(mig, /name = 'Sample Distributor 2'/);
  assert.match(mig, /WHERE id = 2 AND name = 'Demo Distributor 2'/);
  assert.match(read("prisma/seed.mjs"), /"DueMate sample distributor"/);
  assert.match(read("prisma/seed.mjs"), /"Sample Distributor 2"/);
});
