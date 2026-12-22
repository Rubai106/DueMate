// v0.22.0 — roles, routes and the SR field workspace; ageing; export.
// An SR sees and acts on only the shops on their routes; field notes are
// staff-entered and never become payments or retailer commitments; SR cash
// is pending until the owner confirms; ageing is by due date with disputed
// balances separate; export keeps every component in its own column.
import { test, after } from "node:test";
// v0.26.0: bill links and SR visits now respect the contact window. These
// tests are about roles and tenant isolation, not the clock, so the window
// is opened all day (00:00–00:00 = no daily restriction); the window
// itself is pinned in tests/contact-rules-0260.test.ts.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "00:00";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("rolesroutes");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const routesRoute = await import("../app/api/routes/route.ts");
const routeIdRoute = await import("../app/api/routes/[id]/route.ts");
const assignRoute = await import("../app/api/routes/assign/route.ts");
const srTasks = await import("../app/api/sr/tasks/route.ts");
const srVisits = await import("../app/api/sr/visits/route.ts");
const srCash = await import("../app/api/sr/cash/route.ts");
const visitsRoute = await import("../app/api/visits/route.ts");
const reviewRoute = await import("../app/api/visits/[id]/review/route.ts");
const ageingRoute = await import("../app/api/ageing/route.ts");
const exportRoute = await import("../app/api/export/ledger/route.ts");
const limitRoute = await import("../app/api/shops/[id]/credit-limit/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts").catch(() => null);
const usersRoute = await import("../app/api/users/route.ts");

const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};
const req = (url: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  new Request(url, withCsrf({ method, headers: { cookie, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

async function user(username: string, role: string, distributorId: number) {
  const id = (await pool.query(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,$4,now()) RETURNING id",
    [username, hashPassword("pass-" + username), role, distributorId]
  )).rows[0].id as number;
  const r = await loginRoute.POST(req("http://localhost/api/auth/login", "", { username, password: "pass-" + username }));
  assert.equal(r.status, 200, `login ${username}`);
  return { id, cookie: cookieOf(r) };
}

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('Route Traders') RETURNING id")).rows[0].id as number;
const D2 = (await pool.query("INSERT INTO distributors(name) VALUES('Other Route Traders') RETURNING id")).rows[0].id as number;
const owner = await user("rt-owner", "admin", D1);
const accountant = await user("rt-accountant", "accountant", D1);
const staff = await user("rt-staff", "staff", D1);
const srA = await user("rt-sr-a", "sr", D1);
const srB = await user("rt-sr-b", "sr", D1);
const otherOwner = await user("rt-other-owner", "admin", D2);
const otherSr = await user("rt-other-sr", "sr", D2);
const mkShop = async (name: string, d = D1) => (await pool.query("INSERT INTO shops(name,distributor_id) VALUES($1,$2) RETURNING id", [name, d])).rows[0].id as number;
const shopA1 = await mkShop("Mirpur Store");
const shopA2 = await mkShop("Pallabi Store");
const shopB1 = await mkShop("Uttara Store");
const shopNone = await mkShop("Unrouted Store");
const shopOther = await mkShop("Other Workspace Store", D2);
const inv = async (shop: number, number: string, amount: number, dueOffsetDays: number) =>
  (await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,$2,$3,(now() AT TIME ZONE 'Asia/Dhaka')::date + $4::int) RETURNING id", [shop, number, amount, dueOffsetDays])).rows[0].id as number;
const iNotDue = await inv(shopA1, "R-1", 1000, 3);
const i5 = await inv(shopA1, "R-2", 2000, -5);
const i10 = await inv(shopA2, "R-3", 3000, -10);
const i20 = await inv(shopB1, "R-4", 4000, -20);
const i45 = await inv(shopNone, "R-5", 5000, -45);
const iDisputed = await inv(shopB1, "R-6", 6000, -40);
await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [iDisputed]);
const iOther = await inv(shopOther, "R-1", 9999, -5);

let routeA = 0, routeB = 0;

test("owner creates routes; only SR accounts of the same workspace can be assigned; names unique", async () => {
  let r = await routesRoute.POST(req("http://localhost/api/routes", owner.cookie, { name: "Mirpur", srUserId: srA.id }));
  assert.equal(r.status, 201); routeA = (await r.json()).id;
  r = await routesRoute.POST(req("http://localhost/api/routes", owner.cookie, { name: "Uttara", srUserId: srB.id }));
  assert.equal(r.status, 201); routeB = (await r.json()).id;
  r = await routesRoute.POST(req("http://localhost/api/routes", owner.cookie, { name: "Mirpur" }));
  assert.equal(r.status, 409);
  r = await routesRoute.POST(req("http://localhost/api/routes", owner.cookie, { name: "X", srUserId: staff.id }));
  assert.equal(r.status, 400, "a staff account is not an SR");
  r = await routesRoute.POST(req("http://localhost/api/routes", owner.cookie, { name: "Y", srUserId: otherSr.id }));
  assert.equal(r.status, 404, "an SR from another workspace is not found");
  r = await routesRoute.POST(req("http://localhost/api/routes", accountant.cookie, { name: "Z" }));
  assert.equal(r.status, 403, "only the owner manages routes");
  r = await routeIdRoute.PATCH(req(`http://localhost/api/routes/${routeA}`, otherOwner.cookie, { name: "stolen" }, "PATCH"), ctx(routeA));
  assert.equal(r.status, 404, "another workspace cannot edit the route");
  // Assign shops; a foreign shop id is silently not moved and reported.
  r = await assignRoute.POST(req("http://localhost/api/routes/assign", owner.cookie, { routeId: routeA, shopIds: [shopA1, shopA2, shopOther] }));
  assert.deepEqual(await r.json(), { moved: 2, notFound: 1 });
  r = await assignRoute.POST(req("http://localhost/api/routes/assign", owner.cookie, { routeId: routeB, shopIds: [shopB1] }));
  assert.equal((await r.json()).moved, 1);
  assert.equal((await pool.query("SELECT route_id FROM shops WHERE id=$1", [shopOther])).rows[0].route_id, null);
  r = await assignRoute.POST(req("http://localhost/api/routes/assign", otherOwner.cookie, { routeId: routeA, shopIds: [shopOther] }));
  assert.equal(r.status, 404, "cannot attach to another workspace's route");
});

test("the database refuses a cross-workspace route or a non-SR route owner even without the API", async () => {
  await assert.rejects(pool.query("UPDATE shops SET route_id=$1 WHERE id=$2", [routeA, shopOther]));
  await assert.rejects(pool.query("UPDATE routes SET sr_user_id=$1 WHERE id=$2", [staff.id, routeA]));
});

test("an SR sees only their routes' shops; other routes, unrouted shops and other workspaces are invisible", async () => {
  const a = await (await srTasks.GET(req("http://localhost/api/sr/tasks", srA.cookie))).json();
  assert.deepEqual(new Set(a.invoices.map((x: { id: number }) => x.id)), new Set([iNotDue, i5, i10]));
  assert.equal(a.invoices[0].id, i10, "most overdue first");
  const b = await (await srTasks.GET(req("http://localhost/api/sr/tasks", srB.cookie))).json();
  assert.deepEqual(new Set(b.invoices.map((x: { id: number }) => x.id)), new Set([i20, iDisputed]));
  const o = await (await srTasks.GET(req("http://localhost/api/sr/tasks", otherSr.cookie))).json();
  assert.equal(o.invoices.length, 0);
  assert.match(o.note, /No route/);
  assert.equal((await srTasks.GET(req("http://localhost/api/sr/tasks", staff.cookie))).status, 403, "non-SR refused in the SR API");
});

test("an SR cannot use the staff API (dashboard, ledger, ageing, export, adjustments, payments)", async () => {
  for (const [mod, url] of [[ageingRoute, "/api/ageing"], [exportRoute, "/api/export/ledger"], [visitsRoute, "/api/visits"], [routesRoute, "/api/routes"]] as const) {
    const r = await (mod as { GET: (r: Request) => Promise<Response> }).GET(req("http://localhost" + url, srA.cookie));
    assert.equal(r.status, 403, url);
  }
  if (invoicesRoute && "GET" in invoicesRoute) {
    const r = await (invoicesRoute as { GET: (r: Request) => Promise<Response> }).GET(req("http://localhost/api/invoices", srA.cookie));
    assert.equal(r.status, 403);
  }
});

test("an SR records visits only on their shops; a proposed date is staff-entered and changes no balance", async () => {
  const before = (await pool.query("SELECT balance_version FROM invoices WHERE id=$1", [i5])).rows[0].balance_version;
  let r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopA1, invoiceId: i5, outcome: "proposed_date", proposedAmount: 1500, proposedDate: dhakaTodayISO(), note: "said today" })); // v0.28.0 (F17): the fixed date had passed; a proposed date cannot be in the past
  assert.equal(r.status, 201);
  assert.equal((await r.json()).reviewNeeded, true);
  r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopA1, outcome: "proposed_date" }));
  assert.equal(r.status, 400, "a proposed date needs amount and date");
  r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopB1, outcome: "refused" }));
  assert.equal(r.status, 404, "another SR's shop");
  r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopOther, outcome: "refused" }));
  assert.equal(r.status, 404, "another workspace's shop");
  r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopA1, invoiceId: i20, outcome: "disputed" }));
  assert.equal(r.status, 404, "an invoice of a different shop cannot be attached");
  r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopA1, outcome: "proposed_date", proposedAmount: 10, proposedDate: "2026-02-30" }));
  assert.equal(r.status, 400, "impossible date");
  const after = (await pool.query("SELECT balance_version FROM invoices WHERE id=$1", [i5])).rows[0].balance_version;
  assert.equal(after, before, "a field note never moves the balance");
  assert.equal(Number((await pool.query("SELECT count(*) FROM promises WHERE invoice_id=$1", [i5])).rows[0].count), 0, "not a retailer commitment");
});

test("SR cash is pending until the owner confirms; retries do not double; wrong shop refused", async () => {
  const body = { invoiceId: i10, amount: 1200, idempotencyKey: "visit-1", receipt: "BK-77" };
  let r = await srCash.POST(req("http://localhost/api/sr/cash", srA.cookie, body));
  assert.equal(r.status, 201);
  assert.equal((await r.json()).status, "pending_owner_check");
  r = await srCash.POST(req("http://localhost/api/sr/cash", srA.cookie, body));
  assert.match((await r.clone().json()).message, /already recorded .* not added again/, "v0.28.0: a repeat never reads like a new record");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).duplicate, true);
  const s = (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1", [i10])).rows[0];
  assert.equal(Number(s.allocated_total), 0, "nothing counted as collected");
  assert.equal(Number(s.pending_declarations), 1200);
  assert.equal(Number(s.collectible), 3000);
  r = await srCash.POST(req("http://localhost/api/sr/cash", srA.cookie, { invoiceId: i20, amount: 100 }));
  assert.equal(r.status, 404);
  r = await srCash.POST(req("http://localhost/api/sr/cash", srA.cookie, { invoiceId: iOther, amount: 100 }));
  assert.equal(r.status, 404);
  const visits = Number((await pool.query("SELECT count(*) FROM field_visits WHERE invoice_id=$1 AND outcome='payment_reported'", [i10])).rows[0].count);
  assert.equal(visits, 1, "one visit per payment report, not per retry");
});

test("moving a shop off the route removes SR access immediately", async () => {
  await assignRoute.POST(req("http://localhost/api/routes/assign", owner.cookie, { routeId: null, shopIds: [shopA2] }));
  const r = await srVisits.POST(req("http://localhost/api/sr/visits", srA.cookie, { shopId: shopA2, outcome: "not_available" }));
  assert.equal(r.status, 404);
  await assignRoute.POST(req("http://localhost/api/routes/assign", owner.cookie, { routeId: routeA, shopIds: [shopA2] }));
});

test("the owner or accountant reviews visits once; staff and other workspaces cannot", async () => {
  const list = await (await visitsRoute.GET(req("http://localhost/api/visits?unreviewed=1", accountant.cookie))).json();
  assert.ok(list.visits.length >= 2);
  const id = list.visits[0].id;
  assert.equal((await reviewRoute.POST(req(`http://localhost/api/visits/${id}/review`, staff.cookie, { note: "" }), ctx(id))).status, 403);
  assert.equal((await reviewRoute.POST(req(`http://localhost/api/visits/${id}/review`, otherOwner.cookie, { note: "" }), ctx(id))).status, 409);
  assert.equal((await reviewRoute.POST(req(`http://localhost/api/visits/${id}/review`, accountant.cookie, { note: "called shop, ok" }), ctx(id))).status, 200);
  assert.equal((await reviewRoute.POST(req(`http://localhost/api/visits/${id}/review`, owner.cookie, { note: "again" }), ctx(id))).status, 409);
  await assert.rejects(pool.query("DELETE FROM field_visits WHERE id=$1", [id]), "visits are append-only");
  const other = await (await visitsRoute.GET(req("http://localhost/api/visits", otherOwner.cookie))).json();
  assert.equal(other.visits.length, 0);
});

test("ageing buckets by due date; disputed is separate; filters by route and SR; totals reconcile", async () => {
  const all = await (await ageingRoute.GET(req("http://localhost/api/ageing", owner.cookie))).json();
  const b = Object.fromEntries(all.summary.map((x: { bucket: string }) => [x.bucket, x]));
  assert.equal(b.not_due.outstanding, 1000);
  assert.equal(b.d1_7.outstanding, 2000);
  assert.equal(b.d8_15.outstanding, 3000);
  assert.equal(b.d8_15.pending_cash, 1200, "pending cash shown, not subtracted");
  assert.equal(b.d16_30.outstanding, 4000);
  assert.equal(b.d30_plus.outstanding, 5000, "disputed 6000 is not in outstanding");
  assert.equal(b.d30_plus.disputed, 6000);
  const sum = all.summary.reduce((s: number, x: { outstanding: number }) => s + x.outstanding, 0);
  const ledger = Number((await pool.query("SELECT sum(collectible) FROM invoice_financial_state f JOIN shops s ON s.id=f.shop_id WHERE s.distributor_id=$1 AND f.status='OPEN'", [D1])).rows[0].sum);
  assert.equal(sum, ledger, "ageing total equals ledger collectible");
  assert.equal(all.total, 6);
  assert.ok(!all.invoices.some((x: { id: number }) => x.id === iOther), "tenant isolated");
  const byRoute = await (await ageingRoute.GET(req(`http://localhost/api/ageing?route=${routeB}`, owner.cookie))).json();
  assert.deepEqual(new Set(byRoute.invoices.map((x: { id: number }) => x.id)), new Set([i20, iDisputed]));
  const bySr = await (await ageingRoute.GET(req(`http://localhost/api/ageing?sr=${srA.id}`, owner.cookie))).json();
  assert.deepEqual(new Set(bySr.invoices.map((x: { id: number }) => x.id)), new Set([iNotDue, i5, i10]));
  const none = await (await ageingRoute.GET(req("http://localhost/api/ageing?route=none", owner.cookie))).json();
  assert.deepEqual(none.invoices.map((x: { id: number }) => x.id), [i45]);
  const disputedOnly = await (await ageingRoute.GET(req("http://localhost/api/ageing?status=DISPUTED", owner.cookie))).json();
  assert.deepEqual(disputedOnly.invoices.map((x: { id: number }) => x.id), [iDisputed]);
  const bucket = await (await ageingRoute.GET(req("http://localhost/api/ageing?bucket=d30_plus&sort=amount", owner.cookie))).json();
  assert.deepEqual(bucket.invoices.map((x: { id: number }) => x.id), [iDisputed, i45]);
  const q = await (await ageingRoute.GET(req("http://localhost/api/ageing?q=pallabi", owner.cookie))).json();
  assert.deepEqual(q.invoices.map((x: { id: number }) => x.id), [i10]);
});

test("export: owner/accountant only, every component in its own column, formula-safe, tenant-scoped", async () => {
  assert.equal((await exportRoute.GET(req("http://localhost/api/export/ledger", staff.cookie))).status, 403);
  await pool.query("UPDATE shops SET name='=HYPERLINK(\"x\")' WHERE id=$1", [shopNone]);
  const r = await exportRoute.GET(req("http://localhost/api/export/ledger", accountant.cookie));
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition") ?? "", /duemate-ledger-\d{4}-\d{2}-\d{2}\.csv/);
  const text = await r.text();
  const lines = text.replace(/^﻿/, "").trim().split("\r\n");
  assert.match(lines[0], /face_value_bdt,verified_paid_bdt,approved_credits_bdt,outstanding_undisputed_bdt,disputed_remainder_bdt,held_remainder_bdt,remainder_bdt,pending_cash_bdt/);
  assert.equal(lines.length, 7, "header + 6 invoices of this workspace only");
  assert.ok(!text.includes("9999"));
  assert.ok(text.includes("'=HYPERLINK"), "formula neutralised");
  const r10 = lines.find((l) => l.includes(",R-3,"))!;
  assert.match(r10, /,3000,0,0,3000,0,0,3000,1200,0,/);
  const rD = lines.find((l) => l.includes(",R-6,"))!;
  assert.match(rD, /DISPUTED,6000,0,0,0,6000,/);
  await pool.query("UPDATE shops SET name='Unrouted Store' WHERE id=$1", [shopNone]);
});

test("credit limit: owner sets it, exposure reported, validation, tenant", async () => {
  let r = await limitRoute.POST(req(`http://localhost/api/shops/${shopB1}/credit-limit`, owner.cookie, { limit: 5000 }), ctx(shopB1));
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(Number(body.creditLimit), 5000);
  assert.equal(Number(body.outstanding), 10000, "open 4000 + disputed 6000 count toward exposure");
  r = await limitRoute.POST(req(`http://localhost/api/shops/${shopB1}/credit-limit`, owner.cookie, { limit: -1 }), ctx(shopB1));
  assert.equal(r.status, 400);
  r = await limitRoute.POST(req(`http://localhost/api/shops/${shopB1}/credit-limit`, accountant.cookie, { limit: 1 }), ctx(shopB1));
  assert.equal(r.status, 403);
  r = await limitRoute.POST(req(`http://localhost/api/shops/${shopOther}/credit-limit`, owner.cookie, { limit: 1 }), ctx(shopOther));
  assert.equal(r.status, 404);
});

test("the owner can create accountant and SR accounts; an unknown role is refused", async () => {
  let r = await usersRoute.POST(req("http://localhost/api/users", owner.cookie, { username: "rt-new-sr", password: "a-long-password-123", role: "sr" }));
  assert.ok([200, 201].includes(r.status), String(r.status));
  r = await usersRoute.POST(req("http://localhost/api/users", owner.cookie, { username: "rt-bad", password: "a-long-password-123", role: "superuser" }));
  assert.equal(r.status, 400);
});

test("ageing: verified payments per bucket and a due-date range filter", async () => {
  const all = await (await ageingRoute.GET(req("http://localhost/api/ageing", owner.cookie))).json();
  assert.ok(all.summary.every((b: { verified_paid: number }) => typeof b.verified_paid === "number"));
  const ranged = await (await ageingRoute.GET(req("http://localhost/api/ageing?from=2000-01-01&to=2000-01-02", owner.cookie))).json();
  assert.equal(ranged.total, 0, "nothing due in that range");
  const bad = await (await ageingRoute.GET(req("http://localhost/api/ageing?from=2026-02-30", owner.cookie))).json();
  assert.equal(bad.total, all.total, "an impossible date is ignored, not an error");
});
