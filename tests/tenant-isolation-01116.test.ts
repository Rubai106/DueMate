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
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-tenant-01116-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const permissionsRoute = await import("../app/api/permissions/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => removeTestDir(dir, db));

// Two distributors, one retailer (same phone 01710000002), cap ৳50,000.
const conn = db.getDb();
conn.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (1, ?)").run("DueMate demo distributor");
conn.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (2, ?)").run("Demo Distributor 2");
const shopA = Number(
  conn.prepare("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)").run("Karim Traders", "01710000002", 50000, 1).lastInsertRowid
);
const shopB = Number(
  conn.prepare("INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)").run("Karim Traders (Distributor 2)", "01710000002", 50000, 2).lastInsertRowid
);
const shopS = db.createShop("Sara Store", "01710000003", 50000, 1);
const invA = db.createInvoice(shopA, "INV-221", 30000, "2026-12-12");
const invB = db.createInvoice(shopB, "INV-225", 20000, "2026-12-14");
const invB2 = db.createInvoice(shopB, "INV-226", 10000, "2026-12-14");
const invS = db.createInvoice(shopS, "INV-227", 8000, "2026-12-20");
const promiseA = db.createPromise(invA, 30000, "2026-12-12"); // distributor 1's lock
const promiseB = db.createPromise(invB, 5000, "2026-12-14"); // distributor 2's lock

// One admin + one staff per distributor. Passwords already changed, so
// the staff guard passes.
const bossD1 = db.createUser("boss-d1", auth.hashPassword("bosspass1"), "admin", 1);
db.setUserPassword(bossD1, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffD1 = db.createUser("staff-d1", auth.hashPassword("staffpass1"), "staff", 1);
db.setUserPassword(staffD1, auth.hashPassword("staffpass1"), new Date().toISOString());
const bossD2 = db.createUser("boss-d2", auth.hashPassword("boss2pass1"), "admin", 2);
db.setUserPassword(bossD2, auth.hashPassword("boss2pass1"), new Date().toISOString());
const staffD2 = db.createUser("staff-d2", auth.hashPassword("staffpass2"), "staff", 2);
db.setUserPassword(staffD2, auth.hashPassword("staffpass2"), new Date().toISOString());

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function loginAs(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })
  );
  assert.equal(res.status, 200, `fixture login as ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie as string;
}

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, { ...init, headers });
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

test("db: listShops / listInvoices / listPromises scope to one distributor", () => {
  assert.deepEqual(db.listShops(1).map((s) => s.id).sort(), [shopA, shopS].sort());
  assert.deepEqual(db.listShops(2).map((s) => s.id), [shopB]);
  assert.deepEqual(db.listInvoices(1).map((i) => i.id).sort(), [invA, invS].sort());
  assert.deepEqual(db.listInvoices(2).map((i) => i.id).sort(), [invB, invB2].sort());
  assert.deepEqual(db.listPromises(1).map((p) => p.id), [promiseA]);
  assert.deepEqual(db.listPromises(2).map((p) => p.id), [promiseB]);
  // Unscoped reads keep the old global behaviour (server internals
  // only — staff routes must always pass the distributor id).
  assert.equal(db.listShops().length, 3);
});

test("db: the shared Lock sum still counts across distributors (server-side only)", () => {
  // The ৳30,000 lock under distributor 1 counts against distributor 2's
  // shop too — that is the shared cap working. It is a server-side
  // number: the routes below prove it never reaches a staff response.
  assert.equal(db.lockedTotalForShop(shopA, "2026-12-12"), 30000);
  assert.equal(db.lockedTotalForShop(shopB, "2026-12-12"), 30000);
});

test("auth: the session user carries the distributor, defaulting to 1", () => {
  const legacy = db.createUser("legacy-user", auth.hashPassword("legacypass1"), "staff");
  assert.equal(db.getUserById(legacy)?.distributor_id, 1, "accounts created without a distributor read as 1");
  assert.equal(db.toPublicUser(db.getUserById(bossD2)!).distributorId, 2);
  assert.equal(db.toPublicUser(db.getUserById(staffD1)!).distributorId, 1);
});

test("auth: moving an account moves what its next session sees", async () => {
  const mover = db.createUser("mover", auth.hashPassword("moverpass1"), "staff", 1);
  db.setUserPassword(mover, auth.hashPassword("moverpass1"), new Date().toISOString());
  const before = await loginAs("mover", "moverpass1");
  assert.equal(auth.getSessionUser(reqWithCookie("http://localhost/", before))?.distributorId, 1);
  db.setUserDistributor(mover, 2);
  assert.equal(auth.getSessionUser(reqWithCookie("http://localhost/", before))?.distributorId, 2);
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
  const before = db.listPromises(2).length;
  const { res, body } = await postJson(
    promisesRoute.POST,
    "http://localhost/api/promises",
    d1,
    { invoiceId: invB2, amount: 5000, promisedDate: "2026-12-14" }
  );
  assert.equal(res.status, 404);
  assert.equal(body.error, "invoice not found");
  assert.equal(db.listPromises(2).length, before, "the cross-tenant lock locked nothing");

  const d2 = await loginAs("staff-d2", "staffpass2");
  const ok = await postJson(
    promisesRoute.POST,
    "http://localhost/api/promises",
    d2,
    { invoiceId: invB2, amount: 5000, promisedDate: "2026-12-14" }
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
    { invoiceId: invB2, amount: 1000, promisedDate: "2026-12-14" }
  );
  assert.equal(cross.res.status, 404);
});

test("permissions POST: another distributor's shop is 404 and unchanged", async () => {
  const d1 = await loginAs("staff-d1", "staffpass1");
  assert.equal(db.getPermissions().get(shopB), undefined);
  const { res, body } = await postJson(
    permissionsRoute.POST,
    "http://localhost/api/permissions",
    d1,
    { shopId: shopB, allowed: false }
  );
  assert.equal(res.status, 404);
  assert.equal(body.error, "shop not found");
  assert.equal(db.getPermissions().get(shopB), undefined, "the cross-tenant toggle changed nothing");

  const d2 = await loginAs("staff-d2", "staffpass2");
  const ok = await postJson(
    permissionsRoute.POST,
    "http://localhost/api/permissions",
    d2,
    { shopId: shopB, allowed: true }
  );
  assert.equal(ok.res.status, 200);
  assert.equal(db.getPermissions().get(shopB), true);
  assert.equal(db.getPermissionRecords().get(shopB)?.captured_by, "staff-d2");
});

test("dashboard layout loads only the tenant's data (source pin)", () => {
  const src = readFileSync(path.join(process.cwd(), "app", "dashboard", "layout.tsx"), "utf8");
  assert.match(src, /listShops\(distributorId\)/, "shops are tenant-scoped");
  assert.match(src, /listInvoices\(distributorId\)/, "invoices are tenant-scoped");
  // v0.12.0, §16 item 12: the layout no longer computes the sidebar
  // Lock percentage, so it no longer loads promises at all — the
  // pages that need them load their own, scoped the same way.
  assert.doesNotMatch(src, /listPromises/, "the layout loads no promises any more");
  assert.doesNotMatch(src, /lockedTotalForShop\s*\(/, "the sidebar never calls the cross-tenant lock sum");
  assert.doesNotMatch(src, /listShops\(\)|listInvoices\(\)|listPromises\(\)/, "no unscoped list read remains");
});
