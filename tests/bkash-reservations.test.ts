// bKash reservations + retryable verification + reconciliation
// (v0.11.2, review P1 1a/1b + P2 2f). Same tmpdir-DB + handler-direct
// pattern as tests/phase1.test.ts: handlers called directly with
// Request objects, fetch stubbed, no network, no server.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("bkash_reservations", {disposable:true});

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.MEDIA_STREAM_URL;
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const retailerBkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");
const bkashReconcileRoute = await import("../app/api/payments/bkash/reconcile/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
void bossId;

const shopBk = await db.createShop("BkashRes Shop", "01710000077", 50000);
const invRace = await db.createInvoice(shopBk, "INV-BR-RACE", 20000, "2026-12-20");
const invExpiry = await db.createInvoice(shopBk, "INV-BR-EXP", 20000, "2026-12-20");
const invTransient = await db.createInvoice(shopBk, "INV-BR-TR", 20000, "2026-12-20");
const invPending = await db.createInvoice(shopBk, "INV-BR-PEND", 20000, "2026-12-20");
const invTerminal = await db.createInvoice(shopBk, "INV-BR-TERM", 20000, "2026-12-20");
const invReverify = await db.createInvoice(shopBk, "INV-BR-REVER", 20000, "2026-12-20");
const invCurrency = await db.createInvoice(shopBk, "INV-BR-CUR", 20000, "2026-12-20");
const invUnmatched = await db.createInvoice(shopBk, "INV-BR-UNM", 30000, "2026-12-20");
const invNote = await db.createInvoice(shopBk, "INV-BR-NOTE", 10000, "2026-12-20");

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

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}
/** A retailer session cookie for a shop, via the real link flow
 *  (v0.11.7: bKash checkouts start from the retailer session, not a
 *  staff session). */
async function retailerCookieForShop(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId);
  const sessionToken = await retailerLinks.createRetailerSessionToken(shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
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

// --- bKash fetch stub -----------------------------------------------------
// Controllable per test via `mode`: throwOn simulates a transient
// network/5xx failure at one step; query drives the /payment/status
// answer — status/amount/currency/trxID, where amount "attempt" means
// "the attempt's own amount", currency null means the field is OMITTED
// from the response entirely, and status undefined omits
// transactionStatus. Execute always looks perfect, so only the query
// can settle anything.
type StubMode = {
  throwOn?: "grant" | "create" | "execute" | "query";
  query?: { status?: string; amount?: string; currency?: string | null; trxID?: string };
};
let mode: StubMode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
let createCount = 0;
async function stubBkashFetch() {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    const parsed = JSON.parse(body || "{}") as { paymentID?: string; amount?: string };
    const attempt = parsed.paymentID ? await db.getPaymentAttemptByBkashId(parsed.paymentID) : null;
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      if (mode.throwOn === "grant") throw new Error("Could not reach bKash — check the network and try again.");
      json = { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 };
    } else if (u.includes("/checkout/create")) {
      if (mode.throwOn === "create") throw new Error("Could not reach bKash — check the network and try again.");
      createCount++;
      json = {
        paymentID: `TR-BR-${String(createCount).padStart(3, "0")}`,
        bkashURL: "https://sandbox.bka.sh/checkout/x",
        statusCode: "0000",
        statusMessage: "Successful",
      };
    } else if (u.includes("/checkout/execute")) {
      if (mode.throwOn === "execute") throw new Error("Could not reach bKash — check the network and try again.");
      json = {
        paymentID: parsed.paymentID ?? "",
        transactionStatus: "Completed",
        amount: String(attempt?.amount ?? 0),
        trxID: "TRX-EXECUTE-ONLY",
        currency: "BDT",
      };
    } else if (u.includes("/payment/status")) {
      if (mode.throwOn === "query") throw new Error("Could not reach bKash — check the network and try again.");
      const q = mode.query ?? { status: "Completed", amount: "attempt", currency: "BDT" };
      const amount = q.amount === "attempt" ? String(attempt?.amount ?? 0) : q.amount;
      json = { paymentID: parsed.paymentID ?? "" };
      if (q.status !== undefined) json.transactionStatus = q.status;
      if (amount !== undefined) json.amount = amount;
      json.trxID = q.trxID ?? `TRX-${parsed.paymentID}`;
      if (q.currency !== null) json.currency = q.currency ?? "BDT";
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

async function createBkashAttempt(invoiceId: number, amount: number) {
  // v0.11.7: the checkout starts from the owning shop's retailer
  // session, not a staff session.
  const created = await postJson(
    retailerBkashCreateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/payments/bkash/create",
    await retailerCookieForShop(shopBk),
    { invoiceId, amount }
  );
  return created;
}

async function fireCallback(paymentID: string) {
  return postJson(
    bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/callback",
    null,
    { paymentID }
  );
}

async function reconcile(cookie: string | null, body: Record<string, unknown>) {
  return postJson(
    bkashReconcileRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/reconcile",
    cookie,
    body
  );
}

// --- 1a: reservations ------------------------------------------------------

test("1a two concurrent checkouts exceeding the balance: exactly one is created, the other is refused with the available balance", async () => {
  const boss = await bossSession();
  mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
  const restore = await stubBkashFetch();
  try {
    // 15000 + 10000 = 25000 against a 20000 invoice. Both pass the
    // read-only check; the atomic reserve lets exactly one through.
    const [first, second] = await Promise.all([
      createBkashAttempt(invRace, 15000),
      createBkashAttempt(invRace, 10000),
    ]);
    const statuses = [first.res.status, second.res.status].sort();
    // Refusal is 409 already-open when the loser reads after the
    // winner reserved, 400 exceeds-balance when both passed the
    // read check and the atomic reserve decides (v0.25.2).
    assert.equal(statuses[0], 200, "one create succeeds");
    assert.ok(statuses[1] === 400 || statuses[1] === 409, "the other is refused");
    const refused = first.res.status === 200 ? second : first;
    const winner = first.res.status === 200 ? first : second;
    assert.match(
      String(refused.body.error),
      /exceeds the invoice balance of ৳(5,000|10,000)|already open/,
      "the refusal names the available balance or the open checkout"
    );
    const winnerAmount = (winner.body.attemptId as number) !== undefined
      ? (await db.getPaymentAttempt(winner.body.attemptId as number))?.amount
      : 0;
    assert.equal(
      await db.reservedTotalForInvoice(invRace),
      winnerAmount,
      "only the winner's amount is reserved"
    );
    assert.equal(await db.paidTotalForInvoice(invRace), 0, "no money moved yet");
  } finally {
    restore();
  }
});

test("1a an expired reservation frees the balance", async () => {
  const boss = await bossSession();
  mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
  const restore = await stubBkashFetch();
  try {
    const created = await createBkashAttempt(invExpiry, 15000);
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    assert.equal(await db.reservedTotalForInvoice(invExpiry), 15000, "15000 reserved while the checkout is open");
    // Age the reservation past its 30 minutes: the time comparison
    // alone must free the balance — no cleanup job runs here.
    await db.getPool().query("UPDATE payment_attempts SET reserved_until = now() - interval '1 hour' WHERE id = $1", [attemptId]);
    assert.equal(await db.reservedTotalForInvoice(invExpiry), 0, "expired reservation no longer counts");
    const second = await createBkashAttempt(invExpiry, 10000);
    assert.equal(second.res.status, 200, "10000 fits once the expired reservation is ignored");
    assert.equal(await db.reservedTotalForInvoice(invExpiry), 10000, "only the live reservation counts");
  } finally {
    restore();
  }
});

// --- 1b: retryable verification ---------------------------------------------

test("1b transient bKash exception: callback is 502 + retryable, a retry settles", async () => {
  const boss = await bossSession();
  mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
  const restore = await stubBkashFetch();
  try {
    const created = await createBkashAttempt(invTransient, 12000);
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    assert.ok(paymentID);
    // bKash unreachable at execute: NOT a failure — retryable + 502.
    mode = { throwOn: "execute", query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const failed = await fireCallback(paymentID);
    assert.equal(failed.res.status, 502, "transient failure answers 502 so bKash retries");
    assert.equal(failed.body.ok, false);
    assert.equal(failed.body.retryable, true);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "pending_verification");
    assert.equal(await db.paidTotalForInvoice(invTransient), 0, "nothing settled on a transient failure");
    // bKash back: the same callback now settles.
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const retried = await fireCallback(paymentID);
    assert.equal(retried.res.status, 200);
    assert.equal(retried.body.ok, true);
    assert.equal(retried.body.settled, false, "12000 of 20000 is a partial success");
    assert.equal(retried.body.remaining, 8000);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invTransient), 12000);
  } finally {
    restore();
  }
});

test("1b pending query: Initiated is retryable + 502, a later Completed settles", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const created = await createBkashAttempt(invPending, 8000);
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    mode = { query: { status: "Initiated", amount: "attempt", currency: "BDT" } };
    const pending = await fireCallback(paymentID);
    assert.equal(pending.res.status, 502, "a still-pending transaction answers 502 so bKash retries");
    assert.equal(pending.body.retryable, true);
    assert.match(String(pending.body.error), /Initiated/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "pending_verification");
    assert.equal(await db.paidTotalForInvoice(invPending), 0);
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const done = await fireCallback(paymentID);
    assert.equal(done.res.status, 200);
    assert.equal(done.body.ok, true);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invPending), 8000);
  } finally {
    restore();
  }
});

test("1b terminal failure: query Failed is failed + 200, never retryable", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const created = await createBkashAttempt(invTerminal, 8000);
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    mode = { query: { status: "Failed", amount: "attempt", currency: "BDT" } };
    const failed = await fireCallback(paymentID);
    assert.equal(failed.res.status, 200, "a terminal outcome returns 200 — bKash must not retry it");
    assert.equal(failed.body.ok, false);
    assert.equal(failed.body.retryable, undefined);
    assert.match(String(failed.body.error), /Failed/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(await db.paidTotalForInvoice(invTerminal), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invTerminal).length, 0);
  } finally {
    restore();
  }
});

test("1b admin reconcile re-verifies a retryable attempt; guards hold (v0.11.7: reconcile is admin-only)", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const created = await createBkashAttempt(invReverify, 8000);
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    // Park it retryable with a transient query failure.
    mode = { throwOn: "query", query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const parked = await fireCallback(paymentID);
    assert.equal(parked.res.status, 502);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "pending_verification");
    // Anonymous staff call: 401.
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const anon = await reconcile(null, { action: "reverify", attemptId });
    assert.equal(anon.res.status, 401);
    // Admin re-verify: the same verification the callback would run.
    const reverified = await reconcile(boss, { action: "reverify", attemptId });
    assert.equal(reverified.res.status, 200);
    assert.equal(reverified.body.ok, true);
    assert.equal(reverified.body.settled, false, "8000 of 20000 is a partial success");
    assert.equal(reverified.body.remaining, 12000);
    assert.equal(reverified.body.invoiceStatus, "OPEN");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invReverify), 8000);
  } finally {
    restore();
  }
});

// --- 2f: currency strictness ------------------------------------------------

test("2f callback with a missing currency settles nothing", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    const created = await createBkashAttempt(invCurrency, 20000);
    assert.equal(created.res.status, 200);
    const attemptId = created.body.attemptId as number;
    const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
    // The query answers Completed for the exact amount — but sends NO
    // currency field at all. There is no silent default to BDT.
    mode = { query: { status: "Completed", amount: "attempt", currency: null } };
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false, "a query without a currency must not settle");
    assert.match(String(body.error), /currency/i);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal((await db.listInvoices()).find((i) => i.id === invCurrency)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invCurrency), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invCurrency).length, 0);
  } finally {
    restore();
  }
});

// --- 1a: unmatched money + reconciliation ------------------------------------

test("1a verified money above the remaining balance is recorded unmatched with an OPEN reconciliation; apply works when room opens", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    // Two checkouts race past the route guard (built directly, as a
    // race would): A for 20000 settles, B for 15000 is verified after
    // only 10000 remains.
    const attemptA = await db.createPaymentAttempt(invUnmatched, 20000);
    await db.updatePaymentAttempt(attemptA.id, { bkash_payment_id: "TR-BR-A", status: "created" });
    const attemptB = await db.createPaymentAttempt(invUnmatched, 15000);
    await db.updatePaymentAttempt(attemptB.id, { bkash_payment_id: "TR-BR-B", status: "created" });
    const cbA = await fireCallback("TR-BR-A");
    assert.equal(cbA.res.status, 200);
    assert.equal(cbA.body.ok, true);
    assert.equal(cbA.body.remaining, 10000);
    const cbB = await fireCallback("TR-BR-B");
    assert.equal(cbB.res.status, 200);
    assert.equal(cbB.body.ok, false, "the money could not be applied — but it must not vanish");
    assert.match(String(cbB.body.error), /balance/);
    assert.equal(cbB.body.unmatched, true);
    assert.equal(typeof cbB.body.reconciliationId, "number");
    assert.equal((await db.getPaymentAttempt(attemptB.id))?.status, "verified", "bKash confirmed the money");
    assert.equal(await db.paidTotalForInvoice(invUnmatched), 20000, "the unmatched payment never counts toward the balance");
    const unmatched = (await db.listPayments()).find((p) => p.invoice_id === invUnmatched && p.matched === 0);
    assert.ok(unmatched, "unmatched payment row recorded");
    assert.equal(unmatched.amount, 15000);
    assert.equal(unmatched.attempt_id, attemptB.id);
    const recs = (await db.listOpenPaymentReconciliations()).filter((r) => r.invoice_id === invUnmatched);
    assert.equal(recs.length, 1, "one OPEN reconciliation item");
    assert.equal(recs[0].amount, 15000);
    assert.equal(recs[0].trx_id, `TRX-${(await db.getPaymentAttempt(recs[0].attempt_id))?.bkash_payment_id}`);
    const recId = recs[0].id;
    // No room yet (10000 left, 15000 owed): apply refuses, item stays OPEN.
    const noRoom = await reconcile(boss, { action: "resolve", reconciliationId: recId, resolution: "apply" });
    assert.equal(noRoom.res.status, 409);
    assert.match(String(noRoom.body.error), /no room|balance/);
    assert.equal((await db.getPaymentReconciliation(recId))?.status, "OPEN");
    // Room opens: the invoice is corrected upward (no invoice-edit
    // route exists yet, so the correction is written directly — the
    // point is the apply path re-checks room, it does not trust an
    // earlier read).
    await db.getPool().query("UPDATE invoices SET amount = 40000 WHERE id = $1", [invUnmatched]);
    const applied = await reconcile(boss, { action: "resolve", reconciliationId: recId, resolution: "apply" });
    assert.equal(applied.res.status, 200);
    assert.equal(applied.body.ok, true);
    assert.equal(applied.body.applied, true);
    assert.equal(applied.body.settled, false, "20000 + 15000 of 40000 leaves the invoice OPEN");
    assert.equal(applied.body.remaining, 5000);
    assert.equal(await db.paidTotalForInvoice(invUnmatched), 35000);
    assert.equal((await db.listPayments()).find((p) => p.id === unmatched.id)?.matched, 1);
    const closed = await db.getPaymentReconciliation(recId);
    assert.equal(closed?.status, "RESOLVED");
    assert.match(closed?.resolution_note ?? "", /INV-BR-UNM/);
    // A resolved item cannot be resolved again.
    const again = await reconcile(boss, { action: "resolve", reconciliationId: recId, resolution: "note", note: "x" });
    assert.equal(again.res.status, 409);
  } finally {
    restore();
  }
});

test("1a resolve-with-note needs a note, closes the item, and changes no payment", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    // Invoice 10000, verified bKash payment of 15000: unmatched.
    const attempt = await db.createPaymentAttempt(invNote, 15000);
    await db.updatePaymentAttempt(attempt.id, { bkash_payment_id: "TR-BR-NOTE", status: "created" });
    const cb = await fireCallback("TR-BR-NOTE");
    assert.equal(cb.body.unmatched, true);
    const recId = cb.body.reconciliationId as number;
    assert.equal(await db.paidTotalForInvoice(invNote), 0);
    // No note: 400. The item stays OPEN.
    const noNote = await reconcile(boss, { action: "resolve", reconciliationId: recId, resolution: "note", note: "  " });
    assert.equal(noNote.res.status, 400);
    assert.match(String(noNote.body.error), /note is required/);
    assert.equal((await db.getPaymentReconciliation(recId))?.status, "OPEN");
    // With a note: resolved, payment untouched (still unmatched).
    const noted = await reconcile(boss, {
      action: "resolve",
      reconciliationId: recId,
      resolution: "note",
      note: "refunded to the retailer offline on 2026-11-30",
    });
    assert.equal(noted.res.status, 200);
    assert.equal(noted.body.ok, true);
    assert.equal(noted.body.resolved, true);
    const closed = await db.getPaymentReconciliation(recId);
    assert.equal(closed?.status, "RESOLVED");
    assert.equal(closed?.resolution_note, "refunded to the retailer offline on 2026-11-30");
    assert.ok(closed?.resolved_at);
    assert.equal(await db.paidTotalForInvoice(invNote), 0, "resolve-with-note moves no money");
    assert.equal(
      (await db.listPayments()).find((p) => p.invoice_id === invNote)?.matched,
      0,
      "the payment stays unmatched"
    );
    // Unknown action / unknown ids are clean errors, not crashes.
    const badAction = await reconcile(boss, { action: "explode" });
    assert.equal(badAction.res.status, 400);
    const missing = await reconcile(boss, { action: "resolve", reconciliationId: 999999, resolution: "note", note: "x" });
    assert.equal(missing.res.status, 404);
    const missingAttempt = await reconcile(boss, { action: "reverify", attemptId: 999999 });
    assert.equal(missingAttempt.res.status, 404);
  } finally {
    restore();
  }
});

test("1b reconcile reverify refuses a verified attempt with 409", async () => {
  const boss = await bossSession();
  const restore = await stubBkashFetch();
  try {
    mode = { query: { status: "Completed", amount: "attempt", currency: "BDT" } };
    // invTransient already holds a verified 12000 payment from the
    // transient test; verify reverify on a verified attempt is 409.
    const verified = (await db.listPayments()).find((p) => p.invoice_id === invTransient && p.matched === 1);
    assert.ok(verified?.attempt_id, "fixture: a verified attempt exists");
    const res = await reconcile(boss, { action: "reverify", attemptId: verified.attempt_id });
    assert.equal(res.res.status, 409);
    assert.match(String(res.body.error), /verified/);
  } finally {
    restore();
  }
});
