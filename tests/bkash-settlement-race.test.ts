// bKash settlement race + completed-but-failed recovery.
//
// Incident (2026-12-20, sandbox invoice DEMO-SANDBOX-20261220-0026):
// the callback executed, then queried IMMEDIATELY. bKash had not made
// the completed transaction visible to the status endpoint yet and
// answered 2033 "Transaction not found" (HTTP 200, coded body, no
// transactionStatus). DueMate read that as "no usable status", which
// the old rules called terminal, and marked the attempt failed —
// while at bKash the payment had in fact Completed. 'failed' had no
// way back (reconcile refused it, settlement refused it), so the
// money was stranded.
//
// What this file proves:
// - 2033 / missing-status answers retry with backoff inside the
//   callback, and a Completed that appears a moment later settles
//   in the SAME callback.
// - If bKash never gives a definitive answer, the attempt parks in
//   pending_verification (502 retryable) — never terminally failed —
//   and the owner re-check settles it once bKash answers Completed.
// - A completed-but-failed attempt recovers through the owner
//   re-check (POST /api/payments/bkash/reconcile reverify), even when
//   bKash refuses to execute it a second time; a genuinely failed
//   payment simply fails again; recovered money that no longer fits
//   the invoice lands as an unmatched reconciliation item, never
//   double-counted.
// - The bKash client surfaces a coded HTTP-200 error body as a
//   BkashApiError carrying the code, and classifyBkashQuery never
//   calls an unknown answer terminal.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("bkash_settlement_race", { disposable: true });

process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
// No real backoff waits in tests; the retry COUNT is what matters.
process.env.BKASH_QUERY_RETRY_DELAYS_MS = "0,0,0";
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const bkash = await import("../lib/bkash.ts");
const bkashVerify = await import("../lib/bkash-verify.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");
const bkashReconcileRoute = await import("../app/api/payments/bkash/reconcile/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  await teardownTestSchema(schema, db);
});

// --- fixtures ---------------------------------------------------------------

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = await db.createShop("Race Shop", "01710000099", 50000);
const invRace = await db.createInvoice(shop, "INV-RACE-2033", 100, "2026-12-20");
const invParked = await db.createInvoice(shop, "INV-RACE-PARK", 100, "2026-12-20");
const invMissing = await db.createInvoice(shop, "INV-RACE-MISS", 100, "2026-12-20");
const invRecover = await db.createInvoice(shop, "INV-RACE-RECOVER", 100, "2026-12-20");
const invReexec = await db.createInvoice(shop, "INV-RACE-REEXEC", 100, "2026-12-20");
const invGenuineFail = await db.createInvoice(shop, "INV-RACE-GFAIL", 100, "2026-12-20");
const invUnmatched = await db.createInvoice(shop, "INV-RACE-UNMATCHED", 100, "2026-12-20");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf({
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

// --- bKash fetch stub --------------------------------------------------------
// queryScript is consumed one entry per status query (the last entry
// repeats). Entries: "2033" (coded not-found body, HTTP 200 — the
// incident), "missing" (no transactionStatus at all), "initiated",
// "failed", or { completed: "TRX-…" }.
type QueryStep = "2033" | "missing" | "initiated" | "failed" | { completed: string };
let queryScript: QueryStep[] = [{ completed: "TRX-DEFAULT" }];
let executeMode: "completed" | "coded-error" = "completed";
let queryCalls = 0;
let executeCalls = 0;

function stubBkashFetch() {
  const prev = globalThis.fetch;
  queryCalls = 0;
  executeCalls = 0;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    const parsed = JSON.parse(body || "{}") as { paymentID?: string };
    const attempt = parsed.paymentID ? await db.getPaymentAttemptByBkashId(parsed.paymentID) : null;
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "stub-token", statusCode: "0000", statusMessage: "Successful" };
    } else if (u.includes("/checkout/execute")) {
      executeCalls++;
      json = executeMode === "coded-error"
        ? { statusCode: "2031", statusMessage: "Payment already executed" }
        : {
            paymentID: parsed.paymentID ?? "",
            transactionStatus: "Completed",
            amount: String(attempt?.amount ?? 0),
            trxID: "TRX-EXECUTE-ONLY",
            currency: "BDT",
            statusCode: "0000",
            statusMessage: "Successful",
          };
    } else if (u.includes("/payment/status")) {
      queryCalls++;
      const step = queryScript.length > 1 ? queryScript.shift()! : queryScript[0]!;
      if (step === "2033") {
        json = { statusCode: "2033", statusMessage: "Transaction not found" };
      } else if (step === "missing") {
        json = { paymentID: parsed.paymentID ?? "", statusCode: "0000", statusMessage: "Successful" };
      } else if (step === "initiated") {
        json = {
          paymentID: parsed.paymentID ?? "",
          transactionStatus: "Initiated",
          amount: String(attempt?.amount ?? 0),
          currency: "BDT",
          statusCode: "0000",
          statusMessage: "Successful",
        };
      } else if (step === "failed") {
        json = {
          paymentID: parsed.paymentID ?? "",
          transactionStatus: "Failed",
          amount: String(attempt?.amount ?? 0),
          currency: "BDT",
          statusCode: "0000",
          statusMessage: "Successful",
        };
      } else {
        json = {
          paymentID: parsed.paymentID ?? "",
          transactionStatus: "Completed",
          amount: String(attempt?.amount ?? 0),
          trxID: step.completed,
          currency: "BDT",
          statusCode: "0000",
          statusMessage: "Successful",
        };
      }
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prev;
  };
}

async function makeAttempt(invoiceId: number, amount: number, paymentID: string, status = "created") {
  const attempt = await db.createPaymentAttempt(invoiceId, amount);
  await db.updatePaymentAttempt(attempt.id, { bkash_payment_id: paymentID, status });
  return { attemptId: attempt.id, paymentID };
}

async function fireCallback(paymentID: string) {
  const res = await (bkashCallbackRoute.POST as (req: Request) => Promise<Response>)(
    new Request("http://localhost/api/payments/bkash/callback", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentID }),
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

async function reverify(cookie: string, attemptId: number) {
  const res = await (bkashReconcileRoute.POST as (req: Request) => Promise<Response>)(
    new Request("http://localhost/api/payments/bkash/reconcile", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ action: "reverify", attemptId }),
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

// --- the race ----------------------------------------------------------------

test("race: query answers 2033 twice, then Completed — the same callback settles", async () => {
  const restore = stubBkashFetch();
  try {
    executeMode = "completed";
    queryScript = ["2033", "2033", { completed: "TRX-RACE-1" }];
    const { attemptId, paymentID } = await makeAttempt(invRace, 100, "TR-RACE-1");
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, true, "the completed payment settles despite the 2033 race");
    assert.equal(body.settled, true);
    assert.equal(body.trxID, "TRX-RACE-1");
    assert.equal(executeCalls, 1, "execute ran once; only the query retries");
    assert.equal(queryCalls, 3, "the query was retried until bKash could see the transaction");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invRace), 100);
  } finally {
    restore();
  }
});

test("race: a missing transactionStatus is not terminal — retry, then Completed settles", async () => {
  const restore = stubBkashFetch();
  try {
    executeMode = "completed";
    queryScript = ["missing", "initiated", { completed: "TRX-RACE-MISS" }];
    const { attemptId, paymentID } = await makeAttempt(invMissing, 100, "TR-RACE-MISS");
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invMissing), 100);
  } finally {
    restore();
  }
});

test("race: 2033 forever parks pending_verification (never failed); owner re-check settles later", async () => {
  const restore = stubBkashFetch();
  try {
    executeMode = "completed";
    queryScript = ["2033"];
    const { attemptId, paymentID } = await makeAttempt(invParked, 100, "TR-RACE-PARK");
    const parked = await fireCallback(paymentID);
    assert.equal(parked.res.status, 502, "unknown answer is retryable, so bKash retries");
    assert.equal(parked.body.retryable, true);
    assert.match(String(parked.body.error), /2033/);
    assert.equal(queryCalls, 4, "one query plus three backoff retries");
    assert.equal(
      (await db.getPaymentAttempt(attemptId))?.status,
      "pending_verification",
      "an unknown answer must NEVER terminally fail the attempt"
    );
    assert.equal(await db.paidTotalForInvoice(invParked), 0);
    // bKash can see the transaction now: the owner re-check settles.
    queryScript = [{ completed: "TRX-RACE-PARK" }];
    const boss = await bossSession();
    const done = await reverify(boss, attemptId);
    assert.equal(done.res.status, 200);
    assert.equal(done.body.ok, true);
    assert.equal(done.body.settled, true);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invParked), 100);
  } finally {
    restore();
  }
});

// --- completed-but-failed recovery --------------------------------------------

test("recovery: a completed-but-failed attempt settles via owner re-check, exactly once", async () => {
  const restore = stubBkashFetch();
  try {
    executeMode = "completed";
    queryScript = [{ completed: "TRX-RECOVER-1" }];
    // The stranded state from the incident: bKash Completed, DueMate failed.
    const { attemptId, paymentID } = await makeAttempt(invRecover, 100, "TR-RECOVER-1", "failed");
    const boss = await bossSession();
    const done = await reverify(boss, attemptId);
    assert.equal(done.res.status, 200);
    assert.equal(done.body.ok, true, "failed is recoverable on a fresh Completed proof");
    assert.equal(done.body.settled, true);
    assert.equal(done.body.trxID, "TRX-RECOVER-1");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invRecover), 100);
    // Exactly once: a second re-check refuses (verified), and a
    // duplicate callback records nothing more.
    const again = await reverify(boss, attemptId);
    assert.equal(again.res.status, 409);
    const dup = await fireCallback(paymentID);
    assert.equal(dup.body.alreadyVerified, true);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invRecover).length, 1);
    assert.equal(await db.paidTotalForInvoice(invRecover), 100);
  } finally {
    restore();
  }
});

test("recovery: re-execute refused does not block the query proof", async () => {
  const restore = stubBkashFetch();
  try {
    // bKash refuses to execute an already-executed payment; the
    // status query still says Completed. The query decides.
    executeMode = "coded-error";
    queryScript = [{ completed: "TRX-REEXEC-1" }];
    const { attemptId } = await makeAttempt(invReexec, 100, "TR-REEXEC-1", "failed");
    const boss = await bossSession();
    const done = await reverify(boss, attemptId);
    assert.equal(done.res.status, 200);
    assert.equal(done.body.ok, true);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invReexec), 100);
  } finally {
    restore();
  }
});

test("recovery: a genuinely failed payment fails again and records nothing", async () => {
  const restore = stubBkashFetch();
  try {
    executeMode = "completed";
    queryScript = ["failed"];
    const { attemptId } = await makeAttempt(invGenuineFail, 100, "TR-GFAIL-1", "failed");
    const boss = await bossSession();
    const done = await reverify(boss, attemptId);
    assert.equal(done.res.status, 200);
    assert.equal(done.body.ok, false);
    assert.match(String(done.body.error), /Failed/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal(await db.paidTotalForInvoice(invGenuineFail), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invGenuineFail).length, 0);
  } finally {
    restore();
  }
});

test("recovery: recovered money that no longer fits lands unmatched, never double-counted", async () => {
  const restore = stubBkashFetch();
  try {
    // Another checkout already covered the invoice in full.
    const winner = await makeAttempt(invUnmatched, 100, "TR-UNMATCHED-WIN");
    const settled = await db.settleBkashPaymentAtomic(winner.attemptId, invUnmatched, 100, "TRX-UNMATCHED-WIN");
    assert.equal(settled.settled, true);
    // The stranded failed attempt also Completed at bKash.
    executeMode = "completed";
    queryScript = [{ completed: "TRX-UNMATCHED-LOSE" }];
    const { attemptId } = await makeAttempt(invUnmatched, 100, "TR-UNMATCHED-LOSE", "failed");
    const boss = await bossSession();
    const done = await reverify(boss, attemptId);
    assert.equal(done.res.status, 200);
    assert.equal(done.body.ok, false);
    assert.equal(done.body.unmatched, true, "verified money is recorded for reconciliation, not dropped");
    assert.equal(typeof done.body.reconciliationId, "number");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal(await db.paidTotalForInvoice(invUnmatched), 100, "the invoice is counted once, not twice");
    const recs = (await db.listOpenPaymentReconciliations()).filter((r) => r.invoice_id === invUnmatched);
    assert.equal(recs.length, 1);
    assert.equal(recs[0]!.trx_id, "TRX-UNMATCHED-LOSE");
  } finally {
    restore();
  }
});

// --- classification + client ---------------------------------------------------

test("classify: unknown answers retry, only definitive answers are terminal", () => {
  const attempt = { amount: 100, paymentID: "TR-X", operational: false };
  assert.equal(
    bkashVerify.classifyBkashQuery({ statusCode: "2033", statusMessage: "Transaction not found" }, attempt).kind,
    "retry",
    "2033 is not-known-yet, never terminal"
  );
  assert.equal(bkashVerify.classifyBkashQuery({ paymentID: "TR-X" }, attempt).kind, "retry");
  assert.equal(
    bkashVerify.classifyBkashQuery({ paymentID: "TR-X", transactionStatus: "Initiated" }, attempt).kind,
    "retry"
  );
  assert.equal(
    bkashVerify.classifyBkashQuery({ paymentID: "TR-X", transactionStatus: "SomethingNew" }, attempt).kind,
    "retry",
    "an unrecognised status is unknown, not a failure"
  );
  assert.equal(
    bkashVerify.classifyBkashQuery({ paymentID: "TR-X", transactionStatus: "Failed" }, attempt).kind,
    "terminal"
  );
  assert.equal(
    bkashVerify.classifyBkashQuery(
      { paymentID: "TR-X", transactionStatus: "Completed", amount: "100", trxID: "T1", currency: "BDT", statusCode: "0000" },
      attempt
    ).kind,
    "completed"
  );
  assert.equal(
    bkashVerify.classifyBkashQuery(
      { paymentID: "TR-X", transactionStatus: "Completed", amount: "90", trxID: "T1", currency: "BDT" },
      attempt
    ).kind,
    "terminal",
    "a Completed mismatch stays terminal"
  );
  assert.equal(
    bkashVerify.classifyBkashQuery(
      { paymentID: "TR-X", transactionStatus: "Completed", amount: "100", trxID: "T1" },
      attempt
    ).kind,
    "terminal",
    "a missing currency still settles nothing (P2 2f)"
  );
});

test("client: a coded HTTP-200 error body throws BkashApiError carrying the code", async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ statusCode: "2033", statusMessage: "Transaction not found" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
  try {
    await assert.rejects(bkash.queryPayment("token", "TR-X"), (e: unknown) => {
      assert.ok(e instanceof bkash.BkashApiError);
      assert.equal((e as InstanceType<typeof bkash.BkashApiError>).code, "2033");
      assert.match((e as Error).message, /Transaction not found/);
      return true;
    });
  } finally {
    globalThis.fetch = prev;
  }
});
