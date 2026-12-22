// Phone identity model (v0.17.0, F-08): retailer identity IS the
// canonical phone number. lockedTotalForShop sums locked promises by
// phone across distributors, so two shops sharing one number share
// one weekly cap, and a reassigned number inherits the old retailer's
// locks. Creating a shop with a number another shop already uses
// warns (never blocks); shops with no phone are unlinked and never
// share.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Fixture dates are relative to the upcoming Saturday (Dhaka), not
// hardcoded: these tests were written against Sat 2026-12-12 and the
// promise fixtures expired the next day. Offsets preserve the exact
// weekday/week relationships (D(0)=Saturday, D(2)=next Monday).
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const _today = dhakaTodayISO();
const BASE = addDaysISO(_today, (6 - new Date(_today + "T00:00:00Z").getUTCDay() + 7) % 7);
const D = (offset: number) => addDaysISO(BASE, offset);

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phone_identity_0170");


const auth = await import("../lib/auth.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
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

async function createShopApi(cookie: string, name: string, phone: string) {
  const res = await shopsRoute.POST(
    new Request("http://localhost/api/shops", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name, phone, weeklyCap: 50000 }),
    }))
  );
  return { status: res.status, body: await res.json() };
}

test("two shops sharing one number remain separate without both grants", async () => {
  const a = await db.createShop("Shop A", "01710000101", 50000);
  const b = await db.createShop("Shop B", "+8801710000101", 50000);
  const invA = await db.createInvoice(a, "INV-PA", 30000, D(0));
  await db.createPromise(invA, 30000, D(0));
  assert.equal(await db.lockedTotalForShop(a), 30000);
  assert.equal(await db.lockedTotalForShop(b), 0, "a family contact does not share a limit");
});

test("shops with no phone never share a cap", async () => {
  const a = await db.createShop("No Phone A", "", 50000);
  const b = await db.createShop("No Phone B", "", 50000);
  const invA = await db.createInvoice(a, "INV-NA", 30000, D(0));
  await db.createPromise(invA, 30000, D(0));
  assert.equal(await db.lockedTotalForShop(a), 30000);
  assert.equal(await db.lockedTotalForShop(b), 0, "no phone, no shared identity");
});

test("hasShopWithPhone folds spellings, excludes self, ignores empty", async () => {
  const a = await db.createShop("Fold Shop", "01710000102", 50000);
  // v0.28.0 (AUTH-3): the check names the workspace it is asked for.
  assert.equal(await db.hasShopWithPhone("+8801710000102", undefined, 1), true);
  assert.equal(await db.hasShopWithPhone("8801710000102", undefined, 1), true);
  assert.equal(await db.hasShopWithPhone("01710000102", a, 1), false, "excluding self, no duplicate");
  assert.equal(await db.hasShopWithPhone("", undefined, 1), false);
  assert.equal(await db.hasShopWithPhone("01710000999", undefined, 1), false);
  assert.equal(await db.hasShopWithPhone("01710000102", undefined, 2), false, "another workspace never learns of it");
});

test("POST /api/shops warns on a duplicate phone, and leaks nothing", async () => {
  const cookie = await bossSession();
  const first = await createShopApi(cookie, "Dup One", "01710000103");
  assert.equal(first.status, 201);
  assert.equal(first.body.warning, null, "first shop with a fresh number: no warning");
  const second = await createShopApi(cookie, "Dup Two", "+8801710000103");
  assert.equal(second.status, 201, "duplicate is a warning, never a block");
  assert.ok(
    // v0.28.0 (AUTH-3): no shared weekly limit exists since migration 0004.
    String(second.body.warning).includes("Another of your shops already uses this phone number") &&
      !/weekly limit/.test(String(second.body.warning)),
    "warning says plainly that the number is already used, and claims nothing untrue"
  );
  assert.ok(
    !String(second.body.warning).includes("Dup One"),
    "warning never names the other shop"
  );
});

test("POST /api/shops: a fresh usable number gets no warning, a no-phone shop gets only the phone warning", async () => {
  const cookie = await bossSession();
  const fresh = await createShopApi(cookie, "Fresh Shop", "01710000104");
  assert.equal(fresh.body.warning, null);
  const nophone = await createShopApi(cookie, "No Phone Shop", "");
  assert.equal(nophone.body.warning, "No usable phone — calls + WhatsApp off");
  assert.ok(
    !String(nophone.body.warning).includes("already uses this phone number"),
    "no duplicate warning for an empty phone"
  );
});
