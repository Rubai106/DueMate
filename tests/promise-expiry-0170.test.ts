// v0.17.0, final transformation, audit F-01 — promise expiry: a
// LOCKED promise whose date passed unpaid counts as BROKEN for queue
// trust (owner decision 2026-12-08, "whatever is realistic").
//
// Acceptance criteria (task + F-01): the strip excludes expired
// promises; attention reappears for the overdue invoice; re-lock
// after expiry works; settlement after expiry closes KEPT (paid,
// even if late) with the expiry still recorded; the promise history
// shows the expiry distinctly.
//
// Dates: the strip tests use fixed dates with an explicit todayISO
// (pure function). The DB tests compute dates from the real Dhaka
// today, so they stay valid whenever they run — a "past" promise is
// inserted directly (a promise locked when its date was still in the
// future, then time passed), never through the API, which rightly
// refuses past dates.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("promise_expiry_0170");

process.env.RECEIPT_HMAC_SECRET = "test-only-receipt-hmac-secret-for-expiry-tests-0170";
process.env.RETAILER_LINK_SECRET = "test-only-retailer-link-secret-for-expiry-tests-0170";

const { computeMoneyStrip } = await import("../lib/money-strip.ts");
const { isPromiseExpired, dhakaTodayISO } = await import("../lib/dates.ts");
const { prioritise } = await import("../lib/rules.ts");
const { isoWeekKey } = await import("../lib/rules.ts");

after(() => teardownTestSchema(schema, db));

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line
// endings, so a literal \n in a pin regex never matches.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const repo = (p: string) => readSrc(path.join(process.cwd(), p));

// --- date helpers (real Dhaka clock, so the tests stay valid) ---
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (base: string, n: number) => {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const TODAY = dhakaTodayISO();
const PAST = addDays(TODAY, -5);
const PAST_WEEK = addDays(TODAY, -2);
const FUTURE = addDays(TODAY, 5);

// --- strip fixtures (pure function, fixed dates) ---
type Inv = { id: number; shop_id: number; number: string; amount: number; due_date: string; status: string };
type Pay = { invoice_id: number | null; shop_id: number | null; amount: number; source: string; matched: number };
type Prom = { invoice_id: number; amount: number; promised_date: string; status: string };
const open = (id: number, shop: number, amount: number, due: string): Inv =>
  ({ id, shop_id: shop, number: `INV-${id}`, amount, due_date: due, status: "OPEN" });
const locked = (invoice: number, amount: number, date: string): Prom =>
  ({ invoice_id: invoice, amount, promised_date: date, status: "LOCKED" });

test("F-01: isPromiseExpired — only LOCKED + past date", () => {
  assert.equal(isPromiseExpired("LOCKED", "2026-12-03", "2026-12-08"), true);
  assert.equal(isPromiseExpired("LOCKED", "2026-12-08", "2026-12-08"), false, "today is not expired");
  assert.equal(isPromiseExpired("LOCKED", "2026-12-20", "2026-12-08"), false, "future is not expired");
  assert.equal(isPromiseExpired("KEPT", "2026-12-03", "2026-12-08"), false, "kept already closed");
  assert.equal(isPromiseExpired("BROKEN", "2026-12-03", "2026-12-08"), false, "broken already closed");
});

test("F-01: strip excludes an expired promise and attention reappears", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 10000, "2026-12-01")],
    [],
    [locked(1, 10000, "2026-12-03")],
    "2026-12-08"
  );
  assert.equal(strip.promised, 0, "an expired promise counts no promised money");
  assert.equal(strip.promisedEarliest, null);
  assert.equal(strip.attention, 1, "the overdue invoice is needing attention again — nobody is handling it");
  assert.equal(strip.overdue, 10000);
});

test("F-01: strip still counts a live promise and suppresses attention", () => {
  const strip = computeMoneyStrip(
    [open(1, 1, 10000, "2026-12-01")],
    [],
    [locked(1, 10000, "2026-12-10")],
    "2026-12-08"
  );
  assert.equal(strip.promised, 10000);
  assert.equal(strip.promisedEarliest, "2026-12-10");
  assert.equal(strip.attention, 0, "a live promise is being handled");
});

// --- DB fixture helpers ---
async function mkShop(phone: string, cap = 50000): Promise<number> {
  return await db.createShop("Expiry Test Store", phone, cap, 1);
}
async function mkInvoice(shopId: number, number: string, amount: number, due: string, status = "OPEN"): Promise<number> {
  return await db.createInvoice(shopId, number, amount, due);
}
async function insertPromise(invoiceId: number, amount: number, date: string, status = "LOCKED"): Promise<number> {
  return Number(
    (await db.getPool().query("INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES ($1, $2, $3, $4) RETURNING id", [invoiceId, amount, date, status])).rows[0].id
  );
}
async function promiseRow(id: number): Promise<{ status: string; expired_at: string }> {
  return (await db.getPool().query("SELECT status, expired_at FROM promises WHERE id = $1", [id])).rows[0] as unknown as {
    status: string;
    expired_at: string;
  };
}

test("F-01: expireOverduePromises — OPEN past-due expires, DISPUTED and future do not", async () => {
  const shop = await mkShop("01710000091");
  const invOpen = await mkInvoice(shop, "INV-EXP1", 10000, PAST);
  const invDisputed = await mkInvoice(shop, "INV-EXP2", 5000, PAST);
  await db.getPool().query("UPDATE invoices SET status = 'DISPUTED' WHERE id = $1", [invDisputed]);
  const invFuture = await mkInvoice(shop, "INV-EXP3", 8000, FUTURE);
  const pOpen = await insertPromise(invOpen, 10000, PAST);
  const pDisputed = await insertPromise(invDisputed, 5000, PAST);
  const pFuture = await insertPromise(invFuture, 8000, FUTURE);
  // Instalment plan row carrying the open promise (v0.14.0 shape).
  await db.getPool().query("INSERT INTO instalment_plans (invoice_id, plan_index, amount, due_date, status, promise_id) VALUES ($1, 1, $2, $3, 'LOCKED', $4)", [invOpen, 10000, PAST, pOpen]);

  const n = await db.expireOverduePromises(TODAY);
  assert.equal(n, 1, "exactly the one past-due OPEN promise expires");
  const open = await promiseRow(pOpen);
  assert.equal(open.status, "BROKEN", "expired counts as BROKEN");
  assert.notEqual(open.expired_at, "", "the expiry is recorded for the history");
  assert.equal((await promiseRow(pDisputed)).status, "LOCKED", "a disputed invoice's promise is frozen by the dispute, not broken by it");
  assert.equal((await promiseRow(pFuture)).status, "LOCKED", "a future promise is untouched");
  const plan = (await db.getPool().query("SELECT status FROM instalment_plans WHERE promise_id = $1", [pOpen])).rows[0] as unknown as { status: string };
  assert.equal(plan.status, "BROKEN", "the plan row follows its promise to BROKEN");
});

test("F-01: re-lock after expiry works (no duplicate block)", async () => {
  const shop = await mkShop("01710000092");
  const inv = await mkInvoice(shop, "INV-EXP4", 10000, PAST);
  const pid = await insertPromise(inv, 10000, PAST);
  await db.expireOverduePromises(TODAY);
  assert.equal((await promiseRow(pid)).status, "BROKEN");
  const res = await db.lockPromiseAtomic(inv, 5000, FUTURE);
  assert.equal(res.ok, true, "re-locking after expiry must succeed — the expired promise is not active");
});

test("F-01: settlement after expiry closes KEPT (paid, even if late) and keeps the expiry marker", async () => {
  const shop = await mkShop("01710000093");
  const inv = await mkInvoice(shop, "INV-EXP5", 10000, PAST);
  const pid = await insertPromise(inv, 10000, PAST);
  await db.expireOverduePromises(TODAY);
  assert.equal((await promiseRow(pid)).status, "BROKEN");
  await db.recordPayment(inv, 10000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.settleInvoice(inv);
  const after = await promiseRow(pid);
  assert.equal(after.status, "KEPT", "paid after the date is kept, even if late");
  assert.notEqual(after.expired_at, "", "the expiry stays recorded after settlement");
  const receipt = (await db.getPool().query("SELECT code FROM receipts WHERE promise_id = $1", [pid])).rows[0] as unknown as { code: string } | undefined;
  assert.ok(receipt?.code, "settlement mints the PromiseProof receipt for the late-kept promise");
});

test("F-01: settlement does NOT resurrect a manually BROKEN promise", async () => {
  const shop = await mkShop("01710000094");
  const inv = await mkInvoice(shop, "INV-EXP6", 10000, PAST);
  const pid = await insertPromise(inv, 10000, PAST, "BROKEN");
  await db.recordPayment(inv, 10000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.settleInvoice(inv);
  assert.equal((await promiseRow(pid)).status, "BROKEN", "a manually broken promise (no expiry marker) stays BROKEN on settle");
  const receipt = (await db.getPool().query("SELECT code FROM receipts WHERE promise_id = $1", [pid])).rows[0] as unknown as { code: string } | undefined;
  assert.equal(receipt, undefined, "no receipt for a manually broken promise");
});

test("F-01: cap sum excludes an expired promise even before the job runs (read-time filter)", async () => {
  const shop = await mkShop("01710000095");
  const inv = await mkInvoice(shop, "INV-EXP7", 10000, PAST_WEEK);
  await insertPromise(inv, 10000, PAST_WEEK);
  // No expireOverduePromises call here: the cap read itself must
  // already exclude the expired promise.
  assert.equal(await db.lockedTotalForShop(shop, PAST_WEEK), 0, "an expired promise consumes no weekly capacity");
});

test("F-01: expired promise counts as broken for queue trust (no +5 bonus)", () => {
  const base = { amount: 10000, dueDateISO: PAST, disputeOpen: false, paidOnTime: 0, totalPaid: 0 };
  const withExpired = prioritise([{ ...base, keptPromises: 0, totalPromises: 1 }], TODAY);
  const allKept = prioritise([{ ...base, keptPromises: 1, totalPromises: 1 }], TODAY);
  assert.ok(
    allKept[0].score - withExpired[0].score === 5,
    `a shop that kept all promises earns the +5 trust bonus; a shop with a broken (expired) promise does not (${allKept[0].score} vs ${withExpired[0].score})`
  );
  assert.match(allKept[0].reason, /kept 1 of 1 promises/, "the kept shop's reason names the trust record");
  assert.doesNotMatch(withExpired[0].reason, /kept 0 of 1 promises/, "no trust claim for the expired promise");
});

test("F-01: cap freed end-to-end in the same week (skipped on Mondays — no past day exists in the current week then)", async (t) => {
  // Monday of the current ISO week: the expired promise is dated
  // Monday (past, same week) and the new lock Thursday (future,
  // same week — or today itself on a Sunday, the only future-or-
  // today day left in that week). On a Monday there IS no past day
  // in the current week, so the scenario cannot arise — the week
  // boundary already frees last week's cap — and the test is
  // skipped honestly.
  const monday = addDays(TODAY, -((new Date(`${TODAY}T00:00:00Z`).getUTCDay() + 6) % 7));
  if (monday === TODAY) {
    t.skip("same-week cap scenario cannot arise on a Monday");
    return;
  }
  const thursday = addDays(monday, 3);
  const newDate = thursday >= TODAY ? thursday : TODAY;
  assert.equal(isoWeekKey(monday), isoWeekKey(newDate), "test dates must share one ISO week");
  const shop = await mkShop("01710000096");
  const invOld = await mkInvoice(shop, "INV-EXP8", 10000, monday);
  await insertPromise(invOld, 10000, monday);
  const invNew = await mkInvoice(shop, "INV-EXP9", 50000, newDate);
  // The expired ৳10,000 would leave only ৳40,000 of the ৳50,000 cap:
  // a ৳50,000 lock must be refused unless expiry freed it.
  const res = await db.lockPromiseAtomic(invNew, 50000, newDate);
  assert.equal(res.ok, true, "the expired promise freed the cap — the full-cap lock fits");
  assert.equal(res.lockedBefore, 0, "lockedBefore excludes the expired promise");
});

test("F-01: promise history shows the expiry distinctly (source pins)", () => {
  const page = repo("app/dashboard/promises/page.tsx");
  assert.match(page, /Expired — date passed, unpaid/, "the Promises page shows the expired label");
  assert.match(repo("lib/money-strip.ts"), /isPromiseExpired/, "the strip derives expiry");
  assert.match(repo("lib/db.ts"), /expireOverduePromisesTx/, "the persisted transition exists");
  assert.match(repo("instrumentation.ts"), /expireOverduePromises/, "expiry runs at server startup");
});
