// v0.25.0 second-overhaul copy/docs/numbers fixes (batch C): comma
// amounts must never become ৳NaN, and the stale pre-overhaul strings
// the screenshot sweep caught must not come back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { formatTaka, parseTakaInput } from "../lib/format.ts";
import { prioritise } from "../lib/rules.ts";
import { consentVerdict } from "../lib/consent.ts";

const read = (p: string) =>
  readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

test("comma amounts parse instead of becoming NaN", () => {
  assert.equal(parseTakaInput("30,000"), 30000);
  assert.equal(parseTakaInput("৳30,000"), 30000);
  assert.equal(parseTakaInput("৩০,০০০"), 30000);
  assert.equal(parseTakaInput(" 1,00,000 "), 100000);
  assert.equal(parseTakaInput(30000), 30000);
  assert.equal(formatTaka(parseTakaInput("30,000")), "৳30,000");
  assert.ok(!formatTaka(parseTakaInput("30,000")).includes("NaN"));
  // Garbage still refuses (NaN), it is never silently coerced.
  assert.ok(Number.isNaN(parseTakaInput("30,00a")));
  assert.ok(Number.isNaN(parseTakaInput("")));
  assert.ok(Number.isNaN(parseTakaInput(null)));
});

test("amount inputs route through parseTakaInput", () => {
  for (const f of [
    "app/AddForms.tsx",
    "app/retailer/RetailerActions.tsx",
    "app/SettlementBlocks.tsx",
    "app/PromisePanel.tsx",
    "app/SrWorkspace.tsx",
    "app/api/invoices/route.ts",
    "app/api/promises/route.ts",
    "app/api/payments/cash/route.ts",
  ]) {
    assert.match(read(f), /parseTakaInput/, `${f} parses typed taka`);
  }
});

test("stale copy stays gone", () => {
  const docs = read("app/docs/DocsClient.tsx");
  assert.doesNotMatch(docs, /migrations through 0031/);
  // Migrations run through 0040 (0038 contact window/AI errors,
  // 0039 phone change is not an opt-out, 0040 discussed visit outcome).
  assert.match(docs, /migrations through 0040/);
  assert.doesNotMatch(docs, /queue, ledger, settlement/);
  assert.doesNotMatch(read("app/docs/page.tsx"), /TEST_COUNT = "1,180"/);
  assert.doesNotMatch(read("app/dashboard/add-records/page.tsx"), /Queue fills/);
  assert.doesNotMatch(read("app/RoutesPanel.tsx"), /confirm it in Settlement/);
  for (const f of ["lib/landing-copy.ts", "app/register/page.tsx"]) {
    assert.doesNotMatch(read(f), /Bangla AI negotiation|AI negotiation and bKash|Unlocks after workspace approval/, f);
    assert.match(read(f), /practice-only/, f);
  }
  assert.doesNotMatch(read("app/LiveCall.tsx"), /can change the ledger/);
  assert.doesNotMatch(read("CONGRESS/one-page-summary.md"), /Current build: v0\.2[45]\.0|Suite 1,180/);
  assert.match(read("CONGRESS/one-page-summary.md"), /Current build: v0\.28\.0/);
  // API docs must name the method the route actually exports (POST).
  const api = read("docs/API.md");
  assert.doesNotMatch(api, /PATCH \/api\/(shops\/:id\/details|workspace\/details)/);
  assert.match(api, /POST \/api\/shops\/:id\/details/);
  assert.match(read("app/api/shops/[id]/details/route.ts"), /export async function POST/);
});

test("weekly limit is retailer-set and optional on add-records", () => {
  const forms = read("app/AddForms.tsx");
  assert.doesNotMatch(forms, /placeholder="50000"/);
  assert.match(forms, /Retailer(&apos;|')s weekly limit ৳ \(optional\)/);
});

test("consent label is plain language, not internal seed wording", () => {
  const v = consentVerdict({
    calls_allowed: 1, channel: "seed-demo", scope: "ai-calls",
    consent_version: "demo-1", consent_granted_at: "2026-12-01T00:00:00Z",
  });
  assert.equal(v, "Sample shop — practice only, not real consent");
  assert.doesNotMatch(v, /seed/i);
});

test("queue reasons use plain day words, never 0d", () => {
  const today = new Date();
  const iso = (offset: number) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset));
    return d.toISOString().slice(0, 10);
  };
  const mk = (dueDateISO: string) => ({
    amount: 1000, dueDateISO, keptPromises: 0, totalPromises: 0, disputeOpen: false,
  });
  // prioritise() reads "today" in Asia/Dhaka; offsets 0/1 may shift by
  // one near midnight UTC, so assert the shape, not the exact word.
  for (const offset of [0, 1, 2, -1, 30]) {
    const [row] = prioritise([mk(iso(offset))] as never);
    assert.doesNotMatch(row.reason, /\d+d\b/, `offset ${offset}: ${row.reason}`);
  }
  const queue = read("app/dashboard/queue/page.tsx");
  assert.doesNotMatch(queue, /Reconsider:/);
  assert.match(queue, /Try again:/);
});

test("stale proposals are not counted as live", () => {
  for (const f of ["lib/today.ts", "lib/money.ts", "lib/shop-profile.ts", "app/dashboard/queue/page.tsx"]) {
    assert.match(read(f), /created_at >= now\(\) - interval '14 days'/, f);
  }
});

test("superseded browser scripts say so", () => {
  for (const f of ["scripts/browser-check.mjs", "scripts/journeys-0240.mjs", "scripts/review-browser.mjs"]) {
    assert.match(read(f).slice(0, 500), /SUPERSEDED/, f);
  }
  assert.match(read("docs/TESTING.md"), /Superseded — do not trust/);
});
