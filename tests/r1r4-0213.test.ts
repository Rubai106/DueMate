// v0.21.3 — R1–R4 engineering fixes.
//
// R1: login lockout keyed by (username, client IP). Knowing a username
//     must not be enough to lock its owner out from another address;
//     same-address brute force still locks, unknown usernames still
//     count exactly like real ones (no account oracle, v0.21.2 B9),
//     and one address spraying many usernames is refused outright.
// R2: GET /api/invoices is paged (limit/offset, clamped, X-Total-Count)
//     instead of returning the whole ledger.
// R3: queue ordering runs over the full candidate set before the
//     100-row display limit, for every sort mode.
// R4: strict script-src CSP with a per-request nonce (lib/csp.ts +
//     middleware); the nonce on the wire is proven in the live smoke.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("r1r4");

const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts");
const { prioritise, orderQueue } = await import("../lib/rules.ts");
const { contentSecurityPolicy, newCspNonce } = await import("../lib/csp.ts");

after(() => teardownTestSchema(schema, db));

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function loginFrom(username: string, password: string, ip: string) {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf({
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({ username, password }),
    }))
  );
  return { res, cookie: cookieOf(res) };
}

async function makeUser(username: string, password: string, distributorId = 1) {
  const id = await db.createUser(username, auth.hashPassword(password), "staff", distributorId);
  await db.setUserPassword(id, auth.hashPassword(password), new Date().toISOString());
  return id;
}

// ------------------------------------------------------------------ R1
test("R1: an attacker locks only their own address; the owner signs in from elsewhere", async () => {
  await makeUser("r1victim", "victimpass1");
  const attackerIp = "203.0.113.9";
  const ownerIp = "198.51.100.7";
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await loginFrom("r1victim", "wrong-password", attackerIp)).res.status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 429], "same-address brute force still locks on the 5th failure");

  const row = await db.getLoginAttempt("r1victim", attackerIp);
  assert.ok(row, "lock row is keyed by username + client IP");
  assert.equal(row.client_ip, attackerIp);
  assert.ok(row.locked_until && new Date(row.locked_until).getTime() > Date.now());

  const owner = await loginFrom("r1victim", "victimpass1", ownerIp);
  assert.equal(owner.res.status, 200, "the owner is NOT locked out by the attacker's failures");
  assert.ok(owner.cookie);

  const attackerCorrect = await loginFrom("r1victim", "victimpass1", attackerIp);
  assert.equal(attackerCorrect.res.status, 429, "the attacker's address stays locked even with the right password");
});

test("R1: unknown usernames count per address too (no account oracle, no cross-address lock)", async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) statuses.push((await loginFrom("r1ghost", "whatever123", "203.0.113.20")).res.status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 429, 429], "same sequence as a real account from one address");
  const elsewhere = await loginFrom("r1ghost", "whatever123", "198.51.100.20");
  assert.equal(elsewhere.res.status, 401, "a different address starts with a fresh counter");
});

test("R1: one address that locks three usernames is refused for every username", async () => {
  const sprayIp = "203.0.113.30";
  for (const name of ["spray-a", "spray-b", "spray-c"]) {
    for (let i = 0; i < 5; i++) await loginFrom(name, "whatever123", sprayIp);
  }
  const fourth = await loginFrom("spray-d", "whatever123", sprayIp);
  assert.equal(fourth.res.status, 429, "spraying address is refused outright");
  const elsewhere = await loginFrom("spray-d", "whatever123", "198.51.100.30");
  assert.equal(elsewhere.res.status, 401, "other addresses are unaffected");
});

// ------------------------------------------------------------------ R2
test("R2: GET /api/invoices pages with limit/offset, clamps, and reports the total", async () => {
  const distributorId = (await db.getPool().query(
    "INSERT INTO distributors (name) VALUES ('R2 Paging Co') RETURNING id"
  )).rows[0].id as number;
  await makeUser("r2owner", "ownerpass1", distributorId);
  const { cookie } = await loginFrom("r2owner", "ownerpass1", "198.51.100.40");
  assert.ok(cookie);
  const shopId = await db.createShop("R2 Shop", "01711000040", 50000, distributorId);
  for (let i = 1; i <= 7; i++) {
    await db.createInvoice(shopId, `P-${i}`, 1000 * i, `2027-01-0${i}`);
  }
  const get = async (qs: string) => {
    const res = await invoicesRoute.GET(new Request(`http://localhost/api/invoices${qs}`, {
      headers: { cookie: cookie! },
    }));
    return { res, body: (await res.json()) as { number: string }[] };
  };

  const all = await get("");
  assert.equal(all.res.status, 200);
  assert.equal(all.body.length, 7, "default page covers a normal ledger");
  assert.equal(all.res.headers.get("x-total-count"), "7");
  assert.equal(all.res.headers.get("x-limit"), "200", "default limit is bounded");

  const page1 = await get("?limit=3&offset=0");
  assert.deepEqual(page1.body.map((i) => i.number), ["P-1", "P-2", "P-3"]);
  const page2 = await get("?limit=3&offset=3");
  assert.deepEqual(page2.body.map((i) => i.number), ["P-4", "P-5", "P-6"]);
  const page3 = await get("?limit=3&offset=6");
  assert.deepEqual(page3.body.map((i) => i.number), ["P-7"]);
  assert.equal(page3.res.headers.get("x-total-count"), "7", "total is the full count on every page");
  const past = await get("?limit=3&offset=7");
  assert.deepEqual(past.body, [], "offset past the end is an empty page, not an error");

  const clamped = await get("?limit=99999");
  assert.equal(clamped.res.headers.get("x-limit"), "1000", "limit is clamped to the hard max");
  assert.equal(clamped.body.length, 7);
  const floor = await get("?limit=0");
  assert.equal(floor.res.headers.get("x-limit"), "1", "limit is clamped to at least 1");
  assert.equal(floor.body.length, 1);
  const junk = await get("?limit=abc&offset=-5");
  assert.equal(junk.res.headers.get("x-limit"), "200", "unparseable limit falls back to the default");
  assert.equal(junk.res.headers.get("x-offset"), "0", "negative offset clamps to 0");
});

// ------------------------------------------------------------------ R3
test("R3: queue ordering runs over the full candidate set before the 100-row limit", () => {
  const today = "2026-12-12";
  // 149 overdue invoices (high priority score) + one huge invoice due
  // far in the future (low score, rule-rank last) + one disputed giant.
  const candidates = Array.from({ length: 149 }, () => ({
    amount: 1000, dueDateISO: "2026-11-01", keptPromises: 0, totalPromises: 0, disputeOpen: false,
  }));
  candidates.push({ amount: 900000, dueDateISO: "2027-12-31", keptPromises: 0, totalPromises: 0, disputeOpen: false });
  candidates.push({ amount: 9999999, dueDateISO: "2026-01-01", keptPromises: 0, totalPromises: 0, disputeOpen: true });
  const prioritised = prioritise(candidates, today);
  assert.equal(prioritised[prioritised.length - 2].index, 149, "huge far-future invoice is rule-ranked near-last");

  const byAmount = orderQueue(candidates, prioritised, "amount");
  assert.equal(byAmount[0].index, 149, "Biggest first surfaces the true biggest live invoice, beyond the old 100-row cut");
  assert.equal(byAmount[byAmount.length - 1].index, 150, "disputed row stays held at the bottom even though it is biggest");

  // Earliest due date with a low priority score: many big far-future
  // invoices outscore it under the rule, but Due first must surface it.
  const dueCandidates = Array.from({ length: 149 }, () => ({
    amount: 100000, dueDateISO: "2027-06-01", keptPromises: 0, totalPromises: 0, disputeOpen: false,
  }));
  dueCandidates.push({ amount: 1000, dueDateISO: "2026-12-20", keptPromises: 0, totalPromises: 0, disputeOpen: false });
  const duePrioritised = prioritise(dueCandidates, today);
  // v0.25.6 (D5): most overdue / earliest due is the primary key, so
  // the earliest-due small invoice now ranks first, not last.
  assert.equal(duePrioritised[0].index, 149, "earliest-due small invoice is rule-ranked first");
  const byDue = orderQueue(dueCandidates, duePrioritised, "due");
  assert.equal(byDue[0].index, 149, "Due first surfaces the true earliest due date");

  const byRule = orderQueue(candidates, prioritised, "rule");
  assert.deepEqual(byRule.map((r) => r.index), prioritised.map((r) => r.index), "rule mode is the priority order unchanged");
});

// ------------------------------------------------------------------ R4
test("R4: CSP is strict on scripts and keeps the v0.21.2 baseline", () => {
  const nonce = newCspNonce();
  assert.match(nonce, /^[a-f0-9]{32}$/);
  assert.notEqual(newCspNonce(), nonce, "nonces are fresh per call");
  const csp = contentSecurityPolicy(nonce);
  assert.ok(csp.includes(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`), csp);
  const scriptSrc = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("script-src"))!;
  assert.ok(!scriptSrc.includes("unsafe-inline"), "no unsafe-inline for scripts");
  assert.ok(!scriptSrc.includes("unsafe-eval"), "no unsafe-eval in production");
  assert.ok(contentSecurityPolicy(nonce, true).includes("'unsafe-eval'"), "dev keeps unsafe-eval for HMR");
  for (const needle of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "default-src 'self'"]) {
    assert.ok(csp.includes(needle), needle);
  }
  // Wiring: middleware mints the nonce and sets the policy on both the
  // request (so Next stamps its inline scripts) and the response; the
  // static config no longer sends a second, nonce-less CSP.
  const mw = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
  assert.match(mw, /newCspNonce\(\)/);
  assert.match(mw, /requestHeaders\.set\("x-nonce", nonce\)/);
  assert.match(mw, /res\.headers\.set\("Content-Security-Policy", csp\)/);
  const cfg = readFileSync(new URL("../next.config.mjs", import.meta.url), "utf8");
  assert.ok(!cfg.includes('key: "Content-Security-Policy"'), "config sends no duplicate CSP");
});
