import {dhakaTodayISO} from "../lib/dates.ts";
// v0.11.8, gap 2: the retailer sets their own weekly Promise Lock cap.
// The cap used to be set by staff at shop creation and never changed by
// the person it binds. Now the retailer sets it from their own
// one-time-link session — the route touches only the session's shop,
// and the promise lock reads shops.weekly_cap live, so the new cap
// applies to the very next promise.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("retailer_cap");


const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const linkRoute = await import("../app/retailer/link/route.ts");
const capRoute = await import("../app/api/retailer/cap/route.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shopA = await db.createShop("Cap Shop A", "01710000027", 50000);
const shopB = await db.createShop("Cap Shop B", "01710000028", 50000);
const invoiceA = await db.createInvoice(shopA, "INV-C1", 10000, "2026-12-20");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function retailerSession(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  const posted = await linkRoute.POST(
    new Request(`http://localhost/retailer/link?token=${token}`, withCsrf( { method: "POST" }))
  );
  assert.equal(posted.status, 303, "link POST must open a retailer session");
  const cookie = cookieOf(posted);
  assert.ok(cookie, "link POST must set a retailer session cookie");
  return cookie;
}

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

async function postCap(cookie: string | null, body: Record<string, unknown>) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await capRoute.POST(
    new Request("http://localhost/api/retailer/cap", withCsrf( {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("gap2: the retailer sets their own cap and it sticks", async () => {
  const cookie = await retailerSession(shopA);
  const { res, body } = await postCap(cookie, { weeklyCap: 12000 });
  assert.equal(res.status, 200, `cap set must work: ${JSON.stringify(body)}`);
  assert.equal(body.shopId, shopA);
  assert.equal(body.weeklyCap, 12000);
  assert.equal((await db.listShops()).find((s) => s.id === shopA)?.weekly_cap, 12000);
});

test("gap2: the new cap is live in the promise lock on the next promise", async () => {
  const cookie = await retailerSession(shopA);
  await postCap(cookie, { weeklyCap: 1000 });
  const staff = await bossSession();
  const res = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: staff },
      body: JSON.stringify({ invoiceId: invoiceA, amount: 5000, promisedDate: dhakaTodayISO() }),
    }))
  );
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(res.status, 409, `a ৳5,000 promise over a ৳1,000 cap must be refused: ${JSON.stringify(body)}`);
  assert.equal(body.allowed, false);
  // v0.11.16, review P1 item 2: the refusal carries NO suggestedAmount
  // — the shared room is never a number in a distributor-visible
  // response. It offers fitting alternatives instead: the options are
  // amounts to pay, and every amount offered fits the retailer's ৳1,000 cap.
  assert.equal("suggestedAmount" in body, false, "no suggestedAmount in the refusal");
  assert.equal(typeof body.nextStep, "string", "a generic next step is offered");
  assert.doesNotMatch(String(body.nextStep), /\d/, "the next step carries no number");
  const options = body.options as { amount?: number; needsAmount?: boolean }[];
  assert.deepEqual(options, [], "no threshold-dependent offers reach staff");
  assert.ok(options.every((o) => o.amount === undefined || o.amount <= 1000), "every offered amount fits the retailer's cap");
  assert.ok(!JSON.stringify(options).includes("1000"), "the limit remains private");
  // And a promise inside the new cap is accepted.
  const ok = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: staff },
      body: JSON.stringify({ invoiceId: invoiceA, amount: 1000, promisedDate: dhakaTodayISO() }),
    }))
  );
  assert.equal(ok.status, 201, `a promise inside the cap must be accepted: ${await ok.text()}`);
});

test("gap2: one retailer cannot change another shop's cap", async () => {
  const cookieA = await retailerSession(shopA);
  const { res } = await postCap(cookieA, { weeklyCap: 7000 });
  assert.equal(res.status, 200);
  assert.equal((await db.listShops()).find((s) => s.id === shopA)?.weekly_cap, 7000);
  assert.equal(
    (await db.listShops()).find((s) => s.id === shopB)?.weekly_cap,
    50000,
    "shop B's cap is untouched by shop A's session"
  );
});

test("gap2: no retailer session is 401, bad values are 400", async () => {
  const noAuth = await postCap(null, { weeklyCap: 1000 });
  assert.equal(noAuth.res.status, 401);
  const cookie = await retailerSession(shopA);
  const negative = await postCap(cookie, { weeklyCap: -5 });
  assert.equal(negative.res.status, 400);
  const nan = await postCap(cookie, { weeklyCap: "lots" });
  assert.equal(nan.res.status, 400);
  assert.equal((await db.listShops()).find((s) => s.id === shopA)?.weekly_cap, 7000, "rejected values change nothing");
});
