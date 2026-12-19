// v0.25.2 — retailer Pay with bKash: every amount shape a person
// can type parses to the same whole taka, a retry returns the SAME
// open checkout instead of refusing on its own reservation, and the
// Bangla error map never mistranslates a balance/reservation refusal
// as "write the amount as a whole number" (the live bug: ৳100 typed
// correctly, rejected as non-whole on every retry).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { parseTakaInput } from "../lib/format.ts";
import { retailerError, retailerStrings } from "../lib/retailer-i18n.ts";

const { schema, db } = await setupTestSchema("bkash_amount_retry");
const { startBkashCheckout } = await import("../lib/bkash-create.ts");

const realFetch = globalThis.fetch;
let createCount = 0;
globalThis.fetch = (async (url: unknown) => {
  const u = String(url);
  const json = u.includes("/token/grant")
    ? { id_token: "test-token" }
    : { paymentID: `TR-RETRY-${++createCount}`, bkashURL: `https://sandbox.bka.sh/checkout/${createCount}`, statusCode: "0000" };
  return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

after(async () => {
  globalThis.fetch = realFetch;
  await teardownTestSchema(schema, db);
});

const shop = await db.createShop("Retry Sandbox Shop", "01710000201", 50000, 1);
const inv = await db.createInvoice(shop, "INV-RETRY-100", 100, "2026-12-27");

test("all typed amount formats parse to whole taka", () => {
  for (const v of [100, "100", "100.00", "১০০", "৳১০০", " 100 ", "১০০.০০"]) {
    assert.equal(parseTakaInput(v), 100, JSON.stringify(v));
    assert.ok(Number.isInteger(parseTakaInput(v)), JSON.stringify(v));
  }
  assert.equal(parseTakaInput("1,000"), 1000);
  assert.equal(parseTakaInput("১,০০০"), 1000);
  assert.ok(!Number.isInteger(parseTakaInput("100.50")));
  assert.ok(Number.isNaN(parseTakaInput("abc")));
});

test("Bangla map: balance and open-checkout errors are not whole-number errors", () => {
  const bn = retailerStrings("bn");
  const whole = retailerError(bn, "amount must be a whole number of taka above 0");
  assert.match(whole, /পূর্ণ সংখ্যায়/);
  const exceeds = retailerError(bn, "amount exceeds the invoice balance of ৳0");
  assert.notEqual(exceeds, whole);
  assert.match(exceeds, /বকেয়ার চেয়ে বেশি/);
  const open = retailerError(bn, "A bKash checkout is already open for this bill — finish that payment, or wait for it to expire and try again.");
  assert.notEqual(open, whole);
  assert.match(open, /ইতিমধ্যে শুরু/);
});

test("retrying Pay returns the same open checkout, no second reservation", async () => {
  delete process.env.BKASH_SANDBOX;
  const first = await startBkashCheckout(inv, parseTakaInput("১০০"));
  assert.equal(first.ok, true, JSON.stringify(first));
  const before = createCount;
  // Every retry shape the retailer tried live: English, Bengali,
  // retype, decimal — all must land on the same hosted checkout.
  for (const v of ["100", "১০০", "100.00", 100]) {
    const retry = await startBkashCheckout(inv, parseTakaInput(v));
    assert.equal(retry.ok, true, `${JSON.stringify(v)}: ${JSON.stringify(retry)}`);
    if (first.ok && retry.ok) {
      assert.equal(retry.bkashURL, first.bkashURL);
      assert.equal(retry.attemptId, first.attemptId);
    }
  }
  assert.equal(createCount, before, "no new bKash create on retry");
});

test("a different amount while a checkout is open says so, not whole-number", async () => {
  const res = await startBkashCheckout(inv, 50);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 409);
    assert.match(res.error, /already open/);
    assert.doesNotMatch(res.error, /whole/);
  }
});

test("amount above the balance still refuses as exceeds-balance", async () => {
  const inv2 = await db.createInvoice(shop, "INV-RETRY-OVER", 100, "2026-12-27");
  const res = await startBkashCheckout(inv2, 150);
  assert.equal(res.ok, false);
  if (!res.ok) assert.match(res.error, /exceeds the invoice balance/);
});
