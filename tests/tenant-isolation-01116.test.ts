import {grantSharedCapacity} from "./test-helpers.ts";
// Tenant isolation (v0.11.16, review P0): a distributor's staff —
// admin included — see only their own distributor's shops, invoices
// and promises, and can neither read nor lock another distributor's
// records. The shared Promise Lock sum is the ONE cross-tenant read,
// and it stays server-side: the route responses never carry the other
// distributor's amounts. Uses a throwaway SQLite file so the real
// data/duemate.db is untouched.
import { test, after } from "node:test";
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
const { schema, db } = await setupTestSchema("tenant_isolation_01116");


const auth = await import("../lib/auth.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const permissionsRoute = await import("../app/api/permissions/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

// Two distributors, one retailer (same phone 01710000002), cap ৳50,000.
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT DO NOTHING", ["DueMate sample distributor"]);
await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT DO NOTHING", ["Sample Distributor 2"]);
const shopA = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders", "01710000002", 50000, 1])).rows[0].id
);
const shopB = Number(
  (await db.getPool().query("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id", ["Karim Traders (Distributor 2)", "01710000002", 50000, 2])).rows[0].id
);
const shopS = await db.createShop("Sara Store", "01710000003", 50000, 1);
await grantSharedCapacity(shopA,shopB);
const invA = await db.createInvoice(shopA, "INV-221", 30000, D(0));
const invB = await db.createInvoice(shopB, "INV-225", 20000, D(2));
const invB2 = await db.createInvoice(shopB, "INV-226", 10000, D(2));
const invS = await db.createInvoice(shopS, "INV-227", 8000, D(8));
const promiseA = await db.createPromise(invA, 30000, D(0)); // distributor 1's lock
const promiseB = await db.createPromise(invB, 5000, D(2)); // distributor 2's lock

// One admin + one staff per distributor. Passwords already changed, so
// the staff guard passes.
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
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("db: listShops / listInvoices / listPromises scope to one distributor", async () => {
  assert.deepEqual((await db.listShops(1)).map((s) => s.id).sort(), [shopA, shopS].sort());
  assert.deepEqual((await db.listShops(2)).map((s) => s.id), [shopB]);
  assert.deepEqual((await db.listInvoices(1)).map((i) => i.id).sort(), [invA, invS].sort());
  assert.deepEqual((await db.listInvoices(2)).map((i) => i.id).sort(), [invB, invB2].sort());
  assert.deepEqual((await db.listPromises(1)).map((p) => p.id), [promiseA]);
  assert.deepEqual((await db.listPromises(2)).map((p) => p.id), [promiseB]);
  // Unscoped reads keep the old global behaviour (server internals
  // only — staff routes must always pass the distributor id).
  assert.equal((await db.listShops()).length, 3);
});

test("db: the shared Lock sum still counts across distributors (server-side only)", async () => {
  // The ৳30,000 lock under distributor 1 counts against distributor 2's
  // shop too — that is the shared cap working. It is a server-side
  // number: the routes below prove it never reaches a staff response.
  assert.equal(await db.lockedTotalForShop(shopA, D(0)), 30000);
  assert.equal(await db.lockedTotalForShop(shopB, D(0)), 30000);
});

test("auth: the session user carries the distributor, defaulting to 1", async () => {
  const legacy = await db.createUser("legacy-user", auth.hashPassword("legacypass1"), "staff");
  assert.equal((await db.getUserById(legacy))?.distributor_id, 1, "accounts created without a distributor read as 1");
  assert.equal(db.toPublicUser(await db.getUserById(bossD2)!).distributorId, 2);
  assert.equal(db.toPublicUser(await db.getUserById(staffD1)!).distributorId, 1);
});

test("auth: moving an account moves what its next session sees", async () => {
  const mover = await db.createUser("mover", auth.hashPassword("moverpass1"), "staff", 1);
  await db.setUserPassword(mover, auth.hashPassword("moverpass1"), new Date().toISOString());
  const before = await loginAs("mover", "moverpass1");
  assert.equal((await auth.getSessionUser(reqWithCookie("http://localhost/", before)))?.distributorId, 1);
  await db.setUserDistributor(mover, 2);
  assert.equal((await auth.getSessionUser(reqWithCookie("http://localhost/", before)))?.distributorId, 2);
});

test("promises GET list: each distributor sees only their own promises", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const res1 = await promisesRoute.GET(reqWithCookie("http://localhost/api/promises", d1));
  assert.equal(res1.status, 200);
  const list1 = (await res1.json()) as { id: number }[];
  assert.deepEqual(list1.map((p) => p.id), [promiseA]);

  const d2 = await loginAs("staff-d2", "staffpass2");
  const res2 = await promisesRoute.GET(reqWithCookie("http://localhost/api/promises", d2));
  assert.equal(res2.status, 200);
  const list2 = (await res2.json()) as { id: number }[];
  assert.deepEqual(list2.map((p) => p.id), [promiseB]);
});

test("promises GET offers: another distributor's invoice is 404, own is 200", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const cross = await promisesRoute.GET(
    reqWithCookie(`http://localhost/api/promises?invoiceId=${invB}`, d1)
  );
  assert.equal(cross.status, 404, "distributor 1 must not see distributor 2's invoice");
  assert.equal(((await cross.json()) as Record<string, unknown>).error, "invoice not found");

  const d2 = await loginAs("staff-d2", "staffpass2");
  const own = await promisesRoute.GET(
    reqWithCookie(`http://localhost/api/promises?invoiceId=${invB}`, d2)
  );
  assert.equal(own.status, 200);
  const body = (await own.json()) as { options: unknown[] };
  assert.ok(Array.isArray(body.options));
  assert.equal("suggestedAmount" in body, false, "no suggestedAmount in the response");
});

test("promises POST: another distributor's invoice is 404 and locks nothing", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  const before = (await db.listPromises(2)).length;
  const { res, body } = await postJson(
    promisesRoute.POST,
    "http://localhost/api/promises",
    d1,
    { invoiceId: invB2, amount: 5000, promisedDate: D(2) }
  );
  assert.equal(res.status, 404);
  assert.equal(body.error, "invoice not found");
  assert.equal((await db.listPromises(2)).length, before, "the cross-tenant lock locked nothing");

  const d2 = await loginAs("staff-d2", "staffpass2");
  const ok = await postJson(
    promisesRoute.POST,
    "http://localhost/api/promises",
    d2,
    { invoiceId: invB2, amount: 5000, promisedDate: D(2) }
  );
  assert.equal(ok.res.status, 201, "the owning distributor locks fine");
  assert.equal(ok.body.allowed, true);
});

test("admin is scoped like staff: a distributor-1 admin cannot touch distributor 2", async () => {
  const admin1 = await loginAs("boss-d1", "bosspass1");
  const res = await promisesRoute.GET(reqWithCookie("http://localhost/api/promises", admin1));
  assert.equal(res.status, 200);
  const list = (await res.json()) as { id: number }[];
  assert.ok(!list.some((p) => p.id === promiseB), "the admin sees no distributor-2 promise");
  const cross = await postJson(
    promisesRoute.POST,
    "http://localhost/api/promises",
    admin1,
    { invoiceId: invB2, amount: 1000, promisedDate: D(2) }
  );
  assert.equal(cross.res.status, 404);
});

test("permissions POST: another distributor's shop is 404 and unchanged", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  assert.equal((await db.getPermissions()).get(shopB), undefined);
  const { res, body } = await postJson(
    permissionsRoute.POST,
    "http://localhost/api/permissions",
    d1,
    { shopId: shopB, allowed: false }
  );
  assert.equal(res.status, 404);
  assert.equal(body.error, "shop not found");
  assert.equal((await db.getPermissions()).get(shopB), undefined, "the cross-tenant toggle changed nothing");

  const d2 = await loginAs("staff-d2", "staffpass2");
  const ok = await postJson(
    permissionsRoute.POST,
    "http://localhost/api/permissions",
    d2,
    { shopId: shopB, allowed: true }
  );
  assert.equal(ok.res.status, 200);
  assert.equal((await db.getPermissions()).get(shopB), true);
  assert.equal((await db.getPermissionRecords()).get(shopB)?.captured_by, "staff-d2");
});

test("dashboard layout loads only the tenant's data (source pin)", () => {
  const src = readFileSync(path.join(process.cwd(), "app", "dashboard", "layout.tsx"), "utf8");
  // v0.22.0: the layout counts in SQL (sidebarCounts) instead of loading
  // every shop and invoice; each count must be filtered by the tenant.
  assert.match(src, /sidebarCounts\(distributorId\)/, "sidebar counts are tenant-scoped");
  const dbSrc = readFileSync(path.join(process.cwd(), "lib", "db.ts"), "utf8");
  const fn = dbSrc.slice(dbSrc.indexOf("export async function sidebarCounts("), dbSrc.indexOf("export async function originalDueDates("));
  assert.equal((fn.match(/distributor_id = \$1/g) ?? []).length, 3, "the bills, their payments and the dispute count are each filtered by the tenant");
  // v0.12.0, §16 item 12: the layout no longer computes the sidebar
  // Lock percentage, so it no longer loads promises at all — the
  // pages that need them load their own, scoped the same way.
  assert.doesNotMatch(src, /listPromises/, "the layout loads no promises any more");
  assert.doesNotMatch(src, /lockedTotalForShop\s*\(/, "the sidebar never calls the cross-tenant lock sum");
  assert.doesNotMatch(src, /listShops\(\)|listInvoices\(\)|listPromises\(\)/, "no unscoped list read remains");
});
