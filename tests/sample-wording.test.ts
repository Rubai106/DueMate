// Business-facing copy says "sample", never "demo": the seeded
// workspace, its banner, the sign-in entry and the practice screen
// carry no sample or demo label (removed at the owner's request,
// 24 December 2026). Test-mode bKash is still named as test mode. Internal identifiers (is_demo, env flags, seed
// usernames) are unchanged and never displayed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { displayUsername } from "../lib/ui.ts";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("no page calls its records sample or not real, and none says demo", () => {
  for (const f of ["app/dashboard/ui.tsx", "app/Landing.tsx", "app/LandingClient.tsx", "app/SampleBill.tsx", "app/statement/[id]/page.tsx", "app/login/page.tsx", "lib/landing-copy.ts"])
    assert.doesNotMatch(read(f), /Sample data|are not real|Not a real account|invented records|নমুনা/, f);
  assert.match(read("lib/nav.ts"), /label: "Practice"/);
  assert.doesNotMatch(read("lib/nav.ts"), /Practice \(demo\)/);
  const login = read("app/login/page.tsx");
  assert.match(login, /Look around first/);
  assert.doesNotMatch(login, /demo-staff/);
  assert.match(read("app/dashboard/practice/page.tsx"), /Practice — browser only, not a phone call/);
  assert.match(read("lib/landing-copy.ts"), /label: "Commitment receipt"/);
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
