// Promise Lock leaks (v0.11.16, review P1 item 2): no distributor-visible
// response carries the suggestedAmount, the cap, the locked total or the
// remaining room — and the AI call prompt never sees the room number
// either. The server validates the agreed amount after the retailer
// agrees; the model only knows a cap exists.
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
const { schema, db } = await setupTestSchema("promise_lock_leaks_01116");


const auth = await import("../lib/auth.ts");
const { promiseOptions } = await import("../lib/rules.ts");
const call = await import("../lib/call.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

// Cap 50000, locked 30000 in the same week: room is 20000.
const shop = await db.createShop("Leak Shop", "01710000041", 50000);
const inv = await db.createInvoice(shop, "INV-L1", 30000, D(0));
await db.createPromise(inv, 30000, D(0));
const inv2 = await db.createInvoice(shop, "INV-L2", 25000, D(8));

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

test("promiseOptions: the partial label carries no room number", () => {
  const { options } = promiseOptions(
    { amount: 25000, dueDateISO: D(8) },
    { weeklyCap: 50000, distributorName: "DueMate sample distributor" },
    30000,
    D(-11)
  );
  const partial = options.find((o) => o.needsAmount && !o.installments);
  assert.ok(partial, "partial option offered without an amount");
  assert.equal("amount" in partial, false, "partial option carries no amount field");
  assert.ok(!options.some((o) => o.amount === 20000), "no option amount equals the room");
  assert.doesNotMatch(partial.label, /20,000|20000/, "the label must not print the room");
  assert.doesNotMatch(partial.label, /৳/, "the partial label carries no amount at all");
  const partialBy = new Date(D(-8) + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  assert.ok(partial.label.includes(`Partial payment by ${partialBy}`), partial.label);
  assert.match(partial.label, /\(DueMate sample distributor\)$/);
});

test("promiseOptions: instalments are labelled first-instalment, rest still to arrange", () => {
  const { options } = promiseOptions(
    { amount: 9000, dueDateISO: D(8) },
    { weeklyCap: 50000 },
    10000,
    D(-11)
  );
  const inst = options.find((o) => o.installments);
  assert.ok(inst, "installment option offered");
  assert.match(inst.label, /^First of 3 payments/);
  assert.match(inst.label, /still to arrange/);
  assert.equal(inst.installments!.amounts.reduce((a, b) => a + b, 0), 9000, "the full schedule is still shown");
});

test("buildCallSystem never shows the cap, the locked total or the room", async () => {
  const invoice = (await db.listInvoices()).find((i) => i.id === inv)!;
  const shopRow = (await db.listShops()).find((s) => s.id === shop)!;
  const prompt = await call.buildCallSystem(invoice, shopRow, new Date("2026-12-01T10:00:00+06:00"));
  // Invoice 30000, cap 50000, locked 30000, room 20000. Only the
  // invoice's own 30000 may appear; the cap and the room must not.
  assert.match(prompt, /30,000/, "the invoice amount is the prompt's own number");
  assert.doesNotMatch(prompt, /50,000/, "the cap must not appear");
  assert.doesNotMatch(prompt, /20,000/, "the room must not appear");
  assert.match(prompt, /weekly promise cap/i, "the model still knows a cap exists");
  assert.doesNotMatch(prompt, /room/i, "the word room carries the number's meaning — it stays out too");
});

test("promises GET/POST responses carry no suggestedAmount and no cap numbers", async () => {
  const cookie = await bossSession();
  const get = await promisesRoute.GET(
    new Request(`http://localhost/api/promises?invoiceId=${inv2}`, withCsrf( { headers: { cookie } }))
  );
  assert.equal(get.status, 200);
  const getBody = (await get.json()) as Record<string, unknown>;
  assert.equal("suggestedAmount" in getBody, false);
  assert.doesNotMatch(JSON.stringify(getBody), /50000/, "cap must not appear");
  assert.doesNotMatch(JSON.stringify(getBody), /30000/, "locked total must not appear");
  assert.doesNotMatch(JSON.stringify(getBody), /suggestedAmount|remaining/i, "no leak field names");

  const post = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ invoiceId: inv2, amount: 25000, promisedDate: D(0) }),
    }))
  );
  assert.equal(post.status, 409, "25000 over the 20000 room is refused");
  const postBody = (await post.json()) as Record<string, unknown>;
  assert.equal("suggestedAmount" in postBody, false);
  assert.doesNotMatch(JSON.stringify(postBody), /50000/, "cap must not appear");
  assert.doesNotMatch(JSON.stringify(postBody), /30000/, "locked total must not appear");
  assert.equal(typeof postBody.nextStep, "string");
  assert.doesNotMatch(String(postBody.nextStep), /\d/, "the next step is non-numeric");
});
