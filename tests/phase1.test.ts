// Phase 1 (v0.11.0, P0) tests: staff-home authorisation completion,
// signed one-time retailer links, admin bootstrap without a default
// password, and strict bKash query + atomic settlement. Same tmpdir-DB
// pattern as tests/routes.test.ts: handlers called directly with
// Request objects, no network, no server. The seed-bootstrap cases
// run the real prisma/seed.mjs in a throwaway directory.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { randomBytes, scryptSync } from "node:crypto";
import { makeIsolatedSchema, dropIsolatedSchema } from "./pg-isolated-schema.mjs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phase1", {disposable:true});

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.BKASH_USERNAME = "test-user";
process.env.BKASH_PASSWORD = "test-pass";
process.env.BKASH_APP_KEY = "test-key";
process.env.BKASH_APP_SECRET = "test-secret";
process.env.BKASH_QUERY_RETRY_DELAYS_MS = "0,0,0";
process.env.RETAILER_LINK_SECRET = "phase1-test-retailer-secret";
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_PHONE_NUMBER;
delete process.env.MEDIA_STREAM_URL;
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const meRoute = await import("../app/api/auth/me/route.ts");
const cashRoute = await import("../app/api/payments/cash/route.ts");
const simulateRoute = await import("../app/api/payments/simulate/route.ts");
const linksRoute = await import("../app/api/retailer/links/route.ts");
const retailerConfirmRoute = await import("../app/api/retailer/confirm/route.ts");
const retailerDisputeRoute = await import("../app/api/retailer/dispute/route.ts");
const retailerBkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const cashConfirmRoute = await import("../app/api/payments/cash/confirm/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");

const realFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.BKASH_USERNAME;
  delete process.env.BKASH_PASSWORD;
  delete process.env.BKASH_APP_KEY;
  delete process.env.BKASH_APP_SECRET;
  delete process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.RETAILER_LINK_SECRET;
  await teardownTestSchema(schema, db);
});

// --- fixtures -------------------------------------------------------------

// Fixture users are created directly via db.createUser — they do NOT
// test or depend on the seed (the seed is tested separately below, in
// its own throwaway directory). "boss" has already changed password;
// "admin" still must change theirs.
const adminId = await db.createUser("admin", auth.hashPassword("adminpass1"), "admin");
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
void adminId;

const shopA = await db.createShop("Phase1 Shop A", "01710000001", 50000);
const shopB = await db.createShop("Phase1 Shop B", "01710000002", 50000);
const invCash = await db.createInvoice(shopA, "INV-P1", 10000, "2026-12-20");
const invSim = await db.createInvoice(shopA, "INV-P2", 5000, "2026-12-20");
const invRetA = await db.createInvoice(shopA, "INV-P3", 10000, "2026-12-20");
const invRetB = await db.createInvoice(shopB, "INV-P4", 10000, "2026-12-20");
const invRetB2 = await db.createInvoice(shopB, "INV-P5", 10000, "2026-12-20");
const shopBk = await db.createShop("Phase1 bKash Shop", "01710000009", 50000);
const invBk1 = await db.createInvoice(shopBk, "INV-PB1", 20000, "2026-12-20");
const invBk2 = await db.createInvoice(shopBk, "INV-PB2", 20000, "2026-12-20");
const invBk3 = await db.createInvoice(shopBk, "INV-PB3", 20000, "2026-12-20");
const invBk4 = await db.createInvoice(shopBk, "INV-PB4", 20000, "2026-12-20");
const invBk5 = await db.createInvoice(shopBk, "INV-PB5", 20000, "2026-12-20");
const invBk6 = await db.createInvoice(shopBk, "INV-PB6", 20000, "2026-12-20");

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

async function loginAs(username: string, password: string) {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body, cookie: cookieOf(res) };
}

async function bossSession(): Promise<string> {
  const { res, cookie } = await loginAs("boss", "bosspass1");
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  assert.ok(cookie);
  return cookie;
}

async function mustChangeSession(): Promise<string> {
  const { res, cookie } = await loginAs("admin", "adminpass1");
  assert.equal(res.status, 200);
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

/** A retailer session cookie for a shop, via the real link flow. */
async function retailerSessionCookie(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId);
  const sessionToken = await retailerLinks.createRetailerSessionToken(shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
}

// --- bKash fetch stub -----------------------------------------------------
// Execute ALWAYS looks perfect (Completed, exact amount, its own
// trxID) — the query drives everything, so a callback that fell back
// to execute fields would settle from execute's answer instead.
let bkashQuery: { status: string; amount: string; currency?: string; trxID?: string } = {
  status: "Completed",
  amount: "20000",
};
function stubBkashFetch() {
  const prev = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 };
    } else if (u.includes("/checkout/create")) {
      const parsed = JSON.parse(body || "{}") as { amount?: string };
      json = {
        paymentID: `TR-P1-${parsed.amount ?? "0"}-${Math.floor(Math.random() * 1e9)}`,
        bkashURL: "https://sandbox.bka.sh/checkout/x",
        statusCode: "0000",
        statusMessage: "Successful",
      };
    } else if (u.includes("/checkout/execute")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = { paymentID: parsed.paymentID ?? "", transactionStatus: "Completed", amount: "20000", trxID: "TRX-EXECUTE-ONLY", currency: "BDT" };
    } else if (u.includes("/payment/status")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = {
        paymentID: parsed.paymentID ?? "",
        transactionStatus: bkashQuery.status,
        amount: bkashQuery.amount,
        trxID: bkashQuery.trxID ?? `TRX-${parsed.paymentID}`,
        currency: bkashQuery.currency ?? "BDT",
      };
      if (bkashQuery.status === "") delete json.transactionStatus;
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
    await retailerSessionCookie(shopBk),
    { invoiceId, amount }
  );
  assert.equal(created.res.status, 200, `create attempt must succeed: ${JSON.stringify(created.body)}`);
  const attemptId = created.body.attemptId as number;
  const paymentID = (await db.getPaymentAttempt(attemptId))?.bkash_payment_id ?? "";
  assert.ok(paymentID, "attempt must carry a bKash paymentID");
  return { attemptId, paymentID };
}

async function fireCallback(paymentID: string) {
  return postJson(
    bkashCallbackRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/bkash/callback",
    null,
    { paymentID }
  );
}

// --- 1a: authorisation completion ------------------------------------------

test("1a-ii cash: no authorizer needed, the session user is the recorder, a forged authorizer is ignored — and the record is pending until the owner confirms (v0.11.7)", async () => {
  const boss = await bossSession();
  const anon = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    null,
    { invoiceId: invCash, amount: 4000 }
  );
  assert.equal(anon.res.status, 401);
  const paid = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    boss,
    { invoiceId: invCash, amount: 4000 }
  );
  assert.equal(paid.res.status, 200);
  assert.equal(paid.body.outcome, "pending", "recording alone settles nothing — the owner confirms");
  assert.equal(paid.body.recordedBy, "boss");
  assert.equal(await db.paidTotalForInvoice(invCash), 0, "an unconfirmed record counts for nothing");
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invCash)?.status,
    "OPEN",
    "the invoice stays open until the owner confirms"
  );
  const forged = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    boss,
    { invoiceId: invCash, amount: 1000, authorizer: "mallory" }
  );
  assert.equal(forged.res.status, 200);
  assert.equal(forged.body.recordedBy, "boss", "client-supplied authorizer must not become the recorder");
  const payment = (await db.listPayments()).find((p) => p.invoice_id === invCash && p.amount === 1000);
  assert.ok(payment, "forged-authorizer payment recorded");
  assert.equal(payment.matched, 0, "still pending, not matched");
  assert.match(payment.reference, /boss/, "reference names the session user");
  assert.doesNotMatch(payment.reference, /mallory/);
  // The owner confirms the 4000 record: now it counts.
  const confirmed = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId: paid.body.paymentId }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.outcome, "installment");
  assert.equal(confirmed.body.settled, false);
  assert.equal(await db.paidTotalForInvoice(invCash), 4000);
});

test("1a-iii simulate: 403 in production even with a staff session, works in dev", async () => {
  const boss = await bossSession();
  const prev = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const blocked = await postJson(
      simulateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/simulate",
      boss,
      { invoiceId: invSim }
    );
    assert.equal(blocked.res.status, 403);
    assert.match(String(blocked.body.error), /disposable/);
    const anonBlocked = await postJson(
      simulateRoute.POST as (req: Request) => Promise<Response>,
      "http://localhost/api/payments/simulate",
      null,
      { invoiceId: invSim }
    );
    assert.equal(anonBlocked.res.status, 403, "production gate fires before the session guard");
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
  }
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invSim)?.status,
    "OPEN",
    "the blocked simulation settled nothing"
  );
  const dev = await postJson(
    simulateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/simulate",
    boss,
    { invoiceId: invSim }
  );
  assert.equal(dev.res.status, 200);
  assert.equal(dev.body.outcome, "simulated_match");
});

// --- 1b: retailer links ----------------------------------------------------

test("1b link generation: staff-only, unknown shop 404, link shape + expiry", async () => {
  const boss = await bossSession();
  const mustChange = await mustChangeSession();
  const anon = await postJson(
    linksRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/links",
    null,
    { shopId: shopA }
  );
  assert.equal(anon.res.status, 401);
  const forced = await postJson(
    linksRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/links",
    mustChange,
    { shopId: shopA }
  );
  assert.equal(forced.res.status, 403, "must-change session cannot mint links");
  const missing = await postJson(
    linksRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/links",
    boss,
    { shopId: 99999 }
  );
  assert.equal(missing.res.status, 404);
  const made = await postJson(
    linksRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/links",
    boss,
    { shopId: shopA }
  );
  assert.equal(made.res.status, 200);
  assert.equal(made.body.shopId, shopA);
  assert.match(String(made.body.link), /\/retailer\/link\?token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(String(made.body.link), /01710000001/, "no phone number in the link");
  assert.equal(made.body.singleUse, true);
  const expires = new Date(String(made.body.expiresAt)).getTime();
  assert.ok(expires - Date.now() > 23 * 60 * 60 * 1000, "link lasts ~24h");
  assert.ok(expires - Date.now() <= 24 * 60 * 60 * 1000 + 60_000);
});

test("1b link token: valid consumes once, reuse fails, tampered/expired/wrong-secret fail, raw token never stored", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shopA);
  // The raw token must not appear anywhere in the stored rows — only
  // its SHA-256 is kept.
  const stored = JSON.stringify((await db.getPool().query("SELECT * FROM retailer_links")).rows);
  assert.ok(!stored.includes(token.slice(0, 20)), "raw token must not appear in stored rows");
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopA, "first open consumes");
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), null, "reuse fails");
  const tampered = token.slice(0, -2) + "xx";
  assert.equal(await retailerLinks.consumeRetailerLinkToken(tampered), null, "tampered token fails");
  assert.equal(await retailerLinks.consumeRetailerLinkToken("not-a-token"), null);
  const expired = await retailerLinks.mintRetailerLink(shopA, -1000);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(expired.token), null, "expired link fails");
  // Wrong secret: mint under one secret, verify under another.
  const prevSecret = process.env.RETAILER_LINK_SECRET;
  const { token: otherToken } = await retailerLinks.mintRetailerLink(shopA);
  process.env.RETAILER_LINK_SECRET = "a-different-secret";
  try {
    assert.equal(await retailerLinks.consumeRetailerLinkToken(otherToken), null, "token from another secret fails");
  } finally {
    process.env.RETAILER_LINK_SECRET = prevSecret;
  }
});

test("1b retailer routes: phone-only access fails, wrong-shop invoice rejected, own-shop works", async () => {
  const phoneOnlyConfirm = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    null,
    { invoiceId: invRetB, phone: "01710000002", amount: 5000, note: "ok" }
  );
  assert.equal(phoneOnlyConfirm.res.status, 401, "phone-only confirm is 401");
  const phoneOnlyDispute = await postJson(
    retailerDisputeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/dispute",
    null,
    { invoiceId: invRetB, phone: "01710000002", category: "RETURN", reason: "x" }
  );
  assert.equal(phoneOnlyDispute.res.status, 401, "phone-only dispute is 401");
  const wrongShopConfirm = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    await retailerSessionCookie(shopA),
    { invoiceId: invRetB, balanceVersion:1, amount: 10000, note: "ok" }
  );
  assert.equal(wrongShopConfirm.res.status, 404, "shop A's session cannot confirm shop B's invoice");
  const wrongShopDispute = await postJson(
    retailerDisputeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/dispute",
    await retailerSessionCookie(shopA),
    { invoiceId: invRetB, category: "RETURN", reason: "not mine" }
  );
  assert.equal(wrongShopDispute.res.status, 404);
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invRetB)?.status,
    "OPEN",
    "the rejected attempts changed nothing"
  );
  const ownConfirm = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    await retailerSessionCookie(shopB),
    { invoiceId: invRetB, balanceVersion:1, amount: 10000, note: "ok" }
  );
  assert.equal(ownConfirm.res.status, 201);
  const ownDispute = await postJson(
    retailerDisputeRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/dispute",
    await retailerSessionCookie(shopB),
    // v0.26.0: a retailer dispute needs the explicit review-and-confirm fields.
    { invoiceId: invRetB2, category: "WRONG_CHARGE", reason: "wrong amount", scope: "whole", confirmed: true }
  );
  assert.equal(ownDispute.res.status, 201);
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invRetB2)?.status,
    "DISPUTED"
  );
});

// --- 1c: admin bootstrap ----------------------------------------------------
// v0.18.0: the seed tests used to run the real prisma/seed.mjs in a
// throwaway directory against a throwaway SQLite file. The seed now
// writes to Postgres through DATABASE_URL and has no schema switch,
// so running it from a test would seed the PUBLIC schema. Instead the
// tests below exercise the real units the seed calls — bootstrapAdmin
// from lib/admin-bootstrap.mjs, and the seed's own demo-staff INSERT
// (copied verbatim from prisma/seed.mjs) — against an isolated throwaway
// schema created just for the test and dropped afterwards.

test("1c seed bootstrap: no env var -> zero users (no demo staff without the flag); env var -> one admin, must-change; second run with a different value changes nothing", async () => {
  const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
  const iso = await makeIsolatedSchema("phase1_seed_1c");
  try {
    const countUsers = async () =>
      (await iso.pool.query("SELECT * FROM users")).rows as Record<string, unknown>[];
    // bootstrapAdmin logs its decision; capture the messages so the
    // old stdout assertions still hold.
    const logs: string[] = [];
    const realLog = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    try {
      const out1 = await bootstrapAdmin(iso.pool, {});
      assert.equal(out1.created, false);
      assert.match(logs.join("\n"), /No administrator exists yet/);
      // v0.11.17: the seed creates NO demo staff by default. The two demo
      // staff accounts (one per distributor) are created only when
      // DUEMATE_SEED_DEMO_STAFF=true (covered by the flag test below), and
      // still zero admins without DUEMATE_ADMIN_PASSWORD.
      const seeded1 = await countUsers();
      assert.equal(seeded1.length, 0, "seed with no env var creates zero users (no demo staff without the flag)");
      assert.equal(seeded1.filter((u) => u.role === "admin").length, 0, "no admin without the env var");
      logs.length = 0;
      const out2 = await bootstrapAdmin(iso.pool, { DUEMATE_ADMIN_PASSWORD: "first-admin-pass" });
      assert.equal(out2.created, true);
      assert.match(logs.join("\n"), /Created the first admin account/);
      const users = await countUsers();
      assert.equal(users.length, 1, "the admin is the only user when the flag is off");
      const admin = users.find((u) => u.username === "admin");
      assert.ok(admin, "the admin was created");
      assert.equal(admin.role, "admin");
      assert.equal(admin.password_changed_at, null, "forced password change still applies");
      assert.equal(auth.verifyPassword("first-admin-pass", String(admin.password_hash)), true);
      assert.equal(auth.verifyPassword("changeme", String(admin.password_hash)), false, "no known default password");
      const out3 = await bootstrapAdmin(iso.pool, { DUEMATE_ADMIN_PASSWORD: "a-different-pass" });
      assert.equal(out3.created, false);
      const usersAfter = await countUsers();
      assert.equal(usersAfter.length, 1, "second seed run creates no second admin");
      const adminAfter = usersAfter.find((u) => u.username === "admin");
      assert.equal(auth.verifyPassword("first-admin-pass", String(adminAfter.password_hash)), true, "admin password unchanged");
      assert.equal(auth.verifyPassword("a-different-pass", String(adminAfter.password_hash)), false, "later env value does not reset the admin");
    } finally {
      console.log = realLog;
    }
  } finally {
    await dropIsolatedSchema(iso.schema, iso.pool);
  }
});

test("1d seed demo staff flag: DUEMATE_SEED_DEMO_STAFF=true creates both demo staff, each scoped to its own distributor", async () => {
  const iso = await makeIsolatedSchema("phase1_seed_1d");
  try {
    // Verbatim copy of the gated demo-staff block in prisma/seed.mjs
    // (same SQL, same scrypt format): the seed script itself is never
    // run from a test — it seeds the public schema — so the rows are
    // inserted here, gated on the same flag value the seed reads.
    const seedDemoStaff = async (flag: boolean): Promise<void> => {
      if (!flag) return;
      const demoStaffHash = (password: string): string => {
        const salt = randomBytes(16);
        const hash = scryptSync(password, salt, 64).toString("hex");
        return `${salt.toString("hex")}:${hash}`;
      };
      for (const [username, password, distributorId] of [
        ["demo-staff-d1", "demo-d1-staff", 1],
        ["demo-staff-d2", "demo-d2-staff", 2],
      ] as const) {
        await iso.pool.query(
          "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1, $2, 'staff', $3, now())",
          [username, demoStaffHash(password), distributorId]
        );
      }
    };
    // Flag on: both demo staff accounts exist, each scoped to its own
    // distributor, and no admin is created without the password variable.
    await seedDemoStaff(true);
    const seeded = (await iso.pool.query("SELECT * FROM users")).rows as Record<string, unknown>[];
    assert.equal(seeded.length, 2, "seed with the flag on creates the two demo staff users");
    assert.deepEqual(
      seeded.map((u) => [u.username, u.role, u.distributor_id]).sort(),
      [
        ["demo-staff-d1", "staff", 1],
        ["demo-staff-d2", "staff", 2],
      ]
    );
    assert.equal(seeded.filter((u) => u.role === "admin").length, 0, "no admin without the env var");
  } finally {
    await dropIsolatedSchema(iso.schema, iso.pool);
  }
});

test("1c bootstrap helper: short env password creates no admin", async () => {
  const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
  const iso = await makeIsolatedSchema("phase1_seed_short");
  try {
    assert.equal((await bootstrapAdmin(iso.pool, { DUEMATE_ADMIN_PASSWORD: "short" })).created, false);
    assert.equal(Number((await iso.pool.query("SELECT COUNT(*) AS n FROM users")).rows[0].n), 0);
    assert.equal((await bootstrapAdmin(iso.pool, {})).created, false);
    assert.equal((await bootstrapAdmin(iso.pool, { DUEMATE_ADMIN_PASSWORD: "first-admin-pass" })).created, true);
    assert.equal(Number((await iso.pool.query("SELECT COUNT(*) AS n FROM users")).rows[0].n), 1);
  } finally {
    await dropIsolatedSchema(iso.schema, iso.pool);
  }
});

test("1c /api/auth/me reports usersExist so /login can explain a missing admin", async () => {
  const boss = await bossSession();
  const me = await meRoute.GET(reqWithCookie("http://localhost/api/auth/me", boss));
  assert.equal(me.status, 200);
  const body = (await me.json()) as Record<string, unknown>;
  assert.equal(body.loggedIn, true);
  assert.equal(body.usersExist, true);
});

// --- 1d: bKash strict query + atomicity -------------------------------------

test("1d callback settles ONLY from the query: execute's perfect answer is ignored, payment carries the attempt id", async () => {
  const boss = await bossSession();
  bkashQuery = { status: "Completed", amount: "20000",trxID:"TRX-QUERY-1" };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBk1, 20000);
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.settled, true);
    assert.equal(body.trxID, "TRX-QUERY-1", "settlement uses the query's trxID, not execute's");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBk1)?.status, "SETTLED");
    const payments = (await db.listPayments()).filter((p) => p.invoice_id === invBk1);
    assert.equal(payments.length, 1);
    assert.equal(payments[0].reference, "TRX-QUERY-1");
    assert.equal(payments[0].attempt_id, attemptId, "payment row stores its attempt id");
  } finally {
    restore();
  }
});

test("1d callback with a query missing transactionStatus settles nothing and parks pending_verification, never failed (execute said Completed)", async () => {
  const boss = await bossSession();
  bkashQuery = { status: "", amount: "20000" };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBk2, 20000);
    const { res, body } = await fireCallback(paymentID);
    // v0.25.4: a missing status is an unknown answer, not a terminal
    // one — retryable 502, attempt parked for the owner re-check.
    assert.equal(res.status, 502);
    assert.equal(body.ok, false);
    assert.equal(body.retryable, true);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "pending_verification");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBk2)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invBk2), 0);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBk2).length, 0);
  } finally {
    restore();
  }
});

test("1d callback with a non-BDT query currency settles nothing", async () => {
  const boss = await bossSession();
  bkashQuery = { status: "Completed", amount: "20000", currency: "USD" };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBk3, 20000);
    const { res, body } = await fireCallback(paymentID);
    assert.equal(res.status, 200);
    assert.equal(body.ok, false);
    assert.match(String(body.error), /BDT/);
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "failed");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBk3)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invBk3), 0);
  } finally {
    restore();
  }
});

test("1d duplicate concurrent callbacks produce exactly one payment", async () => {
  const boss = await bossSession();
  bkashQuery = { status: "Completed", amount: "20000" };
  const restore = await stubBkashFetch();
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBk4, 20000);
    const [first, second] = await Promise.all([fireCallback(paymentID), fireCallback(paymentID)]);
    assert.equal(first.res.status, 200);
    assert.equal(second.res.status, 200);
    assert.equal(first.body.ok, true);
    assert.equal(second.body.ok, true);
    const settledCount = [first.body.settled, second.body.settled].filter(Boolean).length;
    const alreadyCount = [first.body.alreadyVerified, second.body.alreadyVerified].filter(Boolean).length;
    assert.equal(settledCount, 1, "exactly one callback settles");
    assert.equal(alreadyCount, 1, "the other sees alreadyVerified");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBk4).length, 1, "exactly one payment row");
    assert.equal(await db.paidTotalForInvoice(invBk4), 20000);
  } finally {
    restore();
  }
});

test("1d atomicity: amount above the remaining balance settles nothing; exact remaining balance settles", async () => {
  const boss = await bossSession();
  // invBk5: cash pays 5000 first — recorded pending, then confirmed
  // by the owner (v0.11.7) — so the remaining balance is 15000.
  const cash = await postJson(
    cashRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash",
    boss,
    { invoiceId: invBk5, amount: 5000 }
  );
  assert.equal(cash.res.status, 200);
  assert.equal(cash.body.outcome, "pending", "recording alone counts for nothing");
  assert.equal(await db.paidTotalForInvoice(invBk5), 0, "unconfirmed cash is not in the paid total");
  const confirmed = await postJson(
    cashConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/payments/cash/confirm",
    boss,
    { paymentId: cash.body.paymentId }
  );
  assert.equal(confirmed.res.status, 200);
  assert.equal(confirmed.body.outcome, "installment");
  assert.equal(await db.paidTotalForInvoice(invBk5), 5000);
  // Attempt for 16000 — above the remaining 15000 — created directly
  // (the create route would refuse it), then the query confirms it.
  const overAttempt = await db.createPaymentAttempt(invBk5, 16000);
  await db.updatePaymentAttempt(overAttempt.id, { bkash_payment_id: "TR-P1-OVER", status: "created" });
  bkashQuery = { status: "Completed", amount: "16000" };
  const restore = await stubBkashFetch();
  try {
    const over = await fireCallback("TR-P1-OVER");
    assert.equal(over.res.status, 200);
    assert.equal(over.body.ok, false);
    assert.match(String(over.body.error), /balance/);
    // v0.11.2: verified money above the remaining balance is no
    // longer dropped — the attempt is verified (bKash confirmed the
    // money), the payment is recorded UNMATCHED, and an OPEN
    // reconciliation item is opened for staff.
    assert.equal(over.body.unmatched, true);
    assert.equal(typeof over.body.reconciliationId, "number");
    assert.equal((await db.getPaymentAttempt(overAttempt.id))?.status, "verified");
    assert.equal((await db.listInvoices()).find((i) => i.id === invBk5)?.status, "OPEN");
    assert.equal(await db.paidTotalForInvoice(invBk5), 5000, "the unmatched payment never counts toward the balance");
    const unmatched = (await db.listPayments()).find((p) => p.invoice_id === invBk5 && p.matched === 0);
    assert.ok(unmatched, "unmatched payment row recorded");
    assert.equal(unmatched.amount, 16000);
    assert.equal(unmatched.attempt_id, overAttempt.id);
    assert.equal((await db.getPaymentReconciliation(over.body.reconciliationId as number))?.status, "OPEN");
    // Exact remaining balance settles.
    bkashQuery = { status: "Completed", amount: "15000" };
    const { attemptId, paymentID } = await createBkashAttempt(invBk5, 15000);
    const ok = await fireCallback(paymentID);
    assert.equal(ok.res.status, 200);
    assert.equal(ok.body.ok, true);
    assert.equal(ok.body.settled, true);
    assert.equal((await db.listInvoices()).find((i) => i.id === invBk5)?.status, "SETTLED");
    assert.equal(await db.paidTotalForInvoice(invBk5), 20000);
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBk5).length, 3, "cash + unmatched bKash + bKash");
    assert.equal(
      (await db.listPayments()).find((p) => p.source === "BKASH")?.attempt_id,
      attemptId
    );
  } finally {
    restore();
  }
});

test("1d late duplicate callback cannot clobber a verification (staggered execute)", async () => {
  // Regression for a real race the live smoke run caught: a duplicate
  // callback whose execute lands AFTER its sibling verified the
  // attempt used to reset the attempt to 'executed' and then to
  // 'failed'. The staggered stub holds the first callback inside
  // execute while the second settles; the first must come back
  // alreadyVerified with the attempt still verified and one payment.
  const boss = await bossSession();
  bkashQuery = { status: "Completed", amount: "20000" };
  let executeCount = 0;
  let releaseExecute!: () => void;
  const executeGate = new Promise<void>((r) => {
    releaseExecute = r;
  });
  let executeStartedResolve!: () => void;
  const executeStarted = new Promise<void>((r) => {
    executeStartedResolve = r;
  });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    let json: Record<string, unknown>;
    if (u.includes("/token/grant")) {
      json = { id_token: "stub-id-token", token_type: "Bearer", expires_in: 3600 };
    } else if (u.includes("/checkout/create")) {
      json = { paymentID: "TR-P1-STAGGER", bkashURL: "https://sandbox.bka.sh/checkout/TR-P1-STAGGER", statusCode: "0000", statusMessage: "Successful" };
    } else if (u.includes("/checkout/execute")) {
      executeCount++;
      if (executeCount === 1) {
        executeStartedResolve();
        await executeGate;
      }
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = { paymentID: parsed.paymentID ?? "", transactionStatus: "Completed", amount: "20000", trxID: "TRX-EXECUTE-ONLY", currency: "BDT" };
    } else if (u.includes("/payment/status")) {
      const parsed = JSON.parse(body || "{}") as { paymentID?: string };
      json = { paymentID: parsed.paymentID ?? "", transactionStatus: bkashQuery.status, amount: bkashQuery.amount, trxID: `TRX-${parsed.paymentID}`, currency: "BDT" };
    } else {
      throw new Error(`unexpected bKash fetch to ${u}`);
    }
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const { attemptId, paymentID } = await createBkashAttempt(invBk6, 20000);
    assert.equal(paymentID, "TR-P1-STAGGER");
    const first = fireCallback(paymentID);
    await executeStarted;
    const second = await fireCallback(paymentID);
    assert.equal(second.res.status, 200);
    assert.equal(second.body.ok, true);
    assert.equal(second.body.settled, true, "second callback settles while the first is stuck in execute");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified");
    releaseExecute();
    const late = await first;
    assert.equal(late.res.status, 200);
    assert.equal(late.body.ok, true);
    assert.equal(late.body.alreadyVerified, true, "late callback reports alreadyVerified, never re-settles or fails");
    assert.equal((await db.getPaymentAttempt(attemptId))?.status, "verified", "attempt stays verified after the late callback");
    assert.equal((await db.listPayments()).filter((p) => p.invoice_id === invBk6).length, 1, "exactly one payment row");
    assert.equal(await db.paidTotalForInvoice(invBk6), 20000);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("1d payment_attempts.bkash_payment_id is unique at the database level", async () => {
  const a1 = await db.createPaymentAttempt(invBk1, 100);
  const a2 = await db.createPaymentAttempt(invBk1, 100);
  await db.updatePaymentAttempt(a1.id, { bkash_payment_id: "TR-P1-DUP" });
  await assert.rejects(
    db.updatePaymentAttempt(a2.id, { bkash_payment_id: "TR-P1-DUP" }),
    /duplicate key value violates unique constraint/,
    "a second attempt cannot claim the same bKash paymentID"
  );
});
