// ASR consent gate (v0.11.2, review P1 item 1c): /api/call/asr must run
// the SAME shared call gate as the outbound path (lib/call.ts
// canPhoneCall) BEFORE any uploaded audio reaches Groq — invoice OPEN
// with no open dispute AND an explicit call-permission record. A
// missing permission record is blocked (silence is not consent), and
// a settled / disputed / closed invoice is rejected. Groq is stubbed
// at the fetch level and every test asserts how many times it was
// called: blocked requests must never call it at all.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("asr_gate");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
// A dummy key so groqTranscribe reaches the (stubbed) fetch instead
// of throwing for a missing key — the stub below is what proves
// whether Groq was called.
process.env.GROQ_API_KEY = "asr-gate-test-key-not-a-real-key";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const asrRoute = await import("../app/api/call/asr/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.GROQ_API_KEY;
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

// No permission record at all — the default-deny case.
const shopNoPerm = await db.createShop("NoPerm Shop", "01710000011", 50000);
const invNoPerm = await db.createInvoice(shopNoPerm, "INV-AG1", 10000, "2026-12-20");

// Explicit do-not-call.
const shopDenied = await db.createShop("Denied Shop", "01710000012", 50000);
const invDenied = await db.createInvoice(shopDenied, "INV-AG2", 5000, "2026-12-20");
await db.setPermission(shopDenied, false, { capturedBy: "test" });

// Permission granted, but the invoice is settled.
const shopSettled = await db.createShop("Settled Shop", "01710000013", 50000);
const invSettled = await db.createInvoice(shopSettled, "INV-AG3", 5000, "2026-12-20");
await db.setPermission(shopSettled, true, { capturedBy: "test" });
await db.settleInvoice(invSettled);

// Permission granted, but the invoice is disputed.
const shopDisputed = await db.createShop("Disputed Shop", "01710000014", 50000);
const invDisputed = await db.createInvoice(shopDisputed, "INV-AG4", 5000, "2026-12-20");
await db.setPermission(shopDisputed, true, { capturedBy: "test" });
await db.openDispute(invDisputed, "goods were damaged", "OTHER");

// Permission granted, invoice OPEN — the only case that may transcribe.
const shopOk = await db.createShop("Ok Shop", "01710000015", 50000);
const invOk = await db.createInvoice(shopOk, "INV-AG5", 10000, "2026-12-20");
await db.setPermission(shopOk, true, { capturedBy: "test", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent — the gate must pass for Groq to be reached

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

const loginRes = await loginRoute.POST(
  new Request("http://localhost/api/auth/login", withCsrf( {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "boss", password: "bosspass1" }),
  }))
);
assert.equal(loginRes.status, 200, "fixture login must succeed");
const bossCookie = cookieOf(loginRes);
assert.ok(bossCookie);

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

// --- Groq stub ------------------------------------------------------------
// Counts every call to the Groq transcription endpoint and answers a
// canned Bangla transcript. Anything else falls through to real fetch
// (nothing else in these tests uses the network).

let groqCalls = 0;
globalThis.fetch = (async (input: unknown, init?: unknown) => {
  const url = String(input);
  if (url.includes("api.groq.com")) {
    groqCalls += 1;
    return new Response(JSON.stringify({ text: "হ্যাঁ, হিসাবটা ঠিক আছে" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  return realFetch(input as never, init as never);
}) as typeof fetch;

function asrForm(invoiceId: number): FormData {
  const form = new FormData();
  form.append("audio", new File([new Uint8Array(1024)], "audio.webm", { type: "audio/webm" }));
  form.append("invoiceId", String(invoiceId));
  return form;
}

async function postAsr(invoiceId: number): Promise<Response> {
  return asrRoute.POST(
    reqWithCookie("http://localhost/api/call/asr", bossCookie as string, {
      method: "POST",
      body: asrForm(invoiceId),
    })
  );
}

// --- the gate -------------------------------------------------------------

test("1c: ASR without any permission record → 403 and Groq never called", async () => {
  groqCalls = 0;
  const res = await postAsr(invNoPerm);
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /No permission/);
  assert.equal(groqCalls, 0, "no audio may reach Groq without a permission record");
});

test("1c: ASR with explicit do-not-call → 403 and Groq never called", async () => {
  groqCalls = 0;
  const res = await postAsr(invDenied);
  assert.equal(res.status, 403);
  assert.equal(groqCalls, 0, "no audio may reach Groq for a do-not-call shop");
});

test("1c: ASR on a settled invoice → 409 and Groq never called", async () => {
  groqCalls = 0;
  const res = await postAsr(invSettled);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /settled/);
  assert.equal(groqCalls, 0, "no audio may reach Groq for a settled invoice");
});

test("1c: ASR on a disputed invoice → 409 and Groq never called", async () => {
  groqCalls = 0;
  const res = await postAsr(invDisputed);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /Dispute open/);
  assert.equal(groqCalls, 0, "no audio may reach Groq while a dispute is open");
});

test("1c: ASR on an unknown invoice → 404 and Groq never called", async () => {
  groqCalls = 0;
  const res = await postAsr(999999);
  assert.equal(res.status, 404);
  assert.equal(groqCalls, 0, "no audio may reach Groq for an unknown invoice");
});

test("1c: ASR on a permitted OPEN invoice → 200 and Groq called exactly once", async () => {
  groqCalls = 0;
  const res = await postAsr(invOk);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).text, "হ্যাঁ, হিসাবটা ঠিক আছে");
  assert.equal(groqCalls, 1, "the permitted case must still transcribe");
});
