// Live-test fixes (v0.23.8, 14 Dec): settlement overpayment refused at
// record time, exact-duplicate shop refused, today's snapshot refresh,
// invoice amount cap + plain errors, future delivery refused, plus
// source-level guards for the UI fixes (inline reject reason, ledger
// matched invoice, credit-note not-found, routes plural/validation,
// register inline reasons + signed-in redirect, sidebar business /
// partner links, retailer minted-for label).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { formatTaka } from "../lib/format.ts";
import { retailerError, retailerStrings } from "../lib/retailer-i18n.ts";
import { dhakaTodayISO } from "../lib/dates.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("live_test_0238");
const auth = await import("../lib/auth.ts");
const intel = await import("../lib/intelligence-db.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts");
const cashRoute = await import("../app/api/payments/cash/route.ts");
const rejectRoute = await import("../app/api/payments/cash/reject/route.ts");
const deliveryRoute = await import("../app/api/deliveries/confirm/route.ts");
after(() => teardownTestSchema(schema, db));

const bossId = await db.createUser("ltboss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const loginRes = await loginRoute.POST(new Request("http://localhost/api/auth/login", withCsrf({
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "ltboss", password: "bosspass1" }),
})));
assert.equal(loginRes.status, 200);
const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0];
const post = (url: string, body: unknown) => new Request(url, withCsrf({
  method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify(body),
}));
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("1: cash above the amount still owed is refused at record time, nothing pending", async () => {
  const shop = await db.createShop("LT Shop", "01710000301", 100000);
  const inv = await db.createInvoice(shop, "LT-300", 300, "2027-01-01");
  const res = await cashRoute.POST(post("http://localhost/api/payments/cash", { invoiceId: inv, amount: 9999 }));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /more than the ৳300 still owed/);
  assert.equal((await db.listPendingCashPayments()).filter((p: any) => p.invoiceId === inv).length, 0);
  // Exact balance still records, and reject removes it (inline-reason flow's API).
  const ok = await cashRoute.POST(post("http://localhost/api/payments/cash", { invoiceId: inv, amount: 300 }));
  assert.equal(ok.status, 200);
  const { paymentId } = await ok.json();
  const rej = await rejectRoute.POST(post("http://localhost/api/payments/cash/reject", { paymentId, reason: "wrong amount recorded" }));
  assert.equal(rej.status, 200);
  assert.equal((await db.listPendingCashPayments()).filter((p: any) => p.id === paymentId).length, 0);
  // Partial then overpay of the remainder is also refused.
  const inv2 = await db.createInvoice(shop, "LT-1000", 1000, "2027-01-01");
  const part = await db.recordCashPaymentAtomic(inv2, 400, "CASH", "CASH · recorded by ltboss", "lt-part-1");
  assert.ok(part.ok);
  assert.ok((await db.confirmCashPaymentAtomic(part.paymentId)).ok);
  const over = await db.recordCashPaymentAtomic(inv2, 601, "CASH", "CASH · recorded by ltboss", "lt-over-1");
  assert.equal(over.ok, false);
});

test("2: exact duplicate shop (same name + phone) refused; different name warns only", async () => {
  const a = await shopsRoute.POST(post("http://localhost/api/shops", { name: "Dup Store", phone: "01710000302", weeklyCap: 50000 }));
  assert.equal(a.status, 201);
  const b = await shopsRoute.POST(post("http://localhost/api/shops", { name: " dup  store ", phone: "+8801710000302", weeklyCap: 50000 }));
  assert.equal(b.status, 409);
  assert.match((await b.json()).error, /already have a shop/);
  const c = await shopsRoute.POST(post("http://localhost/api/shops", { name: "Other Store", phone: "01710000302", weeklyCap: 50000 }));
  assert.equal(c.status, 201);
});

test("3: refresh updates today's snapshot; default capture stays immutable", async () => {
  const pool = db.getPool();
  const dist = (await pool.query("INSERT INTO distributors(name) VALUES('LT Dist') RETURNING id")).rows[0].id;
  const shop = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('S',$1) RETURNING id", [dist])).rows[0].id;
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,distributor_id) VALUES($1,'LT-S1',6000,'2026-12-01',$2)", [shop, dist]);
  // Date read from the DB clock at capture time; retry once if Dhaka
  // midnight crosses mid-test (CI run at 23:58 Dhaka flaked on this).
  const dbToday = async () => (await pool.query("SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date::text AS d")).rows[0].d;
  let day = await dbToday();
  const s1: any = await intel.captureSnapshot(dist, day, "test");
  assert.equal(Number(s1.total_outstanding), 6000);
  await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,distributor_id) VALUES($1,'LT-S2',1650,'2026-12-01',$2)", [shop, dist]);
  const stale: any = await intel.captureSnapshot(dist, day, "test");
  assert.equal(Number(stale.total_outstanding), 6000, "default capture immutable");
  if ((await dbToday()) !== day) { day = await dbToday(); await intel.captureSnapshot(dist, day, "test"); }
  const fresh: any = await intel.captureSnapshot(dist, day, "test", { refresh: true });
  assert.equal(Number(fresh.total_outstanding), 7650, "refresh reconciles with live ledger");
  assert.ok(fresh.id);
});

test("8: huge and fractional invoice amounts get plain specific errors", async () => {
  const shop = await db.createShop("Cap Shop", "01710000303", 100000);
  const huge = await invoicesRoute.POST(post("http://localhost/api/invoices", { shopId: shop, number: "LT-HUGE", amount: 999999999, dueDate: "2027-01-01" }));
  assert.equal(huge.status, 400);
  assert.match((await huge.json()).error, /extra zeros/);
  const frac = await invoicesRoute.POST(post("http://localhost/api/invoices", { shopId: shop, number: "LT-FRAC", amount: 100.5, dueDate: "2027-01-01" }));
  assert.equal(frac.status, 400);
  assert.match((await frac.json()).error, /whole taka/);
  assert.equal(formatTaka(100.5), "৳101");
  assert.equal(formatTaka(Number.NaN), "৳0");
});

test("12: future delivery date refused; Bangla retailer errors translated", async () => {
  const res = await deliveryRoute.POST(post("http://localhost/api/deliveries/confirm", {
    promiseId: 1, deliveryDate: "2999-01-01", products: "rice", price: 100,
  }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /in the future/);
  const bn = retailerStrings("bn");
  assert.match(retailerError(bn, "Choose the invoice and give a reason."), /[\u0980-\u09FF]/);
  assert.doesNotMatch(retailerError(bn, "Choose the invoice and give a reason."), /Choose/);
});

test("UI guards: inline reject, ledger match, not-found, routes, register, nav, retailer label", () => {
  const settlement = src("app/SettlementBlocks.tsx");
  assert.doesNotMatch(settlement, /window\.prompt/);
  assert.match(settlement, /Why reject this pending cash/);
  assert.match(settlement, /still owed/);
  // v0.25.0: Retailers replaced the Ledger. An invoice-number search finds
  // the retailer (server-side, tenant-scoped); the profile lists the bill.
  const retailers = src("app/dashboard/retailers/page.tsx");
  assert.match(retailers, /number ILIKE '%' \|\| \$2 \|\| '%'/);
  assert.match(retailers, /hitShops\.has\(s\.id\)/);
  assert.match(src("app/AdjustmentsPanel.tsx"), /No invoice that can take a credit note matches/);
  const routes = src("app/RoutesPanel.tsx");
  assert.match(routes, /Move \{sel\.size\} shop\{sel\.size === 1/);
  assert.doesNotMatch(routes, /replace\(\/\[\^0-9\]\/g, ""\)/);
  const registerPage = src("app/register/page.tsx");
  assert.match(registerPage, /To continue:/);
  assert.match(registerPage, /api\/auth\/me/);
  const nav = src("lib/nav.ts");
  assert.match(nav, /\/dashboard\/business/);
  assert.match(nav, /\/dashboard\/partner/);
  assert.match(src("app/RetailerLinkPanel.tsx"), /Link made for/);
  assert.match(src("app/dashboard/ageing/page.tsx"), /swap the dates/);
  assert.match(src("app/ConfirmedCommitments.tsx"), /moved from/); // v0.27.2: confirmed list component
});
