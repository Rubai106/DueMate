// v0.11.16 independent-review fix batch — Item 4: auto-call tick
// auth prefers the header; Item 5a: provider health endpoint.
// Same tmpdir-DB + direct-Request pattern as tests/auto-call.test.ts.
// All dynamic imports at the TOP (see tests/auto-call.test.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("review_01116_tick_health");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.AUTO_CALL_TICK_SECRET = "test-tick-secret-01116";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.GROQ_API_KEY;
delete process.env.BKASH_USERNAME;
delete process.env.BKASH_PASSWORD;
delete process.env.BKASH_APP_KEY;
delete process.env.BKASH_APP_SECRET;

const tickRoute = await import("../app/api/calls/auto/tick/route.ts");
const healthRoute = await import("../app/api/health/route.ts");

after(async () => {
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.AUTO_CALL_TICK_SECRET;
  delete process.env.GROQ_API_KEY;
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_PHONE_NUMBER;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  await teardownTestSchema(schema, db);
});

const TICK = "http://localhost/api/calls/auto/tick";
const SECRET = "test-tick-secret-01116";

test("item 4: tick auth prefers the header — good header runs, bad header is 403", async () => {
  const good = await tickRoute.GET(new Request(TICK, withCsrf( { headers: { "x-auto-call-secret": SECRET } })));
  assert.equal(good.status, 200);
  const body = (await good.json()) as { tickSecretConfigured: boolean };
  assert.equal(body.tickSecretConfigured, true);
  const bad = await tickRoute.GET(new Request(TICK, withCsrf( { headers: { "x-auto-call-secret": "wrong" } })));
  assert.equal(bad.status, 403);
  const noAuth = await tickRoute.GET(new Request(TICK));
  assert.equal(noAuth.status, 401);
});

test("item 4: a good header wins over a bad query token; the query token still works alone", async () => {
  const headerWins = await tickRoute.GET(
    new Request(`${TICK}?token=wrong`, withCsrf( { headers: { "x-auto-call-secret": SECRET } }))
  );
  assert.equal(headerWins.status, 200, "good header is not defeated by a stale query token");
  const badHeaderWins = await tickRoute.GET(
    new Request(`${TICK}?token=${SECRET}`, withCsrf( { headers: { "x-auto-call-secret": "wrong" } }))
  );
  assert.equal(badHeaderWins.status, 403, "a wrong header is a 403 even with a good query token");
  // The ?token= fallback is deliberately kept (UptimeRobot free
  // cannot send custom headers) — it must keep working.
  const query = await tickRoute.GET(new Request(`${TICK}?token=${SECRET}`));
  assert.equal(query.status, 200);
  const badQuery = await tickRoute.GET(new Request(`${TICK}?token=wrong`));
  assert.equal(badQuery.status, 403);
});

// --- Item 5a: provider health -----------------------------------------------
// GET /api/health reports configured + reachable per provider, and
// must never leak a credential value in its response.

interface HealthBody {
  status: string;
  checkedAt: string;
  providers: {
    groq: { configured: boolean; reachable: boolean };
    twilio: { configured: boolean; reachable: boolean };
    bkash: { configured: boolean; reachable: boolean; mode: string };
  };
}

async function getHealth(): Promise<HealthBody> {
  const res = await healthRoute.GET();
  assert.equal(res.status, 200);
  return (await res.json()) as HealthBody;
}

test("item 5a: health reports unconfigured providers, leaks nothing", async () => {
  const body = await getHealth();
  assert.equal(body.status, body.providers.bkash.reachable ? "ok" : "degraded", "sandbox bKash configured by public defaults; status follows reachability");
  assert.equal(body.providers.groq.configured, false);
  assert.equal(body.providers.twilio.configured, false);
  assert.equal(body.providers.bkash.configured, true, "public sandbox defaults configure sandbox mode");
  assert.equal(body.providers.bkash.mode, "sandbox", "sandbox is the default");
  assert.equal(typeof body.providers.groq.reachable, "boolean");
  assert.equal(typeof body.providers.twilio.reachable, "boolean");
  assert.equal(typeof body.providers.bkash.reachable, "boolean");
  assert.ok(!Number.isNaN(Date.parse(body.checkedAt)), "checkedAt is a real timestamp");
  assert.deepEqual(Object.keys(body.providers).sort(), ["bkash", "groq", "twilio"]);
});

test("item 5a: health reports configured providers without leaking their values", async () => {
  process.env.GROQ_API_KEY = "gsk-test-groq-key-01116-do-not-leak";
  process.env.TWILIO_ACCOUNT_SID = "AC-test-twilio-sid-01116";
  process.env.TWILIO_AUTH_TOKEN = "test-twilio-token-01116-do-not-leak";
  process.env.TWILIO_PHONE_NUMBER = "+155500001116";
  process.env.BKASH_USERNAME = "test-bkash-user-01116";
  process.env.BKASH_PASSWORD = "test-bkash-pass-01116-do-not-leak";
  process.env.BKASH_APP_KEY = "test-bkash-key-01116";
  process.env.BKASH_APP_SECRET = "test-bkash-secret-01116-do-not-leak";
  try {
    const res = await healthRoute.GET();
    assert.equal(res.status, 200);
    const raw = await res.text();
    for (const secret of [
      "gsk-test-groq-key-01116-do-not-leak",
      "AC-test-twilio-sid-01116",
      "test-twilio-token-01116-do-not-leak",
      "+155500001116",
      "test-bkash-user-01116",
      "test-bkash-pass-01116-do-not-leak",
      "test-bkash-key-01116",
      "test-bkash-secret-01116-do-not-leak",
    ]) {
      assert.ok(!raw.includes(secret), `health response must not contain ${secret.slice(0, 12)}…`);
    }
    const body = JSON.parse(raw) as HealthBody;
    assert.equal(body.providers.groq.configured, true);
    assert.equal(body.providers.twilio.configured, true);
    assert.equal(body.providers.bkash.configured, true);
    // Status follows the reachable flags, whatever the network did:
    // "degraded" exactly when a configured provider is unreachable.
    const anyUnreachable =
      !body.providers.groq.reachable || !body.providers.twilio.reachable || !body.providers.bkash.reachable;
    assert.equal(body.status, anyUnreachable ? "degraded" : "ok");
  } finally {
    delete process.env.GROQ_API_KEY;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
    delete process.env.BKASH_USERNAME;
    delete process.env.BKASH_PASSWORD;
    delete process.env.BKASH_APP_KEY;
    delete process.env.BKASH_APP_SECRET;
  }
});
