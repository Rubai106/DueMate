// v0.11.8, gap 1: confirming a delivery auto-shifts the due date.
// The shift used to be a staff second step (POST /api/promises/delay
// after POST /api/deliveries/confirm). Now the confirm call applies
// the shift itself when the delivery carries an agreed date — the
// invoice due date moves and the promise records its lateness in the
// same call. The delay endpoint stays for older deliveries and
// re-applying it is idempotent.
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
const { schema, db } = await setupTestSchema("delivery_autoshift");


const auth = await import("../lib/auth.ts");
const confirmRoute = await import("../app/api/deliveries/confirm/route.ts");
const delayRoute = await import("../app/api/promises/delay/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = await db.createShop("AutoShift Shop", "01710000025", 50000);
const invoice = await db.createInvoice(shop, "INV-A1", 10000, D(0));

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

test("gap1: late delivery confirm moves the due date in the same call", async () => {
  const cookie = await bossSession();
  const promiseId = await db.createPromise(invoice, 5000, D(0));
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    {
      promiseId,
      deliveryDate: D(2),
      expectedDeliveryDate: D(0),
      products: "20 cartons soap",
      price: 1000,
      evidence: "note",
    }
  );
  assert.equal(res.status, 201, `confirm must work: ${JSON.stringify(body)}`);
  const shift = body.shift as { daysLate: number; shiftDays: number; effectiveDate: string } | undefined;
  assert.ok(shift, "confirm with an agreed date must return the shift");
  assert.equal(shift.daysLate, 2);
  assert.equal(shift.shiftDays, 2);
  assert.equal(shift.effectiveDate, D(2));
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invoice)?.due_date,
    D(2),
    "invoice due date moved on confirm — no second step"
  );
  assert.equal(
    (await db.listPromises()).find((p) => p.id === promiseId)?.delivery_late_days,
    2,
    "promise records the lateness on confirm"
  );
});

test("gap1: on-time delivery confirm shifts 0 days and leaves the due date", async () => {
  const cookie = await bossSession();
  const inv = await db.createInvoice(shop, "INV-A2", 8000, D(0));
  const promiseId = await db.createPromise(inv, 4000, D(0));
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    {
      promiseId,
      deliveryDate: D(0),
      expectedDeliveryDate: D(0),
      products: "10 cartons soap",
      price: 500,
      evidence: "note",
    }
  );
  assert.equal(res.status, 201);
  const shift = body.shift as { daysLate: number; shiftDays: number; effectiveDate: string };
  assert.equal(shift.daysLate, 0);
  assert.equal(shift.shiftDays, 0);
  assert.equal(shift.effectiveDate, D(0));
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.due_date, D(0));
});

test("gap1: confirm without an agreed date records but shifts nothing", async () => {
  const cookie = await bossSession();
  const inv = await db.createInvoice(shop, "INV-A3", 8000, D(0));
  const promiseId = await db.createPromise(inv, 4000, D(0));
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    {
      promiseId,
      deliveryDate: D(2),
      products: "10 cartons soap",
      price: 500,
      evidence: "note",
    }
  );
  assert.equal(res.status, 201);
  assert.equal(body.shift, undefined, "no agreed date, no shift to report");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.due_date, D(0), "due date unmoved");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)?.delivery_late_days, 0);
});

test("gap1: the delay endpoint re-applies the same shift — idempotent", async () => {
  const cookie = await bossSession();
  const inv = await db.createInvoice(shop, "INV-A4", 8000, D(0));
  const promiseId = await db.createPromise(inv, 4000, D(0));
  const confirmed = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    {
      promiseId,
      deliveryDate: D(2),
      expectedDeliveryDate: D(0),
      products: "10 cartons soap",
      price: 500,
      evidence: "note",
    }
  );
  assert.equal(confirmed.res.status, 201);
  const deliveryId = Number(confirmed.body.id);
  const delayed = await postJson(
    delayRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/promises/delay",
    cookie,
    { promiseId, deliveryId }
  );
  assert.equal(delayed.res.status, 200);
  assert.equal(delayed.body.daysLate, 2);
  assert.equal(delayed.body.effectiveDate, D(2), "same shift, computed from the original promised date");
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.due_date, D(2));
});

test("gap1: auto-shift honours the shop rule and its maximum", async () => {
  const cookie = await bossSession();
  const ruleShop = await db.createShop("Rule Shop", "01710000026", 50000);
  await db.setShopRule(ruleShop, { shiftPerLateDay: 2, maxShiftDays: 3 });
  const inv = await db.createInvoice(ruleShop, "INV-A5", 8000, D(0));
  const promiseId = await db.createPromise(inv, 4000, D(0));
  const { res, body } = await postJson(
    confirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/deliveries/confirm",
    cookie,
    {
      promiseId,
      deliveryDate: D(5),
      expectedDeliveryDate: D(0),
      products: "10 cartons soap",
      price: 500,
      evidence: "note",
    }
  );
  assert.equal(res.status, 201);
  const shift = body.shift as { daysLate: number; shiftDays: number; effectiveDate: string };
  assert.equal(shift.daysLate, 5);
  assert.equal(shift.shiftDays, 3, "5 late days x 2 per day, capped at the 3-day maximum");
  assert.equal(shift.effectiveDate, D(3));
  assert.equal((await db.listInvoices()).find((i) => i.id === inv)?.due_date, D(3));
});
