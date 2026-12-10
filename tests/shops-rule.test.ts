// v0.11.2, review item 2e: shops/rule GET auth.
// GET /api/shops/rule was genuinely unguarded — the file imported
// requireStaff and POST called it, but GET had no guard. GET now
// requires staff exactly like POST.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("shops_rule");


const auth = await import("../lib/auth.ts");
const ruleRoute = await import("../app/api/shops/rule/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = await db.createShop("Rule Shop", "01710000025", 50000);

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
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie, "fixture login must set a session cookie");
  return cookie;
}

test("2e: unauthenticated GET /api/shops/rule is 401", async () => {
  const res = await ruleRoute.GET(new Request(`http://localhost/api/shops/rule?shopId=${shop}`));
  assert.equal(res.status, 401);
  const body = (await res.json()) as Record<string, unknown>;
  assert.match(String(body.error), /sign in required/i);
});

test("2e: GET /api/shops/rule works with a staff session", async () => {
  const cookie = await bossSession();
  const res = await ruleRoute.GET(
    new Request(`http://localhost/api/shops/rule?shopId=${shop}`, withCsrf( { headers: { cookie } }))
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { shopId: number; rule: { shiftPerLateDay: number; maxShiftDays: number } };
  assert.equal(body.shopId, shop);
  assert.equal(body.rule.shiftPerLateDay, 1);
  assert.equal(body.rule.maxShiftDays, 7);
});
