import {dhakaTodayISO} from "../lib/dates.ts";
// Spoken promise confirmation + consent provenance (v0.11.16,
// review P1 item 5): the AI must repeat the amount and date back in
// Bangla and get an unambiguous confirmation before a promise marker
// is accepted — and a permission record must say who granted it, when,
// through what channel, for what scope, and whether it was withdrawn.
// A staff-set toggle is NEVER verified retailer consent.
import { test, after } from "node:test";
import {mock} from "node:test";
// The transcript fixtures refer to Friday, 11 December. Keep their business clock reproducible.
mock.timers.enable({apis:["Date"],now:new Date("2026-12-11T12:00:00+06:00").getTime()});
after(()=>mock.timers.reset());

import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("repeat_back_consent_01116");

process.env.GROQ_API_KEY = "test-key";

const call = await import("../lib/call.ts");

after(async () => {
  delete process.env.GROQ_API_KEY;
  await teardownTestSchema(schema, db);
});

const shop = await db.createShop("Repeat Shop", "01710000071", 50000);
const inv = await db.createInvoice(shop, "INV-R1", 10000, "2026-12-20");
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer-channel grant: v0.19.0 strict consent — a staff toggle alone no longer authorises a call
const inv2 = await db.createInvoice(shop, "INV-R2", 10000, "2026-12-20");

// 2026-12-11 is a Friday (শুক্রবার) — the prompt's own example day.
const CONFIRMED: { role: "assistant" | "user"; content: string }[] = [
  { role: "assistant", content: "আসসালামু আলাইকুম, আমি DueMate থেকে বলছি।" },
  { role: "user", content: "হ্যাঁ, হিসাবটা ঠিক আছে। শুক্রবার দিতে পারব।" },
  { role: "assistant", content: "আপনি কি নিশ্চিত, শুক্রবার ৫,০০০ টাকা দেবেন?" },
  { role: "user", content: "হ্যাঁ, ঠিক আছে।" },
];

test("hasRepeatBackConfirmation: the prompt's example dance passes", () => {
  assert.equal(call.hasRepeatBackConfirmation(CONFIRMED, 5000, "2026-12-11"), true);
});

test("hasRepeatBackConfirmation: ISO date + Latin digits also pass", () => {
  const history = [
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, 2026-12-11 তারিখে 5000 টাকা দেবেন?" },
    { role: "user" as const, content: "জি, নিশ্চিত।" },
  ];
  assert.equal(call.hasRepeatBackConfirmation(history, 5000, "2026-12-11"), true);
});

test("hasRepeatBackConfirmation: no repeat-back, wrong amount, wrong date, or a no all fail", () => {
  assert.equal(call.hasRepeatBackConfirmation([], 5000, "2026-12-11"), false, "empty transcript");
  assert.equal(
    call.hasRepeatBackConfirmation(
      [
        { role: "assistant" as const, content: "কবে দিতে পারবেন?" },
        { role: "user" as const, content: "হ্যাঁ, শুক্রবার দেব।" },
      ],
      5000,
      "2026-12-11"
    ),
    false,
    "agreement without a repeat-back is not a confirmation"
  );
  assert.equal(call.hasRepeatBackConfirmation(CONFIRMED, 6000, "2026-12-11"), false, "wrong amount");
  assert.equal(call.hasRepeatBackConfirmation(CONFIRMED, 5000, "2026-12-12"), false, "wrong date");
  assert.equal(
    call.hasRepeatBackConfirmation(
      [
        { role: "assistant" as const, content: "আপনি কি নিশ্চিত, শুক্রবার ৫,০০০ টাকা দেবেন?" },
        { role: "user" as const, content: "না, শনিবার দেব।" },
      ],
      5000,
      "2026-12-11"
    ),
    false,
    "a no vetoes the confirmation"
  );
  assert.equal(
    call.hasRepeatBackConfirmation(
      [
        { role: "user" as const, content: "হ্যাঁ, ঠিক আছে।" },
        { role: "assistant" as const, content: "আপনি কি নিশ্চিত, শুক্রবার ৫,০০০ টাকা দেবেন?" },
      ],
      5000,
      "2026-12-11"
    ),
    false,
    "a yes spoken BEFORE the repeat-back does not count"
  );
});

// --- runCallTurn gate (Groq stubbed at fetch) ------------------------------

function stubGroq(reply: string) {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    if (String(url).includes("api.groq.com")) {
      return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`unexpected fetch to ${String(url)}`);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

test("runCallTurn: a PROMISE marker with no repeat-back is downgraded to NONE", async () => {
  const restore = stubGroq("ধন্যবাদ। [PROMISE:2026-12-11:5000]");
  try {
    const result = await call.runCallTurn(inv, [
      { role: "user", content: "শুক্রবার ৫,০০০ টাকা দেব।" },
    ]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.action.type, "NONE", "the unconfirmed marker must not become a promise");
    assert.equal((await db.listPromises()).filter((p) => p.invoice_id === inv).length, 0);
  } finally {
    restore();
  }
});

test("runCallTurn: a PROMISE marker after a confirmed repeat-back is honoured", async () => {
  const restore = stubGroq("ধন্যবাদ, নিশ্চিত হয়েছে। [PROMISE:2026-12-11:5000]");
  try {
    const result = await call.runCallTurn(inv, CONFIRMED);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.action, { type: "PROMISE", date: call.agreedDateFromText("শুক্রবার",dhakaTodayISO()), amount: 5000 });
  } finally {
    restore();
  }
});

test("lockAgreedPromise: with a transcript, no confirmed repeat-back means no lock", async () => {
  const refused = await call.lockAgreedPromise(inv2, "2026-12-11", 5000, [
    { role: "user", content: "শুক্রবার ৫,০০০ টাকা দেব।" },
  ]);
  assert.equal(refused.ok, false);
  if (refused.ok) return;
  assert.match(refused.error, /has not confirmed the amount and date/);
  assert.equal((await db.listPromises()).filter((p) => p.invoice_id === inv2).length, 0);

  const locked = await call.lockAgreedPromise(inv2, "2026-12-11", 5000, CONFIRMED);
  assert.equal(locked.ok, true, "the confirmed repeat-back locks");
});

// --- Consent provenance -----------------------------------------------------

test("setPermission records who, when, channel, scope — and a withdrawal", async () => {
  const s2 = await db.createShop("Consent Shop", "01710000072", 50000);
  await db.setPermission(s2, true, { capturedBy: "boss", channel: "staff-toggle" });
  const granted = (await db.getPermissionRecords()).get(s2)!;
  assert.equal(granted.calls_allowed, 1);
  assert.equal(granted.captured_by, "boss");
  assert.ok(granted.captured_at, "when is recorded");
  assert.equal(granted.channel, "staff-toggle");
  assert.equal(granted.scope, "ai-calls");
  assert.equal(granted.withdrawn_at, null, "nothing withdrawn yet");
  assert.equal(db.isRetailerVerifiedConsent(granted), false, "a staff toggle is NOT retailer consent");

  await db.setPermission(s2, false, { capturedBy: "retailer", channel: "retailer-phone" });
  const revoked = (await db.getPermissionRecords()).get(s2)!;
  assert.equal(revoked.calls_allowed, 0);
  assert.ok(revoked.withdrawn_at, "the withdrawal is timestamped");
  assert.equal(db.isRetailerVerifiedConsent(revoked), false, "a revoked grant is not consent");

  await db.setPermission(s2, true, { capturedBy: "retailer", channel: "retailer-phone" });
  const regranted = (await db.getPermissionRecords()).get(s2)!;
  assert.equal(regranted.withdrawn_at, null, "re-granting clears the withdrawal");
  assert.equal(db.isRetailerVerifiedConsent(regranted), false, "the retailer themself granting it IS consent");

  await db.setPermission(s2, true, { capturedBy: "seed", channel: "seed-demo" });
  assert.equal(
    db.isRetailerVerifiedConsent((await db.getPermissionRecords()).get(s2)),
    false,
    "a seed fixture grant is NOT retailer consent"
  );
});

test("auto-call is OFF by default on a fresh database", async () => {
  assert.equal((await db.getAutoCallSettings()).enabled, false, "safe default: no auto-calls until the admin turns them on");
  assert.equal(db.DEFAULT_AUTO_CALL_SETTINGS.enabled, false);
});

// Batch 2, v0.13.0 (audit J-P0-03): the live typed negotiation
// found the gate rejecting the model's own date form. The model
// repeats a date back as day + month ("২০ ডিসেম্বর") and can state
// the WRONG weekday for a date outside the prompt's 7-day list
// (2026-12-20 is a Sunday; the model said মঙ্গলবার/Tuesday) — so a
// correct negotiation could never lock. The gate must recognise the
// day-month form; a wrong weekday alone must still not count.
test("hasRepeatBackConfirmation: the day-month form counts (live transcript, 2026-12-20)", () => {
  const history = [
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, মঙ্গলবার ২০ ডিসেম্বর ৫,০০০ টাকা দেবেন?" },
    { role: "user" as const, content: "হ্যাঁ, নিশ্চিত। আমি রাজি আছি।" },
  ];
  assert.equal(
    call.hasRepeatBackConfirmation(history, 5000, "2026-12-20"),
    true,
    "the day-month form (২০ ডিসেম্বর) is the date, even with a wrong weekday beside it"
  );
});

test("hasRepeatBackConfirmation: the English day-month form counts", () => {
  const history = [
    { role: "assistant" as const, content: "Are you sure you will pay 5000 taka on 20 December?" },
    { role: "user" as const, content: "Yes, confirmed." },
  ];
  // The repeat-back still needs নিশ্চিত in the assistant turn — an
  // English-only turn without it does not count.
  assert.equal(call.hasRepeatBackConfirmation(history, 5000, "2026-12-20"), false);
  const withConfirm = [
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, 20 December 5000 টাকা দেবেন?" },
    { role: "user" as const, content: "হ্যাঁ, নিশ্চিত।" },
  ];
  assert.equal(call.hasRepeatBackConfirmation(withConfirm, 5000, "2026-12-20"), true);
});

test("hasRepeatBackConfirmation: a longer day number does not match a shorter one", () => {
  const history = [
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, ১৫ ডিসেম্বর ৫,০০০ টাকা দেবেন?" },
    { role: "user" as const, content: "হ্যাঁ, নিশ্চিত।" },
  ];
  assert.equal(
    call.hasRepeatBackConfirmation(history, 5000, "2026-12-05"),
    false,
    "15 December is not 5 December"
  );
  assert.equal(call.hasRepeatBackConfirmation(history, 5000, "2026-12-15"), true);
});

test("hasRepeatBackConfirmation: a wrong weekday alone still does not count", () => {
  const history = [
    { role: "assistant" as const, content: "আপনি কি নিশ্চিত, মঙ্গলবার ৫,০০০ টাকা দেবেন?" },
    { role: "user" as const, content: "হ্যাঁ, নিশ্চিত।" },
  ];
  assert.equal(
    call.hasRepeatBackConfirmation(history, 5000, "2026-12-20"),
    false,
    "Tuesday is not Sunday 2026-12-20, and no day-month is stated"
  );
});
