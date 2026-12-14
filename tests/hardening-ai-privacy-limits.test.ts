// Hardening: AI privacy (P0), monthly AI limit definition (P1),
// bookkeeping entitlement gate (P1).
//
// Privacy: the Groq chat payload must carry no shop name, invoice
// number, or phone — system prompt is generic, history turns are
// scrubbed (scrubProviderIdentifiers). Amounts/dates stay.
// Limit: ONE definition — max_ai_per_month counts
// provider_usage_events this Dhaka month, chat+ASR+TTS each 1
// (lib/workspace.ts AI_USAGE_LIMIT_DEFINITION), enforced in the
// respond/asr/tts routes after callingGate.
// Bookkeeping: bookkeepingGate refuses only an assigned plan with
// bookkeeping explicitly off, or a suspended workspace.
//
// DB tests use an isolated schema (pg-test-setup pattern) and skip
// when DATABASE_URL is unset; the pure sanitizer/payload tests run
// either way.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createHash } from "node:crypto";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);

const hasDb = Boolean(process.env.DATABASE_URL);
let schema: string | undefined;
let db: any;
if (hasDb) {
  const setup = await import("./pg-test-setup.mjs");
  ({ schema, db } = await setup.setupTestSchema("hardening_ai_privacy"));
  after(() => setup.teardownTestSchema(schema!, db));
}

const intelligence = await import("../lib/intelligence.ts");
const call = await import("../lib/call.ts");
const workspace = await import("../lib/workspace.ts");
const plans = hasDb ? await import("../lib/plans.ts") : null;

const dbTest = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !hasDb && "DATABASE_URL not set" }, fn);

// --- Pure privacy units -----------------------------------------------------

test("scrubProviderIdentifiers: exact shop/invoice/phone become generic references", () => {
  const out = intelligence.scrubProviderIdentifiers(
    "Karim Traders-এর INV-221 চালান, ফোন 01710000091, বাকি ৩০,০০০ টাকা, তারিখ 2026-12-20",
    { shopName: "Karim Traders", invoiceNumber: "INV-221", phone: "01710000091" }
  );
  assert.ok(!out.includes("Karim Traders"));
  assert.ok(!out.includes("INV-221"));
  assert.ok(!out.includes("01710000091"));
  assert.ok(out.includes("আপনার দোকান"));
  assert.ok(out.includes("এই চালান"));
  assert.ok(out.includes("ফোন নম্বর"));
  // Negotiation-necessary facts survive untouched.
  assert.ok(out.includes("৩০,০০০ টাকা"), "amount preserved");
  assert.ok(out.includes("2026-12-20"), "date preserved");
});

test("scrubProviderIdentifiers: phone/invoice-like patterns scrubbed without context", () => {
  // The TTS-route case: no shop/invoice context, patterns only.
  const out = intelligence.scrubProviderIdentifiers(
    "INV-999 আর DM-1042 চালানে +8801710000091 বা ০১৭১০০০০০৯২ নম্বরে ৫,০০০ টাকা"
  );
  assert.ok(!out.includes("INV-999"));
  assert.ok(!out.includes("DM-1042"));
  assert.ok(!out.includes("8801710000091"));
  assert.ok(!out.includes("০১৭১০০০০০৯২"));
  assert.ok(out.includes("৫,০০০ টাকা"), "amount preserved");
});

test("scrubProviderIdentifiers: ordinary negotiation text is unchanged", () => {
  const text = "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?";
  assert.equal(intelligence.scrubProviderIdentifiers(text, { shopName: "Karim Traders", invoiceNumber: "INV-221" }), text);
});

test("aiPayload: structured allowlist only, description names the boundary", () => {
  assert.deepEqual(
    intelligence.aiPayload({ intent: "clarify", amount: 5000, date: "2026-12-20", shop: "Karim Traders", invoice: "INV-221", phone: "01710000091" }),
    { intent: "clarify", amount: 5000, date: "2026-12-20" }
  );
  assert.match(intelligence.AI_PROVIDER_PAYLOAD_DESCRIPTION, /no shop name, invoice number, or phone number/);
  assert.match(workspace.AI_USAGE_LIMIT_DEFINITION, /provider_usage_events/);
});

// --- DB fixtures --------------------------------------------------------------

async function mkDistributor(name: string, status = "approved"): Promise<number> {
  return (await db.getPool().query(
    "INSERT INTO distributors(name,status) VALUES($1,$2) RETURNING id", [name, status]
  )).rows[0].id;
}

async function seedUsage(distributorId: number, key: string, requestType = "chat", opts: { success?: boolean; lastMonth?: boolean } = {}) {
  await db.getPool().query(
    `INSERT INTO provider_usage_events(distributor_id,provider,model,feature,request_type,success,idempotency_key,created_at)
     VALUES($1,'groq','test-model','browser_negotiation',$2,$3,$4,
       CASE WHEN $5 THEN (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka') - interval '1 day') AT TIME ZONE 'Asia/Dhaka'
            ELSE now() END)`,
    [distributorId, requestType, opts.success ?? true, key, opts.lastMonth ?? false]
  );
}

async function sessionCookie(distributorId: number, username: string): Promise<string> {
  const user = (await db.getPool().query(
    `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at)
     VALUES($1,'x','admin',$2,now()) RETURNING id`, [username, distributorId]
  )).rows[0];
  const token = `tok-${username}-${Math.random()}`;
  await db.getPool().query(
    "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [user.id, createHash("sha256").update(token).digest("hex")]
  );
  return `duemate_session=${token}`;
}

// --- Privacy: outgoing Groq payload ------------------------------------------

dbTest("runCallTurn: outgoing Groq payload has no shop/invoice/phone, amount stays", async () => {
  const dist = await mkDistributor("PrivacyCo");
  const shopId = await db.createShop("Karim Traders", "01710000091", 50000, dist);
  const invoiceId = await db.createInvoice(shopId, "INV-221", 30000, "2027-06-01");
  await db.setPermission(shopId, true, { capturedBy: "retailer", channel: "retailer-phone" });

  const captured: { url: string; body: string }[] = [];
  const realFetch = globalThis.fetch;
  const realKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "test-key-not-real";
  globalThis.fetch = (async (url: string, init: any) => {
    captured.push({ url: String(url), body: String(init?.body ?? "") });
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "ঠিক আছে, কবে দিতে পারবেন? [NONE]" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;
  try {
    const result = await call.runCallTurn(invoiceId, [
      { role: "assistant", content: "Karim Traders-এর INV-221 চালানে ৩০,০০০ টাকা বাকি আছে।" },
      { role: "user", content: "আমি Karim Traders থেকে বলছি, নম্বর 01710000091, INV-221 নিয়ে ৫,০০০ টাকা দিতে পারি।" },
    ]);
    assert.equal(result.ok, true);
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = realKey;
  }
  assert.equal(captured.length, 1, "one Groq chat request");
  const body = captured[0].body;
  assert.ok(!body.includes("Karim Traders"), "shop name must not leave");
  assert.ok(!body.includes("INV-221"), "invoice number must not leave");
  assert.ok(!body.includes("01710000091"), "phone must not leave");
  assert.ok(body.includes("30,000"), "amount due stays in the system prompt");
  assert.ok(body.includes("৫,০০০"), "retailer's amount stays in history");
  // The turn recorded exactly one chat usage event for the workspace.
  assert.equal(await workspace.countAiUsageThisMonth(dist), 1);
});

// --- Monthly AI limit -----------------------------------------------------------

dbTest("callLimitGate counts provider_usage_events (chat+asr+tts, failed too), Dhaka month only", async () => {
  const dist = await mkDistributor("LimitCo");
  const other = await mkDistributor("LimitOther");
  const plan = await plans!.createPlanVersion({
    code: "hardening-limit", name: "Hardening Limit", maxAiPerMonth: 3,
    features: { bookkeeping: true, retailer_links: true, ai_negotiation: true, bkash_links: true },
    createdBy: "test",
  });
  await plans!.assignPlan({ distributorId: dist, planId: plan.id, actor: "platform:test" });

  await seedUsage(dist, "limit-old-month", "chat", { lastMonth: true });
  await seedUsage(other, "limit-other-dist", "chat");
  await seedUsage(dist, "limit-chat", "chat");
  await seedUsage(dist, "limit-asr", "asr");
  assert.equal(await workspace.countAiUsageThisMonth(dist), 2, "last-month and other-workspace events excluded");
  assert.equal((await workspace.callLimitGate(dist)).ok, true, "under the cap");

  await seedUsage(dist, "limit-tts-failed", "tts", { success: false });
  assert.equal(await workspace.countAiUsageThisMonth(dist), 3);
  const gate = await workspace.callLimitGate(dist);
  assert.equal(gate.ok, false, "at the cap (failed TTS event counts — provider was called)");
  assert.match(gate.error, /3 AI requests per month/);
});

dbTest("respond/asr/tts routes refuse a capped workspace before spending", async () => {
  const dist = await mkDistributor("RouteLimitCo");
  const plan = await plans!.createPlanVersion({
    code: "hardening-route-limit", name: "Hardening Route Limit", maxAiPerMonth: 1,
    features: { bookkeeping: true, retailer_links: true, ai_negotiation: true, bkash_links: true },
    createdBy: "test",
  });
  await plans!.assignPlan({ distributorId: dist, planId: plan.id, actor: "platform:test" });
  await seedUsage(dist, "route-limit-1", "chat");
  const cookie = await sessionCookie(dist, "route-limit-owner");

  const respondRoute = await import("../app/api/call/respond/route.ts");
  const asrRoute = await import("../app/api/call/asr/route.ts");
  const ttsRoute = await import("../app/api/call/tts/route.ts");

  const respond = await respondRoute.POST(new Request("http://localhost/api/call/respond", withCsrf({
    method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ invoiceId: 1, text: "হ্যাঁ" }),
  })));
  assert.equal(respond.status, 403);
  assert.match((await respond.json()).error, /AI requests per month/);

  const asr = await asrRoute.POST(new Request("http://localhost/api/call/asr", withCsrf({
    method: "POST", headers: { cookie },
  })));
  assert.equal(asr.status, 403);
  assert.match((await asr.json()).error, /AI requests per month/);

  const tts = await ttsRoute.POST(new Request("http://localhost/api/call/tts", withCsrf({
    method: "POST", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ text: "ধন্যবাদ" }),
  })));
  assert.equal(tts.status, 403);
  assert.match((await tts.json()).error, /AI requests per month/);
});

// --- Bookkeeping entitlement ------------------------------------------------------

dbTest("bookkeepingGate: open by default and on trial, refused when plan disables it or suspended", async () => {
  const approved = await mkDistributor("BookApproved");
  assert.equal((await workspace.bookkeepingGate(approved)).ok, true);

  const trial = await mkDistributor("BookTrial", "trial");
  assert.equal((await workspace.bookkeepingGate(trial)).ok, true, "trial bookkeeping is open");

  const noBook = await mkDistributor("BookOff");
  const plan = await plans!.createPlanVersion({
    code: "hardening-no-bookkeeping", name: "No Bookkeeping",
    features: { bookkeeping: false, retailer_links: true, ai_negotiation: true, bkash_links: true },
    createdBy: "test",
  });
  await plans!.assignPlan({ distributorId: noBook, planId: plan.id, actor: "platform:test" });
  const refused = await workspace.bookkeepingGate(noBook);
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 403);
  assert.match(refused.error, /Bookkeeping is not included/);
  assert.match(refused.error, /Existing records stay readable/);

  const suspended = await mkDistributor("BookSuspended", "suspended");
  const suspGate = await workspace.bookkeepingGate(suspended);
  assert.equal(suspGate.ok, false);
  assert.match(suspGate.error, /suspended/);
});
