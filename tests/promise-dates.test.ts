// v0.11.2, review item 2b: promise-date validation.
// Server rule (lib/rules.ts validatePromiseDate): promised_date must
// be a real calendar date in yyyy-mm-dd form, no more than 90 days
// from today. The AI call prompt states no numeric max of its own
// (it only lists the next seven days), so 90 days is the server's own
// outer bound — documented in lib/rules.ts and README.md.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("promise_dates");


const auth = await import("../lib/auth.ts");
const rules = await import("../lib/rules.ts");
const dates = await import("../lib/dates.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

// Fixture boss user + shop/invoice for the promise-route tests below. Created
// here (top of file): a mid-file top-level await once made the runner fire after() early.
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = await db.createShop("Date Shop", "01710000022", 50000);
const invoice = await db.createInvoice(shop, "INV-D1", 10000, "2026-12-20");

// Fixed "today" so the 90-day boundary is exact, not clock-dependent:
// 2026-11-30 + 90 days = 2027-02-28.
const TODAY = "2026-11-30";

test("2b: validatePromiseDate accepts a real date within 90 days", () => {
  assert.equal(rules.validatePromiseDate("2026-12-20", TODAY), null);
  assert.equal(rules.validatePromiseDate("2027-02-28", TODAY), null, "exactly 90 days out is allowed");
  assert.equal(rules.validatePromiseDate("2026-11-30", TODAY), null, "today is allowed");
});

test("2b: validatePromiseDate rejects impossible calendar dates and non-dates", () => {
  assert.match(rules.validatePromiseDate("2026-02-30", TODAY) ?? "", /real calendar date/);
  assert.match(rules.validatePromiseDate("2026-02-29", TODAY) ?? "", /real calendar date/, "2026 is not a leap year");
  assert.match(rules.validatePromiseDate("2026-13-01", TODAY) ?? "", /real calendar date/);
  assert.match(rules.validatePromiseDate("tomorrow", TODAY) ?? "", /yyyy-mm-dd/);
  assert.match(rules.validatePromiseDate("2026-12-5", TODAY) ?? "", /yyyy-mm-dd/, "unpadded day is not ISO form");
  assert.match(rules.validatePromiseDate("", TODAY) ?? "", /yyyy-mm-dd/);
});

test("2b: validatePromiseDate rejects dates more than 90 days out", () => {
  const err = rules.validatePromiseDate("2027-03-01", TODAY);
  assert.ok(err, "91 days out must be rejected");
  assert.match(err, /90 days/);
  assert.match(rules.validatePromiseDate("2028-01-01", TODAY) ?? "", /90 days/);
  assert.equal(rules.MAX_PROMISE_DAYS_AHEAD, 90, "the bound is 90 days");
});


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

async function createPromise(
  cookie: string,
  promisedDate: string
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ invoiceId: invoice, amount: 5000, promisedDate }),
    }))
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

function addDaysISO(dateISO: string, days: number): string {
  const d = new Date(dateISO + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test("2b: promise creation rejects invalid and far-future dates with 400, accepts a valid one", async () => {
  const cookie = await bossSession();
  const today = new Date().toISOString().slice(0, 10);
  const bad = await createPromise(cookie, "2026-02-30");
  assert.equal(bad.res.status, 400);
  assert.match(String(bad.body.error), /real calendar date/);
  const nonDate = await createPromise(cookie, "next Friday");
  assert.equal(nonDate.res.status, 400);
  const far = await createPromise(cookie, addDaysISO(today, 120));
  assert.equal(far.res.status, 400);
  assert.match(String(far.body.error), /90 days/);
  const ok = await createPromise(cookie, addDaysISO(today, 10));
  assert.equal(ok.res.status, 201, `a date 10 days out must be accepted as a proposal: ${JSON.stringify(ok.body)}`);
  assert.equal(ok.body.allowed, true);
  // v0.24.0: a staff entry is a proposal awaiting the retailer, not a
  // commitment; nothing was recorded by the rejected attempts.
  assert.equal(ok.body.state, "awaiting_retailer");
  assert.equal((await db.listPromises()).filter((p) => p.invoice_id === invoice).length, 0);
  const proposals = (await db.getPool().query("SELECT promised_date::text AS d FROM commitment_proposals WHERE invoice_id=$1", [invoice])).rows;
  assert.deepEqual(proposals.map((r) => r.d), [addDaysISO(today, 10)], "exactly the valid proposal was recorded");
});

// --- Default promise date, Dhaka-local (v0.11.18, review small item) ---

test("defaultPromiseDateISO is today + 3 Dhaka calendar days, even just before 06:00", () => {
  // 05:30 in Dhaka on 3 Dec is still 2 Dec in UTC — the old UTC
  // arithmetic returned 5 Dec (two Dhaka days ahead); the Dhaka
  // date is 3 Dec, so the default must be 6 Dec.
  assert.equal(dates.defaultPromiseDateISO(new Date("2026-12-02T23:30:00Z")), "2026-12-06");
  // One minute before 06:00 Dhaka — same boundary.
  assert.equal(dates.defaultPromiseDateISO(new Date("2026-12-02T23:59:00Z")), "2026-12-06");
  // At 06:00 Dhaka the UTC and Dhaka dates agree again.
  assert.equal(dates.defaultPromiseDateISO(new Date("2026-12-03T00:00:00Z")), "2026-12-06");
  // Midday, and across a month boundary.
  assert.equal(dates.defaultPromiseDateISO(new Date("2026-12-03T06:00:00Z")), "2026-12-06");
  assert.equal(dates.defaultPromiseDateISO(new Date("2026-12-30T06:00:00Z")), "2027-01-02");
});
