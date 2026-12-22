// v0.11.2, review item 2d: delivery after closure.
// Delivery confirmation and delay processing both require the promise
// to remain LOCKED and the invoice to remain OPEN/unsettled —
// otherwise 409. Recording or shifting against a closed promise or a
// settled invoice would move dead dates.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
// Actual delivery dates must not be in the future (v0.23.8): base
// the fixture 10 days ago, keeping every relative offset identical.
const D = (n: number) => addDaysISO(dhakaTodayISO(), n - 10);

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("delivery_guard");


const auth = await import("../lib/auth.ts");
const confirmRoute = await import("../app/api/deliveries/confirm/route.ts");
const delayRoute = await import("../app/api/promises/delay/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = await db.createShop("Guard Shop", "01710000024", 50000);
const invoice = await db.createInvoice(shop, "INV-G1", 10000, D(0));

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

async function postJson(
  handler: (req: Request) => Promise<Response>,
  url: string,
  cookie: string,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await handler(
    new Request(url, withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify(body),
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

function deliveryBody(promiseId: number) {
  return {
    promiseId,
    deliveryDate: D(2),
    expectedDeliveryDate: D(0),
    products: "20 cartons soap",
    price: 1000,
    evidence: "note",
  };
}

test("2d: delivery confirmation on a closed promise is 409 and records nothing", async () => {
  const cookie = await bossSession();
  const promiseId = await db.createPromise(invoice, 5000, D(0));
  await db.recordPayment(invoice, 5000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.closePromise(promiseId, "KEPT");
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    deliveryBody(promiseId)
  );
  assert.equal(res.status, 409);
  assert.match(String(body.error), /already kept/i);
  assert.equal(await db.getDeliveryForPromise(promiseId), null, "no delivery recorded");
});

test("2d: delivery confirmation on a settled invoice is 409 and records nothing", async () => {
  const cookie = await bossSession();
  const inv = await db.createInvoice(shop, "INV-G2", 8000, D(0));
  const promiseId = await db.createPromise(inv, 5000, D(0));
  await db.recordPayment(inv, 8000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.settleInvoice(inv);
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    deliveryBody(promiseId)
  );
  assert.equal(res.status, 409);
  // v0.12.0, §16 item 1: settling now closes the promise as KEPT, so
  // the promise check fires before the invoice check — either message
  // is the same guard (409, nothing recorded).
  assert.match(String(body.error), /invoice is settled|already kept/i);
  assert.equal(await db.getDeliveryForPromise(promiseId), null, "no delivery recorded");
});

test("2d: delay processing on a closed promise is 409 and moves nothing", async () => {
  const cookie = await bossSession();
  const promiseId = await db.createPromise(invoice, 5000, D(0));
  const deliveryId = await db.recordDelivery(promiseId, D(2), "20 cartons soap", 1000, "note", D(0));
  await db.recordPayment(invoice, 5000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.closePromise(promiseId, "KEPT");
  const { res, body } = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId, deliveryId }
  );
  assert.equal(res.status, 409);
  assert.match(String(body.error), /already kept/i);
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)?.delivery_late_days, 0, "no delay applied");
});

test("2d: delay processing on a settled invoice is 409 and moves nothing", async () => {
  const cookie = await bossSession();
  const inv = await db.createInvoice(shop, "INV-G3", 8000, D(0));
  const promiseId = await db.createPromise(inv, 5000, D(0));
  const deliveryId = await db.recordDelivery(promiseId, D(2), "20 cartons soap", 1000, "note", D(0));
  await db.recordPayment(inv, 8000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.settleInvoice(inv);
  const { res, body } = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId, deliveryId }
  );
  assert.equal(res.status, 409);
  // v0.12.0, §16 item 1: see the delivery-confirm test above — the
  // settled invoice's promise is KEPT now, so either guard message.
  assert.match(String(body.error), /invoice is settled|already kept/i);
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)?.delivery_late_days, 0, "no delay applied");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.due_date, D(0), "due date unmoved");
});

test("2d: control — delivery + delay still work on a LOCKED promise with an OPEN invoice", async () => {
  const cookie = await bossSession();
  const promiseId = await db.createPromise(invoice, 5000, D(0));
  const confirmed = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    deliveryBody(promiseId)
  );
  assert.equal(confirmed.res.status, 201, `live confirm must work: ${JSON.stringify(confirmed.body)}`);
  const deliveryId = Number(confirmed.body.id);
  const delayed = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId, deliveryId }
  );
  assert.equal(delayed.res.status, 200, `live delay must work: ${JSON.stringify(delayed.body)}`);
  assert.equal(delayed.body.daysLate, 2);
  assert.equal(delayed.body.effectiveDate, D(2));
});
