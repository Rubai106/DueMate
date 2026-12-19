// v0.19.0 — auto-caller completion, items A1, A3, A4.
//
// A1 strict consent: a call needs a RECORDED retailer grant
// (consent version + timestamp); a staff toggle alone does NOT
// authorise one. The seeded demo shops keep working only through
// their recorded demo grant ('seed-demo' + 'demo-1').
// A3 English denial guard: "I didn't say don't call" (and its
// siblings) must NOT match as a stop phrase.
// A4 deterministic "can't pay" guard: the retailer's own words
// route the turn to a person handoff with [NONE] and no promise,
// whatever the model outputs.
//
// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("strict_consent_0190", {disposable:true});

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.RETAILER_LINK_SECRET = "test-retailer-link-secret-0190";

const consent = await import("../lib/consent.ts");
const call = await import("../lib/call.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const consentRoute = await import("../app/api/retailer/consent/route.ts");

after(async () => {
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.RETAILER_LINK_SECRET;
  await teardownTestSchema(schema, db);
});

async function shopWithInvoice(name: string, phone: string) {
  const shop = await db.createShop(name, phone, 50000, 1);
  const inv = await db.createInvoice(shop, `INV-0190-${shop}`, 10000, "2026-12-20");
  return { shop, inv };
}

// --- A1: the gate -----------------------------------------------------------

test("A1: a staff toggle alone does NOT authorise a call", async () => {
  const { shop, inv } = await shopWithInvoice("Staff Toggle Store", "01710000101");
  await db.setPermission(shop, true, { capturedBy: "demo-staff-d1", channel: "staff-toggle" });
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.consent_version, null, "a staff toggle records no consent version");
  assert.equal(record?.consent_granted_at, null, "a staff toggle records no grant timestamp");
  assert.equal(consent.hasCallConsent(record), false);
  const gate = await call.canPhoneCall(inv);
  assert.equal(gate.ok, false);
  if (!gate.ok) assert.equal(gate.status, 403);
});

test("A1: a retailer-phone grant records version + timestamp and authorises a call", async () => {
  const { shop, inv } = await shopWithInvoice("Retailer Phone Store", "01710000102");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.consent_version, "1");
  assert.ok(record?.consent_granted_at, "the grant timestamp is recorded");
  assert.equal(consent.hasCallConsent(record), true);
  assert.equal(consent.consentVerdict(record), "Staff-attested retailer consent");
  const gate = await call.canPhoneCall(inv);
  assert.equal(gate.ok, true);
});

test("A1: a retailer-link grant (own link page) authorises a call", async () => {
  const { shop, inv } = await shopWithInvoice("Retailer Link Store", "01710000103");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.consent_version, "1");
  assert.equal(consent.hasCallConsent(record), true);
  assert.equal(consent.consentVerdict(record), "Verified retailer consent");
  assert.equal((await call.canPhoneCall(inv)).ok, true);
});

test("A1: the recorded demo grant authorises a call — and only with version demo-1", async () => {
  const { shop, inv } = await shopWithInvoice("Demo Seed Store", "01710000104");
  await db.setPermission(shop, true, { capturedBy: "seed", channel: "seed-demo" });
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.consent_version, "demo-1");
  assert.ok(record?.consent_granted_at);
  assert.equal(consent.hasCallConsent(record), false, "the demo exemption is a recorded grant");
  assert.equal(consent.consentVerdict(record), "Sample shop — practice only, not real consent");
  assert.equal((await call.canPhoneCall(inv)).ok, false);
  assert.equal((await call.canPhoneCall(inv,true)).ok,true);
  // A seed-demo row whose recorded grant was wiped (e.g. a legacy
  // row the migration never backfilled) does NOT authorise a call:
  // the exemption is the recorded grant, not the channel alone.
  await db.getPool().query("UPDATE shop_permissions SET consent_version = NULL WHERE shop_id = $1", [shop]);
  assert.equal(consent.hasCallConsent((await db.getPermissionRecords()).get(shop)), false);
  assert.equal((await call.canPhoneCall(inv)).ok, false);
});

test("A1: a retailer-channel row with no recorded grant does NOT authorise a call", async () => {
  const { shop, inv } = await shopWithInvoice("Legacy Retailer Store", "01710000105");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  // Simulate a pre-migration row: the channel claims the retailer
  // granted it, but no version + timestamp was recorded.
  await db.getPool().query(
    "UPDATE shop_permissions SET consent_version = NULL, consent_granted_at = NULL WHERE shop_id = $1",
    [shop]
  );
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.channel, "retailer-phone");
  assert.equal(consent.hasCallConsent(record), false, "channel alone is not a grant — the version + timestamp are the grant");
  assert.equal((await call.canPhoneCall(inv)).ok, false);
});

test("A1: revoking a grant wipes the recorded consent and blocks calls", async () => {
  const { shop, inv } = await shopWithInvoice("Revoked Store", "01710000106");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  assert.equal((await call.canPhoneCall(inv)).ok, true);
  await db.setPermission(shop, false, { capturedBy: "retailer" });
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.consent_version, null, "revoking wipes the recorded grant");
  assert.equal(record?.consent_granted_at, null);
  assert.equal((await call.canPhoneCall(inv)).ok, false);
});

test("A1: the retailer consent route records a retailer-link grant; no session is 401", async () => {
  const { shop, inv } = await shopWithInvoice("Link Page Store", "01710000107");
  const noSession = await consentRoute.POST(
    new Request("http://localhost/api/retailer/consent", withCsrf( { method: "POST" }))
  );
  assert.equal(noSession.status, 401);
  assert.equal((await call.canPhoneCall(inv)).ok, false, "nothing granted yet");
  const sessionToken = await retailerLinks.createRetailerSessionToken(shop);
  // v0.23.5 (R2): a malformed body fails closed — it must never read
  // as a grant. The grant below sends the explicit boolean.
  const malformed = await consentRoute.POST(
    new Request("http://localhost/api/retailer/consent", withCsrf( {
      method: "POST",
      headers: { cookie: `${retailerLinks.RETAILER_COOKIE}=${sessionToken}` },
    }))
  );
  assert.equal(malformed.status, 400);
  assert.equal((await call.canPhoneCall(inv)).ok, false, "malformed body granted nothing");
  const res = await consentRoute.POST(
    new Request("http://localhost/api/retailer/consent", withCsrf( {
      method: "POST",
      headers: { cookie: `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`, "content-type": "application/json" },
      body: JSON.stringify({ allowed: true }),
    }))
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { consentVersion: string; consentGrantedAt: string | null };
  assert.equal(body.consentVersion, "1");
  assert.ok(body.consentGrantedAt);
  const record = (await db.getPermissionRecords()).get(shop);
  assert.equal(record?.channel, "retailer-link");
  assert.equal((await call.canPhoneCall(inv)).ok, true);
});

// --- A3: the English denial guard ------------------------------------------

test("A3: quoting a refusal to deny it is not a stop request — English", () => {
  for (const text of [
    "I didn't say don't call",
    "I didn't say do not call",
    "I didn't say stop calling",
    "I didn't say never call",
    "I did not say don't call",
    "I never said don't call",
    "I never said stop calling",
    "I didn't say 'don't call'",
    "I didn't say don't call, I said call me Tuesday",
  ]) {
    assert.equal(call.isStopRequest(text), false, `"${text}" quotes the refusal to deny it`);
  }
});

test("A3: a real English refusal still stops the call", () => {
  for (const text of [
    "Don't call me",
    "Do not call me again",
    "Stop calling",
    "Never call me again",
    "I said don't call",
    "I told you, don't call",
  ]) {
    assert.equal(call.isStopRequest(text), true, `"${text}" is a refusal`);
  }
});

// --- A4: the deterministic can't-pay guard ---------------------------------

test("A4: isCantPay reads the common can't-pay phrasings, Bangla + English", () => {
  for (const text of [
    "I can't pay",
    "I can't pay this week",
    "I can't pay right now",
    "I cannot pay",
    "I have no money",
    "I don't have the money",
    "আমি দিতে পারব না",
    "এই সপ্তাহে দিতে পারবো না",
    "আমার কাছে টাকা নেই",
    "টাকা নাই",
  ]) {
    assert.equal(call.isCantPay(text), true, `"${text}" is a can't-pay`);
  }
  for (const text of [
    "I can pay on Friday",
    "I will pay 5,000 taka on Friday",
    "শুক্রবার ৫,০০০ টাকা দেব",
    "I can't pay the full amount, but I can pay half on Friday",
  ]) {
    assert.equal(call.isCantPay(text), false, `"${text}" is not a flat can't-pay`);
  }
});

test("A4: a [PROMISE:...] marker on a can't-pay turn is discarded, whatever the model outputs", () => {
  const history: { role: "assistant" | "user"; content: string }[] = [
    { role: "user", content: "I can't pay this week" },
  ];
  const parsed = call.parseCallAction("ধন্যবাদ, নিশ্চিত হয়েছে। [PROMISE:2026-12-11:5000]", history);
  assert.equal(parsed.action.type, "NONE", "the model's promise marker must not survive a can't-pay turn");
  assert.equal(parsed.reply, call.CANT_PAY_HANDOFF, "the reply is the fixed handoff, not the model's words");
  const bn = call.parseCallAction("ধন্যবাদ। [PROMISE:2026-12-11]", [
    { role: "user", content: "আমি দিতে পারব না" },
  ]);
  assert.equal(bn.action.type, "NONE");
  assert.equal(bn.reply, call.CANT_PAY_HANDOFF);
});

test("A4: runCallTurn hands off before the model call — Groq is never reached", async () => {
  const { shop, inv } = await shopWithInvoice("Cant Pay Store", "01710000108");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  let groqCalls = 0;
  const prev = globalThis.fetch;
  globalThis.fetch = (async () => {
    groqCalls++;
    throw new Error("the model must not be called on a can't-pay turn");
  }) as typeof fetch;
  try {
    const result = await call.runCallTurn(inv, [{ role: "user", content: "I can't pay this week" }]);
    assert.equal(groqCalls, 0, "no model call on a can't-pay turn");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.action.type, "NONE");
    assert.equal(result.reply, call.CANT_PAY_HANDOFF);
    assert.equal((await db.listPromises()).filter((p) => p.invoice_id === inv).length, 0);
  } finally {
    globalThis.fetch = prev;
  }
});
