// Tenant isolation, routes wave (v0.11.16, review P0): every
// remaining staff-visible route is scoped to the caller's
// distributor — lists return only the tenant's rows, single-record
// operations on another distributor's records answer 404 (the same
// as missing), and writes land in the caller's distributor. Uses a
// throwaway SQLite file so the real data/duemate.db is untouched.
// Fixtures mirror tests/tenant-isolation-01116.test.ts.
import { test, after } from "node:test";
// v0.26.0: bill links and SR visits now respect the contact window. These
// tests are about roles and tenant isolation, not the clock, so the window
// is opened all day (00:00–00:00 = no daily restriction); the window
// itself is pinned in tests/contact-rules-0260.test.ts.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "00:00";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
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
const { schema, db } = await setupTestSchema("tenant_isolation_01116_routes",{disposable:true});


const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts");
const shopRuleRoute = await import("../app/api/shops/rule/route.ts");
const disputesRoute = await import("../app/api/disputes/route.ts");
const disputesResolveRoute = await import("../app/api/disputes/resolve/route.ts");
const escalationsRoute = await import("../app/api/escalations/route.ts");
const escalationsAssignRoute = await import("../app/api/escalations/assign/route.ts");
const promisesCloseRoute = await import("../app/api/promises/close/route.ts");
const promisesDelayRoute = await import("../app/api/promises/delay/route.ts");
const deliveriesConfirmRoute = await import("../app/api/deliveries/confirm/route.ts");
const cashRoute = await import("../app/api/payments/cash/route.ts");
const cashUnreferencedRoute = await import("../app/api/payments/cash/unreferenced/route.ts");
const cashConfirmRoute = await import("../app/api/payments/cash/confirm/route.ts");
const trxNoteRoute = await import("../app/api/payments/bkash/trx-note/route.ts");
const bkashStatusRoute = await import("../app/api/payments/bkash/status/route.ts");
const bkashReconcileRoute = await import("../app/api/payments/bkash/reconcile/route.ts");
const simulateRoute = await import("../app/api/payments/simulate/route.ts");
const importConfirmRoute = await import("../app/api/import/confirm/route.ts");
const callsRoute = await import("../app/api/calls/route.ts");
const autoRecentRoute = await import("../app/api/calls/auto/recent/route.ts");
const usersRoute = await import("../app/api/users/route.ts");
const userIdRoute = await import("../app/api/users/[id]/route.ts");
const retailerLinksRoute = await import("../app/api/retailer/links/route.ts");
const outboundRoute = await import("../app/api/call/outbound/route.ts");
const respondRoute = await import("../app/api/call/respond/route.ts");
const tickRoute = await import("../app/api/calls/auto/tick/route.ts");
const autoCall = await import("../lib/auto-call.ts");

after(() => teardownTestSchema(schema, db));

await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["DueMate sample distributor"]);
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT DO NOTHING", ["Sample Distributor 2"]);
const shopA = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders", "01710000002", 50000, 1])).rows[0].id
);
const shopB = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders (Distributor 2)", "01710000002", 50000, 2])).rows[0].id
);
const shopS = await db.createShop("Sara Store", "01710000003", 50000, 1);
const invA = await db.createInvoice(shopA, "INV-221", 30000, D(0));
const invB = await db.createInvoice(shopB, "INV-225", 20000, D(2));
const invB2 = await db.createInvoice(shopB, "INV-226", 10000, D(2));
const invS = await db.createInvoice(shopS, "INV-227", 8000, D(8));
const invA2 = await db.createInvoice(shopA, "INV-228", 5000, D(0));
const invA3 = await db.createInvoice(shopA, "INV-229", 4000, D(0));
const promiseA = await db.createPromise(invA, 30000, D(0));
const promiseB = await db.createPromise(invB, 5000, D(2));
const promiseDelA = await db.createPromise(invA, 1000, D(0));
const promiseDelB = await db.createPromise(invB, 1000, D(2));
const promiseDelayA = await db.createPromise(invA2, 1000, D(0));
const escB = await db.createEscalation(invB, "distributor 2 case");
await db.recordCall(invA, shopA, "CA-d1-1", "completed", { source: "manual" });
await db.recordCall(invB, shopB, "CA-d2-1", "completed", { source: "manual" });

const bossD1 = await db.createUser("boss-d1", auth.hashPassword("bosspass1"), "admin", 1);
await db.setUserPassword(bossD1, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffD1 = await db.createUser("staff-d1", auth.hashPassword("staffpass1"), "staff", 1);
await db.setUserPassword(staffD1, auth.hashPassword("staffpass1"), new Date().toISOString());
const bossD2 = await db.createUser("boss-d2", auth.hashPassword("boss2pass1"), "admin", 2);
await db.setUserPassword(bossD2, auth.hashPassword("boss2pass1"), new Date().toISOString());
const staffD2 = await db.createUser("staff-d2", auth.hashPassword("staffpass2"), "staff", 2);
await db.setUserPassword(staffD2, auth.hashPassword("staffpass2"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function loginAs(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  assert.equal(res.status, 200, `fixture login as ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie as string;
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

async function getJson(
  handler: (req: Request) => Promise<Response>,
  url: string,
  cookie: string
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await handler(reqWithCookie(url, cookie, { method: "GET" }));
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, body };
}

async function postJson(
  handler: (req: Request) => Promise<Response>,
  url: string,
  cookie: string,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await handler(
    reqWithCookie(url, cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
  const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, body: parsed };
}

test("shops GET: each distributor lists only their own shops", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const r1 = await shopsRoute.GET(reqWithCookie("http://localhost/api/shops", d1));
  assert.equal(r1.status, 200);
  const shops1 = (await r1.json()) as { id: number; name: string }[];
  assert.deepEqual(shops1.map((s) => s.id).sort(), [shopA, shopS].sort());
  assert.ok(!shops1.some((s) => s.name.includes("Distributor 2")));

  const d2 = await loginAs("staff-d2", "staffpass2");
  const r2 = await shopsRoute.GET(reqWithCookie("http://localhost/api/shops", d2));
  assert.deepEqual(((await r2.json()) as { id: number }[]).map((s) => s.id), [shopB]);
});

test("shops POST: a new shop lands in the caller's distributor", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const { res, body } = await postJson(shopsRoute.POST, "http://localhost/api/shops", d1, {
    name: "New Shop D1",
    phone: "01710000009",
    weeklyCap: 10000,
  });
  assert.equal(res.status, 201);
  const created = (await db.listShops()).find((s) => s.id === (body.id as number));
  assert.equal(created?.distributor_id, 1);
  assert.deepEqual((await db.listShops(2)).map((s) => s.id), [shopB], "distributor 2 gained no shop");
});

test("invoices GET: each distributor lists only their own invoices", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const r1 = await invoicesRoute.GET(reqWithCookie("http://localhost/api/invoices", d1));
  assert.deepEqual(
    ((await r1.json()) as { id: number }[]).map((i) => i.id).sort(),
    [invA, invS, invA2, invA3].sort()
  );
  const d2 = await loginAs("staff-d2", "staffpass2");
  const r2 = await invoicesRoute.GET(reqWithCookie("http://localhost/api/invoices", d2));
  assert.deepEqual(
    ((await r2.json()) as { id: number }[]).map((i) => i.id).sort(),
    [invB, invB2].sort()
  );
});

test("invoices POST: another distributor's shop is 404, own shop works", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await postJson(invoicesRoute.POST, "http://localhost/api/invoices", d1, {
    shopId: shopB, number: "INV-900", amount: 1000, dueDate: D(8),
  });
  assert.equal(cross.res.status, 404);
  assert.equal((await db.listInvoices()).some((i) => i.number === "INV-900"), false);
  const ok = await postJson(invoicesRoute.POST, "http://localhost/api/invoices", d1, {
    shopId: shopA, number: "INV-901", amount: 1000, dueDate: D(8),
  });
  assert.equal(ok.res.status, 201);
});

test("shops/rule: another distributor's shop is 404 on GET and POST", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const getCross = await getJson(shopRuleRoute.GET, `http://localhost/api/shops/rule?shopId=${shopB}`, d1);
  assert.equal(getCross.res.status, 404);
  const postCross = await postJson(shopRuleRoute.POST, "http://localhost/api/shops/rule", d1, {
    shopId: shopB, shiftPerLateDay: 2, maxShiftDays: 5,
  });
  assert.equal(postCross.res.status, 404);
  const own = await getJson(shopRuleRoute.GET, `http://localhost/api/shops/rule?shopId=${shopA}`, d1);
  assert.equal(own.res.status, 200);
});

test("disputes POST + resolve: cross-tenant invoice is 404, own works", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await postJson(disputesRoute.POST, "http://localhost/api/disputes", d1, {
    invoiceId: invB, reason: "wrong charge", category: "WRONG_CHARGE",
  });
  assert.equal(cross.res.status, 404);
  assert.equal((await db.listInvoices()).find((i) => i.id === invB)?.status, "OPEN");

  const own = await postJson(disputesRoute.POST, "http://localhost/api/disputes", d1, {
    invoiceId: invA3, reason: "damaged cartons", category: "OTHER",
  });
  assert.equal(own.res.status, 201);
  const d2 = await loginAs("staff-d2", "staffpass2");
  const crossResolve = await postJson(disputesResolveRoute.POST, "http://localhost/api/disputes/resolve", d2, {
    invoiceId: invA3,
  });
  assert.equal(crossResolve.res.status, 404, "distributor 2 cannot resolve distributor 1's dispute");
  // v0.24.0: deciding a dispute needs the owner or an accountant.
  const staffResolve = await postJson(disputesResolveRoute.POST, "http://localhost/api/disputes/resolve", d1, {
    invoiceId: invA3, note: "agreed to replace",
  });
  assert.equal(staffResolve.res.status, 403, "a staff account cannot decide a dispute");
  const boss1 = await loginAs("boss-d1", "bosspass1");
  const ownResolve = await postJson(disputesResolveRoute.POST, "http://localhost/api/disputes/resolve", boss1, {
    invoiceId: invA3, outcome: "upheld", note: "agreed to replace the cartons",
  });
  assert.equal(ownResolve.res.status, 200);
  assert.equal((await db.listInvoices()).find((i) => i.id === invA3)?.status, "OPEN");
});

test("escalations POST: cross-tenant invoice 404, cross-tenant assignee 400, own works", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await postJson(escalationsRoute.POST, "http://localhost/api/escalations", d1, {
    invoiceId: invB, summary: "needs a person",
  });
  assert.equal(cross.res.status, 404);
  const crossAssignee = await postJson(escalationsRoute.POST, "http://localhost/api/escalations", d1, {
    invoiceId: invS, summary: "needs a person", assignee: "staff-d2",
  });
  assert.equal(crossAssignee.res.status, 400);
  const ok = await postJson(escalationsRoute.POST, "http://localhost/api/escalations", d1, {
    invoiceId: invS, summary: "needs a person", assignee: "staff-d1",
  });
  assert.equal(ok.res.status, 201);
  assert.equal(ok.body.assignee, "staff-d1");
});

test("escalations assign: cross-tenant escalation 404, cross-tenant assignee 400", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await postJson(escalationsAssignRoute.POST, "http://localhost/api/escalations/assign", d1, {
    escalationId: escB, assignee: "staff-d1",
  });
  assert.equal(cross.res.status, 404);
  const d2 = await loginAs("staff-d2", "staffpass2");
  const crossAssignee = await postJson(escalationsAssignRoute.POST, "http://localhost/api/escalations/assign", d2, {
    escalationId: escB, assignee: "staff-d1",
  });
  assert.equal(crossAssignee.res.status, 400);
  const ok = await postJson(escalationsAssignRoute.POST, "http://localhost/api/escalations/assign", d2, {
    escalationId: escB, assignee: "staff-d2",
  });
  assert.equal(ok.res.status, 200);
});

test("promises close + delay + deliveries confirm: cross-tenant promise is 404", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const closeCross = await postJson(promisesCloseRoute.POST, "http://localhost/api/promises/close", d1, {
    promiseId: promiseB, outcome: "KEPT",
  });
  assert.equal(closeCross.res.status, 404);
  assert.equal((await db.listPromises()).find((p) => p.id === promiseB)?.status, "LOCKED");

  const delayCross = await postJson(promisesDelayRoute.POST, "http://localhost/api/promises/delay", d1, {
    promiseId: promiseDelB, deliveryId: 1,
  });
  assert.equal(delayCross.res.status, 404);

  const delCross = await postJson(deliveriesConfirmRoute.POST, "http://localhost/api/deliveries/confirm", d1, {
    promiseId: promiseDelB, deliveryDate: _today, products: "rice", price: 1000,
  });
  assert.equal(delCross.res.status, 404);

  const delOwn = await postJson(deliveriesConfirmRoute.POST, "http://localhost/api/deliveries/confirm", d1, {
    promiseId: promiseDelA, deliveryDate: _today, expectedDeliveryDate: _today,
    products: "rice", price: 1000,
  });
  assert.equal(delOwn.res.status, 201);

  const deliveryId = await db.recordDelivery(promiseDelayA, D(1), "rice", 1000, "", D(0));
  const delayOwn = await postJson(promisesDelayRoute.POST, "http://localhost/api/promises/delay", d1, {
    promiseId: promiseDelayA, deliveryId,
  });
  assert.equal(delayOwn.res.status, 200);

  // v0.28.0: kept needs verified money, so the fixture has it (own bill:
  // later tests still collect on invA).
  const invPaid = await db.createInvoice(shopA, "INV-TA-PAID", 5000, D(0)), promisePaid = await db.createPromise(invPaid, 5000, D(0));
  await db.recordPayment(invPaid, 5000, "CASH", "verified fixture cash", true);
  const closeOwn = await postJson(promisesCloseRoute.POST, "http://localhost/api/promises/close", d1, {
    promiseId: promisePaid, outcome: "KEPT",
  });
  assert.equal(closeOwn.res.status, 200);
  assert.ok(typeof closeOwn.body.receiptCode === "string");
});

test("payments cash + unreferenced + trx-note: cross-tenant is 404, own works", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const before = (await db.listPayments(2)).length;
  const cashCross = await postJson(cashRoute.POST, "http://localhost/api/payments/cash", d1, {
    invoiceId: invB, amount: 1000, idempotencyKey: "tenant-x-1",
  });
  assert.equal(cashCross.res.status, 404);
  assert.equal((await db.listPayments(2)).length, before);
  const cashOwn = await postJson(cashRoute.POST, "http://localhost/api/payments/cash", d1, {
    invoiceId: invA, amount: 1000, idempotencyKey: "tenant-o-1",
  });
  assert.equal(cashOwn.res.status, 200);
  assert.equal(cashOwn.body.recordedBy, "staff-d1");

  const unrefCross = await postJson(cashUnreferencedRoute.POST, "http://localhost/api/payments/cash/unreferenced", d1, {
    shopId: shopB, amount: 500, idempotencyKey: "tenant-x-2",
  });
  assert.equal(unrefCross.res.status, 404);
  const unrefOwn = await postJson(cashUnreferencedRoute.POST, "http://localhost/api/payments/cash/unreferenced", d1, {
    shopId: shopA, amount: 500, idempotencyKey: "tenant-o-2",
  });
  assert.equal(unrefOwn.res.status, 200);

  const noteCross = await postJson(trxNoteRoute.POST, "http://localhost/api/payments/bkash/trx-note", d1, {
    invoiceId: invB, trxNumber: "TRX999",
  });
  assert.equal(noteCross.res.status, 404);
  const noteOwn = await postJson(trxNoteRoute.POST, "http://localhost/api/payments/bkash/trx-note", d1, {
    invoiceId: invA, trxNumber: "TRX111",
  });
  assert.equal(noteOwn.res.status, 200);
});

test("payments simulate: cross-tenant invoice is 404 and stays OPEN", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await postJson(simulateRoute.POST, "http://localhost/api/payments/simulate", d1, {
    invoiceId: invB, mode: "correct",
  });
  assert.equal(cross.res.status, 404);
  assert.equal((await db.listInvoices()).find((i) => i.id === invB)?.status, "OPEN");
  const own = await postJson(simulateRoute.POST, "http://localhost/api/payments/simulate", d1, {
    invoiceId: invA2, mode: "correct",
  });
  assert.equal(own.res.status, 200);
  assert.equal(own.body.outcome, "simulated_match");
  assert.equal(await db.paidTotalForInvoice(invA2),0);
});

test("cash confirm + bkash status + reconcile: cross-tenant rows are 404", async () => {
  const payB = await db.recordCashPaymentAtomic(invB, 2000, "CASH", "CASH · recorded by staff-d2", "tenant-c-1");
  assert.equal(payB.ok, true);
  const attemptB = await db.createPaymentAttempt(invB, 3000);
  const d1 = await loginAs("staff-d1", "staffpass1");
  const admin1 = await loginAs("boss-d1", "bosspass1");
  const confirmCross = await postJson(cashConfirmRoute.POST, "http://localhost/api/payments/cash/confirm", admin1, {
    paymentId: payB.paymentId,
  });
  // This route's established not-found signal is 409 "payment not
  // found" (not 404): a foreign payment answers exactly like a
  // missing one, so the two stay indistinguishable.
  assert.equal(confirmCross.res.status, 409);
  assert.equal(confirmCross.body.error, "payment not found");
  const statusCross = await getJson(
    bkashStatusRoute.GET,
    `http://localhost/api/payments/bkash/status?attemptId=${attemptB.id}`,
    d1
  );
  assert.equal(statusCross.res.status, 404);
  const reverifyCross = await postJson(bkashReconcileRoute.POST, "http://localhost/api/payments/bkash/reconcile", admin1, {
    action: "reverify", attemptId: attemptB.id,
  });
  assert.equal(reverifyCross.res.status, 404, "tenant check precedes the status check");
  const admin2 = await loginAs("boss-d2", "boss2pass1");
  const confirmOwn = await postJson(cashConfirmRoute.POST, "http://localhost/api/payments/cash/confirm", admin2, {
    paymentId: payB.paymentId,
  });
  assert.equal(confirmOwn.res.status, 200);
  const statusOwn = await getJson(
    bkashStatusRoute.GET,
    `http://localhost/api/payments/bkash/status?attemptId=${attemptB.id}`,
    await loginAs("staff-d2", "staffpass2")
  );
  assert.equal(statusOwn.res.status, 200);
});

test("calls log + auto recent: no other distributor's calls, queue or skips", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const callsCross = await getJson(callsRoute.GET, `http://localhost/api/calls?invoiceId=${invB}`, d1);
  assert.equal(callsCross.res.status, 404);
  const callsOwn = await getJson(callsRoute.GET, `http://localhost/api/calls?invoiceId=${invA}`, d1);
  assert.equal(callsOwn.res.status, 200);
  assert.equal((callsOwn.body.calls as unknown[]).length, 1);

  const recent1 = await autoRecentRoute.GET(reqWithCookie("http://localhost/api/calls/auto/recent", d1));
  assert.equal(recent1.status, 200);
  const body1 = (await recent1.json()) as {
    queue: { invoiceId: number; number: string }[];
    skipped: { invoiceId: number; number: string }[];
    recent: { invoiceNumber: string }[];
  };
  assert.ok(body1.skipped.some((s) => s.invoiceId === invA), "own invoice is in the skipped list");
  assert.ok(!body1.skipped.some((s) => s.invoiceId === invB || s.invoiceId === invB2), "no distributor-2 invoice in skipped");
  assert.ok(!body1.queue.some((q) => q.invoiceId === invB), "no distributor-2 invoice in the queue");
  assert.deepEqual(body1.recent.map((c) => c.invoiceNumber), ["INV-221"]);

  const d2 = await loginAs("staff-d2", "staffpass2");
  const recent2 = await autoRecentRoute.GET(reqWithCookie("http://localhost/api/calls/auto/recent", d2));
  const body2 = (await recent2.json()) as { recent: { invoiceNumber: string }[] };
  assert.deepEqual(body2.recent.map((c) => c.invoiceNumber), ["INV-225"]);
});

test("users: an admin lists, creates and disables only their own distributor's accounts", async () => {
  const admin1 = await loginAs("boss-d1", "bosspass1");
  const list1 = await getJson(usersRoute.GET, "http://localhost/api/users", admin1);
  assert.equal(list1.res.status, 200);
  assert.deepEqual(
    ((list1.body.users as { username: string }[]).map((u) => u.username).sort()),
    ["boss-d1", "staff-d1"].sort()
  );
  const admin2 = await loginAs("boss-d2", "boss2pass1");
  const list2 = await getJson(usersRoute.GET, "http://localhost/api/users", admin2);
  assert.deepEqual(
    ((list2.body.users as { username: string }[]).map((u) => u.username).sort()),
    ["boss-d2", "staff-d2"].sort()
  );
  const created = await postJson(usersRoute.POST, "http://localhost/api/users", admin1, {
    username: "new-d1", password: "newpass11", role: "staff",
  });
  assert.equal(created.res.status, 201);
  assert.equal((await db.getUserByUsername("new-d1"))?.distributor_id, 1);
  const crossPatch = await userIdRoute.PATCH(
    reqWithCookie(`http://localhost/api/users/${staffD2}`, admin1, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: String(staffD2) }) }
  );
  assert.equal(crossPatch.status, 404);
  assert.equal((await db.getUserById(staffD2))?.active, 1);
  const ownPatch = await userIdRoute.PATCH(
    reqWithCookie(`http://localhost/api/users/${staffD1}`, admin1, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: String(staffD1) }) }
  );
  assert.equal(ownPatch.status, 200);
  // Re-enable so later tests (and the live smoke) can still sign in.
  const reenable = await userIdRoute.PATCH(
    reqWithCookie(`http://localhost/api/users/${staffD1}`, admin1, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: true }),
    }),
    { params: Promise.resolve({ id: String(staffD1) }) }
  );
  assert.equal(reenable.status, 200);
});

test("retailer links: minting a link for another distributor's shop is 404", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await postJson(retailerLinksRoute.POST, "http://localhost/api/retailer/links", d1, {
    shopId: shopB,
  });
  assert.equal(cross.res.status, 404);
  // shopA is under an open dispute + human-review hold by this point
  // in the file, and the central collection policy now blocks link
  // minting around those holds — so the own-tenant mint uses a clean
  // shop. The tenant assertion (own 200, cross 404) is unchanged.
  const cleanShop = await db.createShop("Clean Link Store", "01710000044", 50000, 1);
  const own = await postJson(retailerLinksRoute.POST, "http://localhost/api/retailer/links", d1, {
    shopId: cleanShop,
  });
  assert.equal(own.res.status, 200);
  assert.equal(own.body.shopName, "Clean Link Store");
});

test("call outbound + respond: cross-tenant invoice is 404 before any gate or model", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const outCross = await postJson(outboundRoute.POST, "http://localhost/api/call/outbound", d1, {
    invoiceId: invB,
  });
  assert.equal(outCross.res.status, 404);
  const respondCross = await postJson(respondRoute.POST, "http://localhost/api/call/respond", d1, {
    invoiceId: invB, history: [],
  });
  assert.equal(respondCross.res.status, 404);
});

// v0.21.1 (migration 0013): invoice numbers are unique PER WORKSPACE. The
// old pin expected another distributor's number to be skipped — that refusal
// leaked which numbers the other tenant used. Now the caller gets its own
// INV-225 and the foreign invoice is still never touched.
test("import confirm: rows land in the caller's distributor; a foreign invoice number is neither refused nor overwritten", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const { res, body } = await postJson(importConfirmRoute.POST, "http://localhost/api/import/confirm", d1, {
    rows: [
      { shopName: "Karim Traders", number: "INV-225", amount: 9999, dueDate: D(8) },
      { shopName: "Brand New Shop", number: "INV-910", amount: 7000, dueDate: D(8) },
      { shopName: "Karim Traders", number: "INV-911", amount: 3000, dueDate: D(8) },
    ],
  });
  assert.equal(res.status, 200);
  assert.equal(body.created, 3);
  assert.deepEqual(body.skipped, []);
  const newShop = (await db.listShops(1)).find((s) => s.name === "Brand New Shop");
  assert.ok(newShop, "the new shop was created in distributor 1");
  assert.equal((await db.listShops(2)).some((s) => s.name === "Brand New Shop"), false);
  assert.equal(
    (await db.listInvoices(1)).find((i) => i.number === "INV-911")?.shop_id,
    shopA,
    "the shared shop name matched the caller's own shop, not the other distributor's"
  );
  assert.equal((await db.listInvoices(2)).find((i) => i.number === "INV-225")?.amount, 20000, "the foreign invoice was not overwritten");
  assert.equal((await db.listInvoices(1)).find((i) => i.number === "INV-225")?.amount, 9999, "the caller got its own INV-225");
});

test("import OCR + TwiML: shop matching is tenant-scoped and the lock gets the transcript (source pins)", () => {
  const ocr = readFileSync(path.join(process.cwd(), "app", "api", "import", "ocr", "route.ts"), "utf8");
  assert.match(ocr, /listShops\(session\.distributorId\)/, "OCR matches shop names only inside the caller's distributor");
  const twiml = readFileSync(path.join(process.cwd(), "app", "api", "call", "twiml", "route.ts"), "utf8");
  assert.match(
    twiml,
    /lockAgreedPromise\(invoiceId, turn\.action\.date, turn\.action\.amount, \[/,
    "the lock call passes the transcript"
  );
  assert.match(twiml, /\{ role: "user" as const, content: speech \}/, "the transcript carries the retailer's speech");
  assert.match(twiml, /\{ role: "assistant" as const, content: turn\.reply \}/, "the transcript carries the assistant reply");
});

test("auto-call tick: a staff trigger dials and reports only their own distributor", async () => {
  // Batch 2, v0.13.0 (audit J-P0-04): a staff tick with no provider
  // no longer runs or reports attempts — so this scoping test now
  // configures a provider and stubs the Twilio fetch (no network),
  // with a distinct SID per dial. The attempts list is still exactly
  // what must not leak across distributors.
  process.env.TWILIO_ACCOUNT_SID = "AC-test";
  process.env.TWILIO_AUTH_TOKEN = "tok-test";
  process.env.TWILIO_PHONE_NUMBER = "+15551234567";
  const realFetch = globalThis.fetch;
  let dialCount = 0;
  globalThis.fetch = (async () => {
    dialCount++;
    return new Response(JSON.stringify({ sid: `CA-tenant-${dialCount}`, status: "queued" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
  // Overdue, callable invoices in both distributors (2 days past
  // due, permission granted).
  const todayISO = autoCall.dhakaDate(new Date());
  const [y, m, d] = todayISO.split("-").map(Number);
  const twoDaysAgo = new Date(Date.UTC(y, m - 1, d - 2)).toISOString().slice(0, 10);
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 5 });
  // v0.11.17: settings are per-distributor, so both distributors must be enabled for the D2 and global ticks below.
  await db.saveAutoCallSettings({ enabled: true, windowStart: "00:00", windowEnd: "23:59", daysOverdue: 1, maxPerDay: 5 }, 2);
  const dueA = await db.createInvoice(shopA, "INV-920", 6000, twoDaysAgo);
  const dueB = await db.createInvoice(shopB, "INV-921", 6000, twoDaysAgo);
  await db.setPermission(shopA, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent
  await db.setPermission(shopB, true, { capturedBy: "retailer", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent

  const d1 = await loginAs("staff-d1", "staffpass1");
  const staffTick = await tickRoute.POST(reqWithCookie("http://localhost/api/calls/auto/tick", d1, { method: "POST" }));
  assert.equal(staffTick.status, 200);
  const staffBody = (await staffTick.json()) as { attempts: { invoiceNumber: string }[] };
  assert.deepEqual(staffBody.attempts.map((a) => a.invoiceNumber), ["INV-920"]);

  const d2Run = await autoCall.runAutoCallTick(new Date(), undefined, 2);
  assert.deepEqual(d2Run.attempts.map((a) => a.invoiceNumber), ["INV-921"]);
  const globalRun = await autoCall.runAutoCallTick(new Date());
  assert.deepEqual(globalRun.attempts.map((a) => a.invoiceNumber).sort(), ["INV-920", "INV-921"]);
  await db.saveAutoCallSettings({ enabled: false });
    await db.saveAutoCallSettings({ enabled: false }, 2);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;
  }
});

test("db: pending cash + trx notes + users scope to one distributor", async () => {
  assert.deepEqual((await db.listUsers(1)).map((u) => u.username).sort(), ["boss-d1", "new-d1", "staff-d1"].sort());
  assert.deepEqual((await db.listUsers(2)).map((u) => u.username).sort(), ["boss-d2", "staff-d2"].sort());
  assert.ok((await db.listPendingCashPayments(1)).every((p) => p.shopName !== "Karim Traders (Distributor 2)"));
  const d2Invoices = await db.listInvoices(2);
  assert.ok((await db.listPendingCashPayments(2)).every((p) => p.invoiceId === null || d2Invoices.some((i) => i.id === p.invoiceId)));
  assert.ok((await db.listBkashTrxNotes(1)).every((n) => n.invoiceNumber !== "INV-225"));
});
