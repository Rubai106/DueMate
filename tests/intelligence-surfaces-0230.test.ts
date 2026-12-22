// v0.23.0 follow-up surfaces, pure parts: EN/BN string parity,
// ASR duration parsing (mocked provider), minute-precision quiet
// hours, close-out export rows, and a11y basics on the new pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { INTELLIGENCE_STRINGS } from "../lib/intelligence-i18n.ts";
import { RETAILER_STRINGS } from "../lib/retailer-i18n.ts";
import { collectionPolicy } from "../lib/intelligence.ts";
import { closeOutRows } from "../lib/close-out-export.ts";

const src = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("i18n: EN/BN keys parity, non-empty, placeholders match", () => {
  const en = INTELLIGENCE_STRINGS.en as unknown as Record<string, string>;
  const bn = INTELLIGENCE_STRINGS.bn as unknown as Record<string, string>;
  assert.deepEqual(Object.keys(bn).sort(), Object.keys(en).sort());
  for (const k of Object.keys(en)) {
    assert.ok(en[k].trim().length > 0, `en.${k} non-empty`);
    assert.ok(bn[k].trim().length > 0, `bn.${k} non-empty`);
    const slots = (s: string) => (s.match(/\{(\w+)\}/g) ?? []).sort();
    assert.deepEqual(slots(bn[k]), slots(en[k]), `${k} placeholders match`);
  }
  // Existing retailer dictionary keeps the same parity discipline.
  assert.deepEqual(
    Object.keys(RETAILER_STRINGS.bn).sort(),
    Object.keys(RETAILER_STRINGS.en).sort()
  );
});

test("policy quiet hours at minute precision (23:59 end does not block 23:30)", () => {
  const base = {
    intent: "normal" as const, openDispute: false, historicalReview: false,
    withdrawn: false, humanHelp: false, attempts7d: 0, hoursSinceLast: null,
  };
  // Call window 00:00-23:59 => quiet 23:59-00:00.
  assert.equal(collectionPolicy({ ...base, dhakaHour: 23, dhakaMinutes: 23 * 60 + 30, quietStartMinutes: 1439, quietEndMinutes: 0 }).allowed, true);
  assert.equal(collectionPolicy({ ...base, dhakaHour: 23, dhakaMinutes: 1439, quietStartMinutes: 1439, quietEndMinutes: 0 }).allowed, false);
  // Default quiet 20:00-09:00 still blocks the night.
  assert.equal(collectionPolicy({ ...base, dhakaHour: 21 }).allowed, false);
  assert.equal(collectionPolicy({ ...base, dhakaHour: 10 }).allowed, true);
});

test("ASR duration: provider duration captured, absent stays unknown (null, never zero)", async () => {
  process.env.GROQ_API_KEY = "test-key-not-real";
  const groq = await import("../lib/groq.ts");
  const realFetch = globalThis.fetch;
  const stub = (body: unknown) => {
    globalThis.fetch = (async (_url: unknown, init: { body: FormData }) => {
      // verbose_json is what carries the duration.
      assert.equal(init.body.get("response_format"), "verbose_json");
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  };
  try {
    stub({ text: "হ্যালো", duration: 12.5 });
    const withDuration = await groq.groqTranscribeWithUsage(Buffer.from("fake"), "a.webm");
    assert.equal(withDuration.text, "হ্যালো");
    assert.equal(withDuration.audioSeconds, 12.5);

    stub({ text: "হ্যালো" });
    const without = await groq.groqTranscribeWithUsage(Buffer.from("fake"), "a.webm");
    assert.equal(without.audioSeconds, null, "absent duration is unknown, not zero");

    stub({ text: "হ্যালো", duration: 0 });
    assert.equal((await groq.groqTranscribeWithUsage(Buffer.from("fake"), "a.webm")).audioSeconds, null);

    assert.equal(groq.parseTranscriptionResponse({ text: "x", usage: { audio_seconds: 3 } }).audioSeconds, 3);
    assert.throws(() => groq.parseTranscriptionResponse({ duration: 3 }), /unexpected/);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.GROQ_API_KEY;
  }
});

test("close-out export rows: unknown stays null, discrepancy shown", () => {
  const rows = Object.fromEntries(closeOutRows({
    from: "2026-11-01", to: "2026-12-01", opening: null, openingSnapshotDate: null,
    newInvoices: 5000, verifiedAllocations: 3000, approvedCredits: 0, reversals: 0, writeOffs: 0,
    pendingCash: null, pendingCredits: null, expectedClosing: null, actualClosing: 9000,
    closingSnapshotDate: "2026-12-01", discrepancy: null, reconciles: null,
    unallocated: 700, disputedOutstanding: 1000, openDisputes: 1,
  } as never));
  assert.equal(rows.opening_outstanding_bdt, null);
  assert.equal(rows.pending_cash_bdt, null);
  assert.equal(rows.discrepancy_bdt, null);
  assert.equal(rows.unallocated_confirmed_cash_bdt, 700);
});

test("a11y basics on new pages: labels, focus, touch targets, no overflow", () => {
  const closeOut = src("app/dashboard/close-out/page.tsx");
  // v0.28.0: the two dates are the shared DateRange; idPrefix "close" keeps the
  // ids close-from / close-to and their real <label htmlFor>.
  assert.match(closeOut, /<DateRange[^>]*idPrefix="close" strict/);
  assert.match(src("app/DateFields.tsx"), /htmlFor=\{`\$\{idPrefix\}-from`\}/);
  assert.match(src("app/DateFields.tsx"), /htmlFor=\{`\$\{idPrefix\}-to`\}/);
  assert.doesNotMatch(closeOut, /type="date"/, "no native date picker (house rule)");
  // v0.28.0: buttons and downloads use the kit's shared classes, which carry
  // the 44px target and the visible focus ring.
  assert.match(closeOut, /<a className=\{secondaryBtn\} href=\{download\("csv"\)\} download>/);
  assert.match(src("app/dashboard/kit.tsx"), /const BTN = "[^"]*min-h-11[^"]*focus-visible:ring-2/, "44px touch targets, visible focus on download links");
  assert.match(closeOut, /overflow-x-auto/, "table scrolls inside its card, page never overflows");
  assert.match(closeOut, /<caption/, "table caption for screen readers");
  assert.match(closeOut, /scope="row"/);
  assert.doesNotMatch(closeOut, /(?<!min-)w-\[\d{3,}px\]/, "no fixed wide widths outside the scroll container");

  // v0.25.0: Getting started lives in Settings (the old URL redirects).
  const settings = src("app/dashboard/settings/page.tsx");
  // v0.26.0: sections are kit Cards; a Card with an id is labelled by its heading.
  assert.match(settings, /<Card id="/);
  assert.match(src("app/dashboard/kit.tsx"), /aria-labelledby=\{id && title \? `\$\{id\}-h` : undefined\}/);
  // v0.26.0: Settings has no tables any more (cards with wrapping rows).
  assert.match(settings, /\[overflow-wrap:anywhere\]/);
  assert.doesNotMatch(settings, /(?<!min-)w-\[\d{3,}px\]/);
  assert.match(src("app/dashboard/settings/BusinessDetails.tsx"), /inputCls/, "inputs carry the shared focus ring");

  // The queue shows the policy verdict on each row; the follow-up page
  // names it as a reason with when to reconsider.
  const queue = src("app/dashboard/queue/page.tsx");
  assert.match(queue, /Follow-up blocked/);
  assert.match(queue, /Try again:/);
  assert.match(queue, /Human review required/);
  assert.match(src("lib/follow-up-case.ts"), /Follow-up blocked/);

  const nav = src("lib/nav.ts");
  assert.match(nav, /\/dashboard\/close-out/);
  assert.match(nav, /\/dashboard\/onboarding/, "the old Getting Started URL still maps to Settings");
});
