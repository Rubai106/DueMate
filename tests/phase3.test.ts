// Phase 3 (v0.11.0, P2) tests. Same tmpdir-DB pattern as
// tests/phase1.test.ts: route handlers called directly with Request
// objects, no network, no server.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phase3");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.RECEIPT_HMAC_SECRET = "phase3-test-secret-not-a-real-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.NEXT_PUBLIC_APP_URL;
delete process.env.GROQ_API_KEY;

const auth = await import("../lib/auth.ts");
const receipts = await import("../lib/receipts.ts");
const rules = await import("../lib/rules.ts");
const importRows = await import("../lib/importRows.ts");
const rateLimit = await import("../lib/ai-rate-limit.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const respondRoute = await import("../app/api/call/respond/route.ts");
const asrRoute = await import("../app/api/call/asr/route.ts");
const ttsRoute = await import("../app/api/call/tts/route.ts");
const verifyRoute = await import("../app/api/receipts/verify/route.ts");

after(() => teardownTestSchema(schema, db));

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const boss2Id = await db.createUser("boss2", auth.hashPassword("boss2pass1"), "admin");
await db.setUserPassword(boss2Id, auth.hashPassword("boss2pass1"), new Date().toISOString());

const shop = await db.createShop("Phase3 Shop", "01710000001", 50000);
await db.setPermission(shop, true, { capturedBy: "test", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent — the gate must pass for Groq to be reached
const invOpen = await db.createInvoice(shop, "INV-P3", 10000, "2026-12-20");
const invKept = await db.createInvoice(shop, "INV-P3K", 15000, "2026-11-25");
const invLegacy = await db.createInvoice(shop, "INV-P3L", 15000, "2026-11-25");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function loginAs(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  assert.equal(res.status, 200, `fixture login as ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}

const bossCookie = await loginAs("boss", "bosspass1");
const boss2Cookie = await loginAs("boss2", "boss2pass1");

function sessionKey(cookie: string): string {
  const token = cookie.split("=")[1];
  return auth.hashToken(token);
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

// --- 3a: receipts: HMAC + random codes ------------------------------------

test("3a: new receipts are HMAC and legacy plain-SHA receipts still verify", () => {
  const hmac = receipts.receiptHash("DM-ABCDEF", 7, 15000, "2026-11-25");
  const legacy = receipts.legacyReceiptHash("DM-ABCDEF", 7, 15000, "2026-11-25");
  assert.notEqual(hmac, legacy, "HMAC must differ from the plain hash of the same facts");
  assert.equal(receipts.verifyReceiptHashKind("DM-ABCDEF", 7, 15000, "2026-11-25", hmac), "hmac");
  assert.equal(receipts.verifyReceiptHashKind("DM-ABCDEF", 7, 15000, "2026-11-25", legacy), "legacy");
  assert.equal(receipts.verifyReceiptHash("DM-ABCDEF", 7, 15000, "2026-11-25", hmac), true);
  assert.equal(receipts.verifyReceiptHash("DM-ABCDEF", 7, 15000, "2026-11-25", legacy), true);
  assert.equal(receipts.verifyReceiptHashKind("DM-ABCDEF", 7, 15000, "2026-11-25", "0".repeat(64)), null);
  assert.equal(receipts.verifyReceiptHash("DM-ABCDEF", 7, 14000, "2026-11-25", hmac), false);
});

test("3a: generated receipt codes are random DM- + 16 alphanumerics", () => {
  const codes = new Set(Array.from({ length: 50 }, () => receipts.generateReceiptCode()));
  assert.equal(codes.size, 50, "50 generated codes must all differ");
  for (const code of codes) {
    assert.match(code, /^DM-[A-Z2-9]{16}$/);
  }
});

test("3a: closePromise mints a random HMAC receipt, verifies as hmac, and is idempotent", async () => {
  const promiseId = await db.createPromise(invKept, 15000, "2026-11-25");
  await db.recordPayment(invKept, 15000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  const first = await db.closePromise(promiseId, "KEPT");
  assert.ok(first.receiptCode);
  assert.match(first.receiptCode, /^DM-[A-Z2-9]{16}$/);
  assert.notEqual(first.receiptCode, "DM-1042");
  const verified = await db.verifyReceipt(first.receiptCode);
  assert.ok(verified);
  assert.equal(verified.valid, true);
  assert.equal(verified.hashKind, "hmac");
  const second = await db.closePromise(promiseId, "KEPT");
  assert.equal(second.receiptCode, first.receiptCode, "closing twice returns the same receipt, no duplicate row");
  assert.equal((await db.listReceipts()).filter((r) => r.promise_id === promiseId).length, 1);
});

test("3a: a legacy (plain-SHA) receipt verifies as legacy, via db and via the route", async () => {
  const promiseId = await db.createPromise(invLegacy, 15000, "2026-11-25");
  await db.getPool().query("UPDATE promises SET status = 'KEPT' WHERE id = $1", [promiseId]);
  const legacyHash = receipts.legacyReceiptHash("DM-1042", promiseId, 15000, "2026-11-25");
  await db.getPool().query("INSERT INTO receipts (promise_id, code, hash) VALUES ($1, $2, $3)", [promiseId, "DM-1042", legacyHash]);
  const verified = await db.verifyReceipt("DM-1042");
  assert.ok(verified);
  assert.equal(verified.valid, true);
  assert.equal(verified.hashKind, "legacy");
  const res = await verifyRoute.GET(
    new Request("http://localhost/api/receipts/verify?code=DM-1042")
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { valid: boolean; hashKind: string };
  assert.equal(body.valid, true);
  assert.equal(body.hashKind, "legacy");
});

test("3a: BROKEN close mints no receipt", async () => {
  const promiseId = await db.createPromise(invOpen, 5000, "2026-12-20");
  const result = await db.closePromise(promiseId, "BROKEN");
  assert.equal(result.receiptCode, null);
  assert.equal((await db.listReceipts()).filter((r) => r.promise_id === promiseId).length, 0);
});

// --- 3b: AI-endpoint rate + size limits -----------------------------------

test("3b: limiter allows 30, denies the 31st, and resets in a new window", async () => {
  const key = "test-session-key-3b";
  const t0 = Date.now();
  for (let i = 0; i < 30; i++) {
    const r = await rateLimit.checkAiRateLimit(key, "unit-test-endpoint", t0);
    assert.equal(r.allowed, true, `request ${i + 1} must be allowed`);
  }
  assert.equal((await rateLimit.checkAiRateLimit(key, "unit-test-endpoint", t0)).allowed, false);
  assert.equal((await rateLimit.checkAiRateLimit(key, "unit-test-endpoint", t0)).remaining, 0);
  // A different session is unaffected.
  assert.equal((await rateLimit.checkAiRateLimit("another-session-key", "unit-test-endpoint", t0)).allowed, true);
  // A new 10-minute window resets the counter.
  const fresh = await rateLimit.checkAiRateLimit(key, "unit-test-endpoint", t0 + 11 * 60 * 1000);
  assert.equal(fresh.allowed, true);
  assert.equal(fresh.remaining, 29);
});

test("3b: respond under the limit passes the limiter (offline greeting or clarification)", async () => {
  const res = await respondRoute.POST(
    reqWithCookie("http://localhost/api/call/respond", boss2Cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invOpen, history: [] }),
    })
  );
  assert.notEqual(res.status, 429, "a first turn must not be rate-limited");
  assert.equal(res.status, 200);
});

test("3b: respond over the limit answers 429 with Retry-After; another session is unaffected", async () => {
  const key = sessionKey(bossCookie);
  for (let i = 0; i < rateLimit.AI_RATE_LIMIT_MAX; i++) {
    await rateLimit.checkAiRateLimit(key, "respond");
  }
  const res = await respondRoute.POST(
    reqWithCookie("http://localhost/api/call/respond", bossCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invOpen, history: [] }),
    })
  );
  assert.equal(res.status, 429);
  assert.ok(res.headers.get("Retry-After"), "429 must carry Retry-After");
  const body = (await res.json()) as { error: string };
  assert.match(body.error, /Too many requests/);
  // boss2 has used one respond turn: still under the limit.
  const other = await respondRoute.POST(
    reqWithCookie("http://localhost/api/call/respond", boss2Cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invOpen, history: [] }),
    })
  );
  assert.notEqual(other.status, 429);
});

test("3b: asr rejects a 10 MB+ audio upload with 413 and accepts a small one", async () => {
  const big = new File([new Uint8Array(11 * 1024 * 1024)], "audio.webm", { type: "audio/webm" });
  const bigForm = new FormData();
  bigForm.append("audio", big);
  bigForm.append("invoiceId", String(invOpen));
  const bigRes = await asrRoute.POST(
    reqWithCookie("http://localhost/api/call/asr", boss2Cookie, { method: "POST", body: bigForm })
  );
  assert.equal(bigRes.status, 413);
  const small = new File([new Uint8Array(1024)], "audio.webm", { type: "audio/webm" });
  const smallForm = new FormData();
  smallForm.append("audio", small);
  smallForm.append("invoiceId", String(invOpen));
  const smallRes = await asrRoute.POST(
    reqWithCookie("http://localhost/api/call/asr", boss2Cookie, { method: "POST", body: smallForm })
  );
  assert.notEqual(smallRes.status, 413, "a small upload must not be rejected for size");
  assert.notEqual(smallRes.status, 429, "a small upload must not be rate-limited");
  assert.equal(smallRes.status, 502, "no Groq key in tests, so transcription answers 502");
});

test("3b: tts over the limit answers 429", async () => {
  const key = sessionKey(bossCookie);
  for (let i = 0; i < rateLimit.AI_RATE_LIMIT_MAX; i++) {
    await rateLimit.checkAiRateLimit(key, "tts");
  }
  const res = await ttsRoute.POST(
    reqWithCookie("http://localhost/api/call/tts", bossCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    })
  );
  assert.equal(res.status, 429);
});

test("3b: an oversized JSON body answers 413 on respond", async () => {
  const res = await respondRoute.POST(
    reqWithCookie("http://localhost/api/call/respond", boss2Cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invOpen, history: [], pad: "x".repeat(70 * 1024) }),
    })
  );
  assert.equal(res.status, 413);
});

// --- 3c: exact delimited-token payment matching ---------------------------

test("3c: exact tokens still match; INV-2210 must not match INV-221", () => {
  const open = [{ id: 1, number: "INV-221", amount: 30000, status: "OPEN" }];
  assert.equal(rules.matchPayment({ amount: 30000, reference: "stripe pm INV-221" }, open), 1);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "INV-221" }, open), 1);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "inv-221" }, open), 1);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "paid INV/221 today" }, open), 1);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "INV-2210" }, open), null);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "INV-2211 payment" }, open), null);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "XINV-221" }, open), null);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "INV-22" }, open), null);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "INV-2210 and INV-221" }, open), 1);
  assert.equal(rules.matchPayment({ amount: 30000, reference: "no ref" }, open), null);
  assert.equal(rules.matchPayment({ amount: 5000, reference: "INV-221" }, open), null);
  assert.equal(rules.referenceNamesInvoice("INV-2210", "INV-221"), false);
  assert.equal(rules.referenceNamesInvoice("ref INV-221.", "INV-221"), true);
});

// --- 3d: RFC4180 CSV + honest confidence ----------------------------------

test("3d: multiline quoted fields parse to the right columns", () => {
  const rows = importRows.parseCsvText(
    'Shop,Invoice,Amount,Due date\r\n"Rahela\nStore",INV-301,"12,500",2026-12-05\r\n"Karim ""Big"" Traders",INV-302,8200,2026-12-10\r\n'
  );
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], ["Rahela\nStore", "INV-301", "12,500", "2026-12-05"]);
  assert.deepEqual(rows[2], ['Karim "Big" Traders', "INV-302", "8200", "2026-12-10"]);
  const drafts = importRows.sheetRowsToDraftRows(rows);
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].shopName, "Rahela\nStore");
  assert.equal(drafts[0].amount, 12500);
  assert.equal(drafts[0].uncertain, false);
  assert.equal(drafts[1].shopName, 'Karim "Big" Traders');
});

test("3d: confidence drops for missing amount / bad date / missing shop; clean rows score 100", () => {
  const rows = importRows.sheetRowsToDraftRows([
    ["Rahela Store", "INV-301", "12500", "2026-12-05"],
    ["Alam Store", "INV-303", "not a number", "2026-12-05"],
    ["Karim Traders", "INV-304", 5000, "garbage"],
    ["", "INV-305", 5000, "2026-12-05"],
    ["", "INV-306", "nope", "2026-12-05"],
  ]);
  assert.equal(rows[0].confidence, 100);
  assert.equal(rows[0].uncertain, false);
  assert.equal(rows[1].confidence, 75);
  assert.equal(rows[1].uncertain, true);
  assert.equal(rows[2].confidence, 75);
  assert.equal(rows[2].uncertain, true);
  assert.equal(rows[3].confidence, 75);
  assert.equal(rows[3].uncertain, true);
  assert.equal(rows[4].confidence, 50);
  assert.equal(rows[4].uncertain, true);
  assert.ok(rows[4].confidence < importRows.IMPORT_CONFIDENCE_UNCERTAIN_BELOW);
  assert.equal(importRows.rowConfidence("Shop", "INV-1", 100, "2026-12-05"), 100);
});

// --- 3e: distributor foreign key ------------------------------------------

test("3e: foreign keys are ON, shops.distributor_id references distributors, and a bad distributor fails", async () => {
  // Postgres has no PRAGMA: foreign keys are always enforced, and the
  // constraint is checked in information_schema instead.
  const fkList = (
    await db.getPool().query(
      `SELECT a.attname AS "from", t.relname AS "table", b.attname AS "to" FROM pg_constraint fk
       JOIN pg_class t ON t.oid=fk.confrelid
       JOIN pg_attribute a ON a.attrelid=fk.conrelid AND a.attnum=fk.conkey[1]
       JOIN pg_attribute b ON b.attrelid=fk.confrelid AND b.attnum=fk.confkey[1]
       WHERE fk.contype='f' AND fk.conrelid='shops'::regclass`
    )
  ).rows as unknown as {
    from: string;
    table: string;
    to: string;
  }[];
  const distFk = fkList.find((f) => f.from === "distributor_id");
  assert.ok(distFk, "shops must have a foreign key on distributor_id");
  assert.equal(distFk.table, "distributors");
  assert.equal(distFk.to, "id");
  // The demo distributors exist (getDb ensures them), so normal shop
  // creation works…
  const id = await db.createShop("Phase3 FK Shop", "01710000099", 50000);
  assert.ok(id);
  assert.deepEqual(
    (await db.listDistributors()).map((d) => d.id),
    [1, 2]
  );
  // …but a shop pointing at a distributor that does not exist fails.
  await assert.rejects(
    db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4)", ["Ghost Shop", "01710000098", 50000, 999]),
    /violates foreign key constraint/
  );
});

// --- 3f: CI workflow -------------------------------------------------------

test("3f: CI workflow exists, targets Node 22, and runs the four repo commands", () => {
  const yml = readFileSync(path.join(process.cwd(), ".github", "workflows", "ci.yml"), "utf8");
  for (const cmd of ["npm ci", "npm test", "npx tsc --noEmit", "npm run build"]) {
    assert.ok(yml.includes(cmd), `ci.yml must run ${cmd}`);
  }
  assert.ok(yml.includes('node-version: "22"'), "CI must use Node 22 (repo engines)");
  assert.ok(yml.includes("branches: [main]"), "CI must run on main");
  assert.ok(yml.includes("push:"), "CI must run on push");
  assert.ok(yml.includes("pull_request:"), "CI must run on pull_request");
});
