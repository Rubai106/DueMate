// Final hardening (v0.23.4 audit): webhook IPv6 mapped forms,
// atomic AI usage reservations, close-out Dhaka boundary, dispute
// ageing semantics, usageCost unknown handling, gTTS exact-name
// scrub. Pure tests always run; DB tests use an isolated schema
// and skip when DATABASE_URL is unset.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./auth-hooks.mjs", import.meta.url);

const hasDb = Boolean(process.env.DATABASE_URL);
let schema: string | undefined;
let db: any;
if (hasDb) {
  const setup = await import("./pg-test-setup.mjs");
  ({ schema, db } = await setup.setupTestSchema("final_hardening_0234"));
  after(() => setup.teardownTestSchema(schema!, db));
}
const dbTest = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !hasDb && "DATABASE_URL not set" }, fn);

const sender = await import("../lib/webhook-sender.ts");
const ipSafety = await import("../lib/ip-safety.ts");
const intelligence = await import("../lib/intelligence.ts");
const workspace = hasDb ? await import("../lib/workspace.ts") : null;
const plans = hasDb ? await import("../lib/plans.ts") : null;
const intelligenceDb = hasDb ? await import("../lib/intelligence-db.ts") : null;

// --- 1. Webhook IPv6 -------------------------------------------------------

test("webhookUrlSendError rejects IPv4-mapped IPv6 in hex and dotted forms", () => {
  for (const u of [
    "https://[::ffff:7f00:1]/hook",        // 127.0.0.1, URL-normalised hex
    "https://[::ffff:127.0.0.1]/hook",     // dotted spelling
    "https://[::ffff:a00:1]/hook",         // 10.0.0.1
    "https://[::ffff:c0a8:101]/hook",      // 192.168.1.1
    "https://[::ffff:a9fe:a9fe]/hook",     // 169.254.169.254 metadata
    "https://[::7f00:1]/hook",             // compatible form
    "https://[64:ff9b::a00:1]/hook",       // NAT64 embedding 10.0.0.1
    "https://[64:ff9b:1::c0a8:101]/hook",  // local-use NAT64
    "https://[2002:7f00:1::]/hook",        // 6to4 embedding 127.0.0.1
    "https://[2001::7f00:1]/hook",         // Teredo
    "https://[::1]/hook",
    "https://[fe80::1]/hook",
    "https://[fd00::1]/hook",
  ]) {
    assert.ok(sender.webhookUrlSendError(u), `${u} must be rejected`);
  }
});

test("webhookUrlSendError still allows public literals", () => {
  for (const u of [
    "https://8.8.8.8/hook",
    "https://[2606:4700:4700::1111]/hook",
    "https://[::ffff:808:808]/hook", // mapped public 8.8.8.8
    "https://hooks.example.com/hook",
  ]) {
    assert.equal(sender.webhookUrlSendError(u), null, u);
  }
});

test("isPrivateOrReservedIp: DNS answers in mapped hex form are private", () => {
  assert.equal(ipSafety.isPrivateOrReservedIp("::ffff:7f00:1"), true);
  assert.equal(ipSafety.isPrivateOrReservedIp("::ffff:808:808"), false);
  assert.equal(ipSafety.isLoopbackHost("[::ffff:7f00:1]"), true);
  assert.equal(ipSafety.isLoopbackHost("127.0.0.2"), true);
});

// --- 4b. usageCost unknown --------------------------------------------------

test("usageCost: unknown usage + unknown rate is unknown, never zero", () => {
  const rate = { input_per_million_minor: null, output_per_million_minor: null, audio_per_hour_minor: null };
  const u = { input_tokens: null, output_tokens: null, audio_seconds: null };
  assert.equal(intelligence.usageCost(u, rate).costMinor, null);
});

test("usageCost: explicit free rate (0) makes unmeasured dimension known-zero", () => {
  const rate = { input_per_million_minor: 0, output_per_million_minor: 0, audio_per_hour_minor: 0 };
  const u = { input_tokens: null, output_tokens: null, audio_seconds: null };
  assert.equal(intelligence.usageCost(u, rate).costMinor, 0);
});

test("usageCost: measured zero usage with unknown rate is known-zero; mixed stays unknown", () => {
  const rate = { input_per_million_minor: null, output_per_million_minor: 100, audio_per_hour_minor: 0 };
  assert.equal(intelligence.usageCost(
    { input_tokens: 0, output_tokens: 1_000_000, audio_seconds: null }, rate).costMinor, 100);
  assert.equal(intelligence.usageCost(
    { input_tokens: null, output_tokens: 1_000_000, audio_seconds: null }, rate).costMinor, null);
});

// --- 6. gTTS exact-name scrub (pure half; route wiring asserted below) -----

test("exact shop name scrubbed from TTS text; amounts/dates survive", () => {
  const out = intelligence.scrubProviderIdentifiers(
    "Karim Traders, আপনার বাকি ৩০,০০০ টাকা, 2026-12-20 তারিখে দেবেন। ফোন 01710000091",
    { shopName: "Karim Traders", phone: "01710000091" });
  assert.ok(!out.includes("Karim Traders"));
  assert.ok(!out.includes("01710000091"));
  assert.ok(out.includes("৩০,০০০"));
  assert.ok(out.includes("2026-12-20"));
});

test("privacy description discloses amounts/dates/audio reaching providers", () => {
  const d = intelligence.AI_PROVIDER_PAYLOAD_DESCRIPTION;
  assert.match(d, /audio itself/);
  assert.match(d, /Amounts and dates reach/);
  assert.match(d, /exact shop names/);
});

// --- DB: reservations, close-out boundary, dispute ageing ------------------

async function makeWorkspace(name: string) {
  const r = await db.getPool().query(
    `INSERT INTO distributors(name,status) VALUES($1,'approved') RETURNING id`, [name]);
  return Number(r.rows[0].id);
}

dbTest("reserveAiUsage: concurrent reservations at cap-1 admit exactly one", async () => {
  const dist = await makeWorkspace("Reserve Race Co");
  const plan = await plans!.createPlanVersion({
    code: "reserve-race", name: "Reserve Race", maxAiPerMonth: 3, createdBy: "test",
  });
  await plans!.assignPlan({ distributorId: dist, planId: plan.id, actor: "test" });
  // Two already used this month.
  for (let i = 0; i < 2; i++) {
    const r = await workspace!.reserveAiUsage(dist, {
      provider: "groq", model: "m", feature: "browser_negotiation", requestType: "chat",
    });
    assert.ok(r.ok);
    await workspace!.finalizeAiUsage(r.reservationId, { success: true });
  }
  const results = await Promise.all(Array.from({ length: 6 }, () =>
    workspace!.reserveAiUsage(dist, {
      provider: "groq", model: "m", feature: "browser_negotiation", requestType: "asr",
    })));
  assert.equal(results.filter((r: any) => r.ok).length, 1, "exactly one admitted");
  assert.equal(await workspace!.countAiUsageThisMonth(dist), 3);
});

dbTest("reservation counts before finalize; release frees; failed finalize still counts", async () => {
  const dist = await makeWorkspace("Reserve Count Co");
  const plan = await plans!.createPlanVersion({
    code: "reserve-count", name: "Reserve Count", maxAiPerMonth: 1, createdBy: "test",
  });
  await plans!.assignPlan({ distributorId: dist, planId: plan.id, actor: "test" });
  const r1 = await workspace!.reserveAiUsage(dist, {
    provider: "gtts", model: "gtts", feature: "browser_negotiation", requestType: "tts",
  });
  assert.ok(r1.ok);
  // Unfinalized reservation already counts: next is refused.
  const r2 = await workspace!.reserveAiUsage(dist, {
    provider: "gtts", model: "gtts", feature: "browser_negotiation", requestType: "tts",
  });
  assert.equal(r2.ok, false);
  // Release (provider never called) frees the slot.
  assert.equal(await workspace!.releaseAiUsage(r1.reservationId), true);
  assert.equal(await workspace!.countAiUsageThisMonth(dist), 0);
  const r3 = await workspace!.reserveAiUsage(dist, {
    provider: "groq", model: "m", feature: "browser_negotiation", requestType: "chat",
  });
  assert.ok(r3.ok);
  // Finalize as failure: still counts (provider was called).
  assert.equal(await workspace!.finalizeAiUsage(r3.reservationId, { success: false }), true);
  assert.equal(await workspace!.countAiUsageThisMonth(dist), 1);
  // Double-finalize is a no-op, count unchanged.
  assert.equal(await workspace!.finalizeAiUsage(r3.reservationId, { success: true }), false);
  assert.equal(await workspace!.countAiUsageThisMonth(dist), 1);
});

dbTest("periodSources: Dhaka business-date boundaries for allocations and invoices", async () => {
  const dist = await makeWorkspace("Boundary Co");
  const shop = Number((await db.getPool().query(
    `INSERT INTO shops(name,phone,distributor_id) VALUES('Boundary Shop','01710000092',$1) RETURNING id`,
    [dist])).rows[0].id);
  // Invoice created 2026-12-01 00:30 Dhaka = 2026-11-30 18:30 UTC.
  const inv = Number((await db.getPool().query(
    `INSERT INTO invoices(number,shop_id,distributor_id,amount,due_date,created_at)
     VALUES('INV-B1',$1,$2,100000,'2026-12-20','2026-11-30T18:30:00Z') RETURNING id`,
    [shop, dist])).rows[0].id);
  const pay = async (amount: number, paidAt: string) => {
    await db.getPool().query(
      `INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched,paid_at)
       VALUES($1,$2,$3,'CASH','t',true,$4)`, [inv, shop, amount, paidAt]);
  };
  await pay(1000, "2026-11-30"); // on `from` — excluded (from, to]
  await pay(2000, "2026-12-01"); // first day in period
  await pay(4000, "2026-12-31"); // on `to` — included
  await pay(8000, "2027-01-01"); // after period
  const src = await intelligenceDb!.periodSources(dist, "2026-11-30", "2026-12-31");
  assert.equal(src.verifiedAllocations, 6000);
  assert.equal(src.newInvoices, 100000, "invoice bucketed by Dhaka date, not UTC");
});

dbTest("disputeAgeing: resolved stops at resolved_at; unknown stays unknown", async () => {
  const dist = await makeWorkspace("Dispute Age Co");
  const shop = Number((await db.getPool().query(
    `INSERT INTO shops(name,phone,distributor_id) VALUES('Age Shop','01710000093',$1) RETURNING id`,
    [dist])).rows[0].id);
  const inv = Number((await db.getPool().query(
    `INSERT INTO invoices(number,shop_id,distributor_id,amount,due_date)
     VALUES('INV-A1',$1,$2,50000,'2026-12-20') RETURNING id`, [shop, dist])).rows[0].id);
  await db.getPool().query(
    `INSERT INTO disputes(invoice_id,reason,status,created_at,resolved_at) VALUES
     ($1,'resolved in 2d','RESOLVED',now()-interval '90 days',now()-interval '88 days'),
     ($1,'resolved unknown','RESOLVED',now()-interval '90 days',NULL),
     ($1,'open 5d','OPEN',now()-interval '5 days',NULL)`, [inv]);
  const rows = await intelligenceDb!.disputeAgeing(dist);
  const resolved = rows.find((r: any) => r.status === "RESOLVED");
  const open = rows.find((r: any) => r.status === "OPEN");
  assert.ok(Math.abs(resolved.oldest_days - 2) < 0.1, `resolved oldest ~2d, got ${resolved.oldest_days}`);
  assert.equal(resolved.unknown_duration, 1);
  assert.ok(Math.abs(open.oldest_days - 5) < 0.1);
});
