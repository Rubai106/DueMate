// CSRF tokens, handler level (v0.19.0, item E10 — F-11, implemented).
// The unit-level pin (token round-trip, refusal cases, cookie flags)
// lives in tests/csrf-deferred-0170.test.ts. This file proves the
// behaviour through the real route handlers on a disposable schema:
//
//  - a state-changing request without a token is refused (403), with a
//    valid token it proceeds — staff promises, retailer consent, login,
//    logout, and the auto-call tick's staff-session path;
//  - a forged Origin is refused even with a valid token;
//  - the external webhooks keep working WITHOUT a token: the Twilio
//    TwiML webhook (its own HMAC signature) and the bKash callback
//    (its execute + query verification), plus the tick's external-ping
//    path (its own secret).
//
// The middleware that issues the token cookie is proven live (dev
// server + curl), not here — importing middleware.ts under plain node
// would need Next's bundler resolution; see the E2E notes in the
// handoff report.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("csrf_0190");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.AUTO_CALL_TICK_SECRET = "test-tick-secret-0190";

const auth = await import("../lib/auth.ts");
const csrf = await import("../lib/csrf.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const logoutRoute = await import("../app/api/auth/logout/route.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const consentRoute = await import("../app/api/retailer/consent/route.ts");
const twimlRoute = await import("../app/api/call/twiml/route.ts");
const bkashCallbackRoute = await import("../app/api/payments/bkash/callback/route.ts");
const tickRoute = await import("../app/api/calls/auto/tick/route.ts");

after(async () => {
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.AUTO_CALL_TICK_SECRET;
  await teardownTestSchema(schema, db);
});

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

let staffCounter = 0;
async function staffSession(): Promise<string> {
  staffCounter++;
  const username = `boss-${staffCounter}`;
  const id = await db.createUser(username, auth.hashPassword("bosspass1"), "admin");
  await db.setUserPassword(id, auth.hashPassword("bosspass1"), new Date().toISOString());
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie?.startsWith("duemate_session="));
  return cookie;
}

test("login without a CSRF token is 403; with a valid token it signs in", async () => {
  const id = await db.createUser("cara", auth.hashPassword("carapass1"), "staff");
  await db.setUserPassword(id, auth.hashPassword("carapass1"), new Date().toISOString());
  const noToken = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "cara", password: "carapass1" }),
    })
  );
  assert.equal(noToken.status, 403, "login CSRF: no token is refused before the password is even checked");
  const ok = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "cara", password: "carapass1" }),
    }))
  );
  assert.equal(ok.status, 200);
  assert.ok(cookieOf(ok)?.startsWith("duemate_session="));
});

test("staff POST /api/promises: no session 401, session without token 403, session with token proceeds, forged Origin 403", async () => {
  const cookie = await staffSession();
  const noSession = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }))
  );
  assert.equal(noSession.status, 401, "auth still runs before CSRF");
  const noToken = await promisesRoute.POST(
    new Request("http://localhost/api/promises", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({}),
    })
  );
  assert.equal(noToken.status, 403);
  const token = csrf.newCsrfToken();
  const forgedOrigin = await promisesRoute.POST(
    new Request("http://localhost/api/promises", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${cookie}; ${csrf.CSRF_COOKIE}=${token}`,
        [csrf.CSRF_HEADER]: token,
        origin: "https://evil.example",
      },
      body: JSON.stringify({}),
    })
  );
  assert.equal(forgedOrigin.status, 403, "a forged Origin is refused even with a valid pair");
  const ok = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({}),
    }))
  );
  assert.equal(ok.status, 400, "with a token the request reaches validation (empty body is a 400, not a 403)");
});

test("retailer POST /api/retailer/consent: session without token 403, with token 200", async () => {
  const shop = await db.createShop("Consent Store", "01710000109", 50000, 1);
  const sessionToken = await retailerLinks.createRetailerSessionToken(shop);
  const retailerCookie = `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
  const noToken = await consentRoute.POST(
    new Request("http://localhost/api/retailer/consent", {
      method: "POST",
      headers: { cookie: retailerCookie },
    })
  );
  assert.equal(noToken.status, 403);
  const ok = await consentRoute.POST(
    new Request("http://localhost/api/retailer/consent", withCsrf({
      method: "POST",
      headers: { cookie: retailerCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ allowed: true }),
    }))
  );
  assert.equal(ok.status, 200);
});

test("logout POST without a token is 403; with a token it signs out", async () => {
  const cookie = await staffSession();
  const noToken = await logoutRoute.POST(
    new Request("http://localhost/api/auth/logout", {
      method: "POST",
      headers: { cookie },
    })
  );
  assert.equal(noToken.status, 403);
  const ok = await logoutRoute.POST(
    new Request("http://localhost/api/auth/logout", withCsrf({
      method: "POST",
      headers: { cookie },
    }))
  );
  assert.equal(ok.status, 200);
});

test("CSRF layer path skip: requireCsrf passes exempt webhook paths with no token at all", () => {
  // The exemption lives in lib/csrf.ts (CSRF_EXEMPT_PATHS), not in the
  // webhook route files — no Twilio or bKash file is edited for CSRF.
  assert.deepEqual([...csrf.CSRF_EXEMPT_PATHS], [
    "/api/call/twiml",
    "/api/call/status",
    "/api/call/media-twiml",
    "/api/payments/bkash/callback",
  ]);
  for (const path of csrf.CSRF_EXEMPT_PATHS) {
    assert.equal(csrf.isCsrfExemptPath(path), true);
    assert.equal(
      csrf.requireCsrf(new Request(`http://localhost${path}`, { method: "POST" })),
      null,
      `${path} must never demand a token`
    );
  }
  // A non-exempt path with no token is still refused.
  const refused = csrf.requireCsrf(new Request("http://localhost/api/promises", { method: "POST" }));
  assert.ok(refused instanceof Response);
  assert.equal(refused.status, 403);
  assert.equal(csrf.isCsrfExemptPath("/api/promises"), false);
});

test("requireCsrf with a missing request answers 403, never throws", () => {
  // v0.19.0 fix: the demo-entry tests called the demo route with no
  // request at all and requireCsrf threw a TypeError reading
  // `headers` (a 500) instead of refusing. A route handler must never
  // throw on a malformed request — a missing request is a refusal.
  for (const missing of [undefined, null]) {
    const refused = csrf.requireCsrf(missing);
    assert.ok(refused instanceof Response, "missing request still answers with a Response");
    assert.equal(refused.status, 403);
  }
});

test("Twilio TwiML webhook still works with NO csrf token (its own signature is the auth)", async () => {
  // No Twilio env is set in this file, so validateTwilioSignature
  // passes (unconfigured) and the route answers from its own logic —
  // the point is the request is never stopped by CSRF.
  const form = new FormData();
  form.append("CallStatus", "in-progress");
  const res = await twimlRoute.POST(
    new Request("http://localhost/api/call/twiml?invoiceId=1", {
      method: "POST",
      body: form,
    })
  );
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<Hangup\/>/);
});

test("bKash callback still works with NO csrf token (execute + query verification is the auth)", async () => {
  const post = await bkashCallbackRoute.POST(
    new Request("http://localhost/api/payments/bkash/callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentID: "unknown-payment-id" }),
    })
  );
  assert.equal(post.status, 404, "unknown paymentID is a 404, not a CSRF 403");
  const get = await bkashCallbackRoute.GET(
    new Request("http://localhost/api/payments/bkash/callback?paymentID=unknown-payment-id&status=success")
  );
  assert.equal(get.status, 404);
});

test("auto-call tick: staff session without token 403, with token 200; external ping secret needs no token", async () => {
  const cookie = await staffSession();
  const sessionNoToken = await tickRoute.POST(
    new Request("http://localhost/api/calls/auto/tick", {
      method: "POST",
      headers: { cookie },
    })
  );
  assert.equal(sessionNoToken.status, 403, "the browser Run-now path needs a token");
  const sessionWithToken = await tickRoute.POST(
    new Request("http://localhost/api/calls/auto/tick", withCsrf({
      method: "POST",
      headers: { cookie },
    }))
  );
  assert.equal(sessionWithToken.status, 200, "nothing is due in the empty schema, so the tick places 0 calls");
  const secretNoToken = await tickRoute.POST(
    new Request("http://localhost/api/calls/auto/tick", {
      method: "POST",
      headers: { "x-auto-call-secret": "test-tick-secret-0190" },
    })
  );
  assert.equal(secretNoToken.status, 200, "the external ping authenticates with its own secret, not a CSRF token");
  // The read-only preview needs no token either.
  const preview = await tickRoute.GET(
    new Request("http://localhost/api/calls/auto/tick?dryRun=1", {
      headers: { cookie },
    })
  );
  assert.equal(preview.status, 200);
  assert.equal(((await preview.json()) as Record<string, unknown>).dryRun, true);
});
