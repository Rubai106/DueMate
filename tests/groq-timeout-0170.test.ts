// v0.17.0, final transformation, audit F-02 — Groq timeouts:
// groqChat/groqTranscribe must abort on a hung provider (chat ~30 s,
// ASR ~60 s) instead of hanging the call turn forever, and the abort
// must surface through the existing 502 path ("The AI line is
// unavailable right now."), not as a hung request or a crash.
//
// The hanging mock below behaves like real fetch: it never answers,
// but it rejects with the signal's reason the moment the signal
// aborts. A mock that ignored the signal would hang the test itself
// — passing a signal the provider ignores is exactly the bug this
// item fixes, so the mock must honour it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("groq_timeout_0170");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.GROQ_API_KEY = "test-only-groq-key-for-timeout-tests-0170";
process.env.RECEIPT_HMAC_SECRET = "test-only-receipt-hmac-secret-for-timeout-tests-0170";
process.env.RETAILER_LINK_SECRET = "test-only-retailer-link-secret-for-timeout-tests-0170";

const groq = await import("../lib/groq.ts");
const call = await import("../lib/call.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.GROQ_API_KEY;
  await teardownTestSchema(schema, db);
});

// v0.11.13: normalise CRLF.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const repo = (p: string) => readSrc(path.join(process.cwd(), p));

// --- fixtures (same shape as tests/phase3.test.ts) -------------------------
const shop = await db.createShop("Timeout Test Shop", "01710000081", 50000);
await db.setPermission(shop, true, { capturedBy: "test", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent — the gate must pass for Groq to be reached
const invOpen = await db.createInvoice(shop, "INV-TO1", 10000, "2026-12-20");

// --- hanging fetch: never answers, honours the abort signal --------------
let seenSignal: AbortSignal | null = null;
function hangForever(): void {
  seenSignal = null;
  globalThis.fetch = (async (_input: unknown, init?: unknown) => {
    const signal = (init as { signal?: AbortSignal } | undefined)?.signal;
    seenSignal = signal ?? null;
    return new Promise((_resolve, reject) => {
      // AbortSignal.timeout's timer is UNREFED: it does not keep the
      // event loop alive on its own. In production that is fine (the
      // server always has live handles), but in this test process the
      // abort would never get the chance to fire — Node 22 cancels
      // the pending test with "Promise resolution is still pending
      // but the event loop has already resolved" (that is exactly how
      // CI run 48075347219 failed). So the mock holds the loop open
      // with a refed timer, cleared the moment the abort fires; if
      // the abort never fires, the test fails loudly after 5 s
      // instead of hanging or being cancelled mysteriously.
      const keepAlive = setTimeout(
        () => reject(new Error("mock fetch never answered and its abort never fired")),
        5000
      );
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(keepAlive);
          reject(signal.reason);
        },
        { once: true }
      );
    });
  }) as unknown as typeof fetch;
}

test("F-02: groqChat aborts a hanging provider (TimeoutError, fast)", async () => {
  hangForever();
  const t0 = Date.now();
  await assert.rejects(
    groq.groqChat([{ role: "user", content: "hello" }], { timeoutMs: 50 }),
    (e: unknown) => (e as Error).name === "TimeoutError"
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 5000, `the abort must fire in ~50 ms, not hang — took ${elapsed} ms`);
  assert.ok(seenSignal instanceof AbortSignal, "groqChat must pass an abort signal to fetch");
  assert.equal(seenSignal?.aborted, true, "the signal must have fired");
});

test("F-02: groqTranscribe aborts a hanging provider (TimeoutError, fast)", async () => {
  hangForever();
  const t0 = Date.now();
  await assert.rejects(
    groq.groqTranscribe(Buffer.from("fake-audio"), "audio.webm", { timeoutMs: 50 }),
    (e: unknown) => (e as Error).name === "TimeoutError"
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 5000, `the abort must fire in ~50 ms, not hang — took ${elapsed} ms`);
  assert.ok(seenSignal instanceof AbortSignal, "groqTranscribe must pass an abort signal to fetch");
});

test("F-02: production defaults are chat ~30 s, ASR ~60 s", () => {
  assert.equal(groq.GROQ_CHAT_TIMEOUT_MS, 30_000, "chat timeout default is 30 s");
  assert.equal(groq.GROQ_ASR_TIMEOUT_MS, 60_000, "ASR timeout default is 60 s");
  const src = repo("lib/groq.ts");
  assert.match(src, /AbortSignal\.timeout\(opts\?\.timeoutMs \?\? GROQ_CHAT_TIMEOUT_MS\)/);
  assert.match(src, /AbortSignal\.timeout\(opts\?\.timeoutMs \?\? GROQ_ASR_TIMEOUT_MS\)/);
});

test("F-02: an answering provider still works — the signal breaks nothing", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "হ্যাঁ" } }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
  const text = await groq.groqChat([{ role: "user", content: "hello" }], { timeoutMs: 5000 });
  assert.equal(text, "হ্যাঁ");
});

test("F-02: a hung provider surfaces as 502 through runCallTurn (the existing path)", async () => {
  hangForever();
  const t0 = Date.now();
  const res = await call.runCallTurn(invOpen, [], { groqTimeoutMs: 50 });
  const elapsed = Date.now() - t0;
  assert.equal(res.ok, false, "a hung provider must not hang the turn — it must fail");
  if (!res.ok) {
    assert.equal(res.status, 502, "the existing 502 path surfaces the timeout");
    // v0.26.0: same opening sentence, now followed by the reason (timeout).
    assert.match(String(res.error), /^The AI line is unavailable right now\./);
    assert.match(String(res.error), /did not answer in time/);
  }
  assert.ok(elapsed < 5000, `the turn must answer in ~50 ms, not hang — took ${elapsed} ms`);
});
