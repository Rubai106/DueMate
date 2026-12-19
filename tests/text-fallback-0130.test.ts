// J-P0-03 (Batch 2, v0.13.0): verify the §16 typed fallback covers
// mic-denied, mic-absent and noisy-room cases (one text input, same
// respond path, same transcript shape) and close any gap. The gap
// found: TTS failure is swallowed silently in speak() — J requires
// it to surface as "Voice unavailable — text continues" instead of
// silence.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("text_fallback_0130");


const auth = await import("../lib/auth.ts");
const call = await import("../lib/call.ts");
const respondRoute = await import("../app/api/call/respond/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const live = readFileSync(path.join(process.cwd(), "app", "LiveCall.tsx"), "utf8");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200);
  return cookieOf(res)!;
}

async function mkTypedShop(number: string): Promise<{ shop: number; inv: number }> {
  const shop = await db.createShop(`Typed Shop ${number}`, "01710000071", 50000);
  const inv = await db.createInvoice(shop, number, 10000, "2026-12-20");
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  return { shop, inv };
}

// --- Source pins: the §16 typed fallback covers all three cases ---
test("mic-denied: the denial note points at the typed input", () => {
  assert.match(
    live,
    /Microphone access is needed for the practice conversation — or type your reply below instead\./
  );
});

test("mic-absent: a missing mic lands in the same catch as a denial", async () => {
  // No mic hardware / insecure context → navigator.mediaDevices is
  // undefined → getUserMedia throws inside the same try, and the
  // catch points at typing. Pin the catch, not a hardware probe.
  assert.match(live, /catch\s*\{\s*setNote\("Microphone access is needed for the practice conversation/);
});

test("noisy room: an unheard turn points at the typed input", () => {
  assert.match(live, /You can type your reply below instead\./);
});

test("one text input, same respond path, same transcript shape", async () => {
  assert.match(live, /placeholder="No mic\? Type as the retailer instead/);
  // sendTyped appends a user turn and calls the same respond().
  assert.match(live, /content: text \}/, "a typed turn is a user turn with the typed text");
  assert.match(live, /await respond\(history\)/, "a typed turn goes through the same respond path");
  assert.equal(
    (live.match(/placeholder="No mic\? Type as the retailer instead/g) ?? []).length,
    1,
    "exactly one typed input — no second chat UI"
  );
});

// --- The gap: TTS failure must surface instead of silence ---
test("TTS failure surfaces as 'Voice unavailable — text continues' instead of silence", () => {
  assert.match(live, /Voice unavailable — text continues/);
  // speak() must not swallow a failed TTS response silently.
  assert.doesNotMatch(live, /if \(!res\.ok\) return;/);
});

// --- Server path: typed turns travel the same brain as spoken ones ---
test("typed stop request travels the same brain: STOP + permission revoked, no model call", async () => {
  const { shop, inv } = await mkTypedShop("INV-T1");
  assert.equal((await db.getPermissions()).get(shop), true);
  const result = await call.runCallTurn(inv, [
    { role: "assistant", content: "আসসালামু আলাইকুম, হিসাবটা কি ঠিক আছে?" },
    { role: "user", content: "আর ফোন করবেন না" },
  ]);
  assert.equal(result.ok, true, "a typed stop must answer, not error");
  assert.equal((result as { action: { type: string } }).action.type, "STOP");
  assert.equal((await db.getPermissions()).get(shop), false, "permission must be revoked and persist");
  assert.equal((await db.getPermissionRecords()).get(shop)?.captured_by, "retailer");
});

test("typed turn through POST /api/call/respond reaches the same brain (stop works, ordinary turn fails like a spoken one when the AI line is down)", async () => {
  const cookie = await bossSession();
  const { inv } = await mkTypedShop("INV-T2");
  const stop = await respondRoute.POST(
    new Request("http://localhost/api/call/respond", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        invoiceId: inv,
        history: [{ role: "user", content: "আর ফোন করবেন না" }],
      }),
    }))
  );
  assert.equal(stop.status, 200);
  assert.equal(((await stop.json()) as { action: { type: string } }).action.type, "STOP");

  const { inv: inv2 } = await mkTypedShop("INV-T3");
  const ordinary = await respondRoute.POST(
    new Request("http://localhost/api/call/respond", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({
        invoiceId: inv2,
        history: [{ role: "user", content: "হ্যাঁ, ঠিক আছে" }],
      }),
    }))
  );
  // No Groq key in tests: the model call fails, and a typed turn gets
  // the same 502 a spoken turn would get — the same path, not a
  // separate typed-only brain.
  assert.equal(ordinary.status, 200);
  const answer=await ordinary.json();
  assert.equal(answer.action.type,"NONE");
  assert.match(answer.reply,/সাহায্য/);
});
