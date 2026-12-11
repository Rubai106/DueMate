// Offline cash with no invoice to attach it to (v0.11.13, Rubai's
// call): someone hands over cash offline, staff record the amount
// and the shop, and it counts only after the owner confirms it —
// same rule as the invoice Cash block. Same tmpdir-DB +
// handler-direct pattern as tests/real-workflow.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("offline_cash");


const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const offlineRoute = await import("../app/api/payments/cash/unreferenced/route.ts");
const cashConfirmRoute = await import("../app/api/payments/cash/confirm/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffId = await db.createUser("staff1", auth.hashPassword("staffpass1"), "staff");
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());
void bossId;
void staffId;

const shopA = await db.createShop("Offline Shop A", "01710000091", 50000);
const shopB = await db.createShop("Offline Shop B", "01710000092", 50000);
const invA = await db.createInvoice(shopA, "INV-OFF-A", 20000, "2026-12-20");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

function reqWithCookie(url: string, cookie: string | null, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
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

async function postJson(
  handler: (req: Request, ...args: never[]) => Promise<Response>,
  url: string,
  cookie: string | null,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await handler(
    reqWithCookie(url, cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

// Collected total, same definition as the Overview dashboard:
// matched payments only, whatever they attach to.
async function collectedTotal(): Promise<number> {
  return (await db.listPayments())
    .filter((p) => p.matched === 1)
    .reduce((s, p) => s + p.amount, 0);
}

test("offline cash: staff record is pending — unmatched, no invoice, not counted yet", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const before = await collectedTotal();
  const { res, body } = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 5000, idempotencyKey: "key-off-1" }
  );
  assert.equal(res.status, 200);
  assert.equal(body.outcome, "pending");
  assert.equal(typeof body.paymentId, "number");
  assert.equal(body.shopName, "Offline Shop A");
  assert.match(String(body.message), /waiting for the owner to confirm/);
  // The stored row carries the shop and no invoice, still unmatched.
  const row = (await db.listPayments()).find((p) => p.id === (body.paymentId as number));
  assert.ok(row);
  assert.equal(row.invoice_id, null);
  assert.equal(row.shop_id, shopA);
  assert.equal(row.source, "CASH");
  assert.equal(row.matched, 0);
  assert.match(row.reference, /unreferenced/);
  // It counts for nothing until the owner confirms it.
  assert.equal(await collectedTotal(), before);
  assert.equal(await db.paidTotalForInvoice(invA), 0);
  // It shows in the waiting list as unreferenced cash for its shop.
  const pending = (await db.listPendingCashPayments()).find((p) => p.id === (body.paymentId as number));
  assert.ok(pending);
  assert.equal(pending.invoiceId, null);
  assert.equal(pending.invoiceNumber, null);
  assert.equal(pending.shopName, "Offline Shop A");
  assert.equal(pending.recordedBy, "staff1");
  assert.equal(pending.amount, 5000);
});

test("offline cash: owner confirm counts it in the totals, invoice untouched", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const boss = await loginAs("boss", "bosspass1");
  const { body } = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopB, amount: 7000, idempotencyKey: "key-off-2" }
  );
  const paymentId = body.paymentId as number;
  const before = await collectedTotal();
  const confirmed = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.outcome, "confirmed");
  assert.match(String(confirmed.body.message), /unreferenced cash/);
  // Now it counts — and no invoice was touched by it.
  assert.equal(await collectedTotal(), before + 7000);
  assert.equal(await db.paidTotalForInvoice(invA), 0);
  const row = (await db.listPayments()).find((p) => p.id === paymentId);
  assert.ok(row && row.matched === 1);
  // It leaves the waiting list once confirmed.
  assert.equal((await db.listPendingCashPayments()).some((p) => p.id === paymentId), false);
  // A second confirm is a 409, not a double count.
  const again = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId }
  );
  assert.equal(again.res.status, 409);
  assert.equal(await collectedTotal(), before + 7000);
});

test("offline cash: staff confirm is 403, anon record is 401, bad shop/amount rejected", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const boss = await loginAs("boss", "bosspass1");
  const { body } = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 3000, idempotencyKey: "key-off-3" }
  );
  const paymentId = body.paymentId as number;
  // Staff record cash; only the owner confirms it — same as the
  // invoice Cash block.
  const staffConfirm = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    staff,
    { paymentId }
  );
  assert.equal(staffConfirm.res.status, 403);
  const anon = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    null,
    { shopId: shopA, amount: 3000, idempotencyKey: "key-off-3-anon" }
  );
  assert.equal(anon.res.status, 401);
  const badShop = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: 99999, amount: 3000, idempotencyKey: "key-off-3-badshop" }
  );
  assert.equal(badShop.res.status, 404);
  const badAmount = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 0, idempotencyKey: "key-off-3-badamount" }
  );
  assert.equal(badAmount.res.status, 400);
  // Owner can still confirm it after the failed attempts.
  const ok = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId }
  );
  assert.equal(ok.res.status, 200);
});

test("offline cash: idempotency — same key returns the original, reused key is a 409", async () => {
  const staff = await loginAs("staff1", "staffpass1");
  const first = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 2000, idempotencyKey: "key-off-4" }
  );
  assert.equal(first.res.status, 200);
  const retry = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopA, amount: 2000, idempotencyKey: "key-off-4" }
  );
  assert.equal(retry.res.status, 200);
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.paymentId, first.body.paymentId);
  const stored = (await db.listPayments()).find(p => p.id === first.body.paymentId);
  assert.ok(stored?.idempotency_key);
  assert.equal(
    (await db.listPayments()).filter(p => p.idempotency_key === stored.idempotency_key).length,
    1,
    "a retried submission records once"
  );
  // Same key, different shop or amount: conflict, never a silent match.
  const clash = await postJson(
    offlineRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/unreferenced",
    staff,
    { shopId: shopB, amount: 2000, idempotencyKey: "key-off-4" }
  );
  assert.equal(clash.res.status, 409);
});

test("offline cash: UI pins — entry block, shop dropdown, no unknown heading; page wires shops", () => {
  const src = readFileSync(path.join(process.cwd(), "app", "SettlementBlocks.tsx"), "utf8");
  assert.doesNotMatch(src, /Unknown payment/, "no unknown-payment heading left");
  assert.match(src, /Cash received offline/, "offline-cash entry takes that spot");
  assert.match(src, /Shop — cash received offline/, "the entry asks for the shop");
  assert.match(src, /\/api\/payments\/cash\/unreferenced/, "the entry posts to its own route");
  assert.match(src, /Unreferenced cash/, "waiting unreferenced cash is labelled so");
  assert.doesNotMatch(src, /Stripe payment — simulated/, "Stripe block stays gone");
  const page = readFileSync(path.join(process.cwd(), "app", "dashboard", "settlement", "page.tsx"), "utf8");
  assert.match(page, /shops=\{shops\.map/, "the settlement page passes shops to the blocks");
  assert.match(page, /Unreferenced cash/, "latest matched handles a payment with no invoice");
});
