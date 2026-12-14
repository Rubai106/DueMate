// Hardening audit v0.23.3: concurrency-safe plan limits, webhook
// SSRF (production loopback + DNS resolution check), receivables
// snapshot immutability (migration 0024), ROI 0% preserved.
//
// The plan-limit races call the REAL route handlers in parallel
// against a workspace sitting one below its cap: exactly one create
// may win, the rest must be refused by the gate, and the final
// count must equal the cap — never above it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";
register("./auth-hooks.mjs", import.meta.url);
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Parallel route calls each hold a plan-lock client plus pool
// clients for their gate/create queries — the pool must fit them.
process.env.DUEMATE_PG_POOL_MAX = "10";
// Test-only encryption key (32 bytes hex) — never a real secret.
process.env.DUEMATE_PARTNER_SECRET_KEY = "0123456789abcdef".repeat(4);
delete process.env.DUEMATE_WEBHOOK_OPPORTUNISTIC;
const { schema, db } = await setupTestSchema("hardening0233");
after(() => teardownTestSchema(schema, db));
const pool = () => db.getPool();

const { withPlanLock } = await import("../lib/plan-locks.ts");
const partner = await import("../lib/partner.ts");
const sender = await import("../lib/webhook-sender.ts");
const { roi } = await import("../lib/intelligence.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts");
const usersRoute = await import("../app/api/users/route.ts");
const invitesRoute = await import("../app/api/invites/route.ts");

let seq = 0;
/** A workspace with an assigned plan (given caps) and an admin
 *  session cookie. The owner counts as 1 staff account. */
async function mkWorkspace(caps: { shops?: number | null; invoices?: number | null; staff?: number | null }) {
  seq++;
  const dist = (await pool().query(
    "INSERT INTO distributors(name,status) VALUES($1,'approved') RETURNING id",
    [`Hardening ${seq}`])).rows[0].id;
  const plan = (await pool().query(
    `INSERT INTO plans(code,version,name,max_shops,max_invoices,max_staff,created_by)
     VALUES($1,1,$2,$3,$4,$5,'test') RETURNING id`,
    [`hardening-${seq}`, `Hardening ${seq}`, caps.shops ?? null, caps.invoices ?? null, caps.staff ?? null])).rows[0].id;
  await pool().query(
    "INSERT INTO workspace_plans(distributor_id,plan_id,assigned_by) VALUES($1,$2,'test')",
    [dist, plan]);
  const user = (await pool().query(
    `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at)
     VALUES($1,'x','admin',$2,now()) RETURNING id`,
    [`hardening-owner-${seq}`, dist])).rows[0];
  const token = `tok-hardening-${seq}-${Math.random()}`;
  await pool().query(
    "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [user.id, createHash("sha256").update(token).digest("hex")]);
  return { dist, cookie: `duemate_session=${token}` };
}
const post = (url: string, cookie: string, body: unknown) =>
  new Request(url, withCsrf({
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
const count = async (sql: string, p: unknown[]) =>
  Number((await pool().query(sql, p)).rows[0].n);

// --- Plan-lock semantics ---------------------------------------------------

test("plan lock: same workspace serialises, different workspaces run in parallel", async () => {
  const events: string[] = [];
  let releaseA!: () => void;
  const gateA = new Promise<void>((r) => { releaseA = r; });
  const a = withPlanLock(910001, async () => {
    events.push("a-start");
    await gateA;
    events.push("a-end");
  });
  // Let A take the lock before starting the contenders.
  await new Promise((r) => setTimeout(r, 50));
  const b = withPlanLock(910002, async () => { events.push("b"); });
  const a2 = withPlanLock(910001, async () => { events.push("a2"); });
  await b; // a different workspace is not blocked by A's lock
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(events, ["a-start", "b"], "same-workspace contender must still be waiting");
  releaseA();
  await Promise.all([a, a2]);
  assert.deepEqual(events, ["a-start", "b", "a-end", "a2"]);
});

test("plan lock: released when fn throws, so the next caller proceeds", async () => {
  await assert.rejects(withPlanLock(910003, async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await withPlanLock(910003, async () => 42), 42);
});

// --- Route races at cap-1 ---------------------------------------------------

test("race: parallel shop creates at cap-1 land exactly at the cap", async () => {
  const { dist, cookie } = await mkWorkspace({ shops: 2 });
  await db.createShop("Existing Shop", "01710000101", 50000, dist);
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      shopsRoute.POST(post("http://localhost/api/shops", cookie,
        { name: `Race Shop ${i}`, phone: `0171000020${i}`, weeklyCap: 1000 }))));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 403, 403, 403, 403, 403]);
  assert.equal(await count("SELECT count(*) n FROM shops WHERE distributor_id=$1", [dist]), 2);
});

test("race: parallel invoice creates at cap-1 land exactly at the cap", async () => {
  const { dist, cookie } = await mkWorkspace({ invoices: 2 });
  const shopId = await db.createShop("Invoice Race Shop", "01710000301", 50000, dist);
  await db.createInvoice(shopId, "RACE-EXISTING", 1000, "2027-01-15");
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      invoicesRoute.POST(post("http://localhost/api/invoices", cookie,
        { shopId, number: `RACE-${i}`, amount: 1000, dueDate: "2027-01-15" }))));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 403, 403, 403, 403, 403]);
  assert.equal(await count(
    "SELECT count(*) n FROM invoices i JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1",
    [dist]), 2);
});

test("race: parallel staff creates at cap-1 land exactly at the cap", async () => {
  // Owner is 1 staff account; cap 2 leaves exactly one seat.
  const { dist, cookie } = await mkWorkspace({ staff: 2 });
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      usersRoute.POST(post("http://localhost/api/users", cookie,
        { username: `race-staff-${dist}-${i}`, password: "race-password-1", role: "staff" }))));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 403, 403, 403, 403, 403]);
  assert.equal(await count("SELECT count(*) n FROM users WHERE distributor_id=$1", [dist]), 2);
});

test("race: parallel invites at cap-1 hold exactly one pending seat", async () => {
  const { dist, cookie } = await mkWorkspace({ staff: 2 });
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      invitesRoute.POST(post("http://localhost/api/invites", cookie,
        { mobile: `0171000040${i}`, role: "staff" }))));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 403, 403, 403, 403, 403]);
  assert.equal(await count(
    "SELECT count(*) n FROM staff_invites WHERE distributor_id=$1 AND used_at IS NULL",
    [dist]), 1);
});

// --- Webhook SSRF -----------------------------------------------------------

async function mkEndpoint(url: string, key: string) {
  const dist = (await pool().query(
    "INSERT INTO distributors(name,status) VALUES($1,'approved') RETURNING id",
    [`Hook ${key}`])).rows[0].id;
  await partner.registerWebhookEndpoint({ distributorId: dist, url, createdBy: "test" });
  const [d] = await partner.emitPartnerEvent({
    distributorId: dist, event: "invoice.created",
    payload: { type: "invoice.created", distributor_id: dist },
    idempotencyKey: key,
  });
  return { dist, deliveryId: d.deliveryId };
}
const mockFetch = (calls: string[]) => async (url: string) => {
  calls.push(url);
  return { status: 200, body: { cancel: async () => {} } };
};

test("webhook: hostname resolving to a private address is not sent", async () => {
  const { dist, deliveryId } = await mkEndpoint("https://rebind.example/hook", "dns-private");
  const calls: string[] = [];
  const summary = await sender.deliverDueWebhooks({
    distributorId: dist,
    fetchImpl: mockFetch(calls),
    resolveImpl: async () => [{ address: "10.0.0.5", family: 4 }],
  });
  assert.equal(calls.length, 0, "fetch must never be called");
  assert.equal(summary.delivered, 0);
  assert.equal(summary.retryScheduled, 1);
  const row = (await pool().query(
    "SELECT last_error FROM webhook_deliveries WHERE id=$1", [deliveryId])).rows[0];
  assert.match(row.last_error, /resolves to a private address/);
});

test("webhook: mixed public+private answers and resolver failure fail closed; public sends", async () => {
  // Mixed answers: any private address refuses the whole send.
  assert.match(
    (await sender.webhookDnsSendError("https://mixed.example/hook",
      async () => [{ address: "93.184.216.34", family: 4 }, { address: "169.254.169.254", family: 4 }])) ?? "",
    /private address/);
  // IPv4-mapped IPv6 loopback and unique-local IPv6 are private.
  assert.match(
    (await sender.webhookDnsSendError("https://mapped.example/hook",
      async () => [{ address: "::ffff:127.0.0.1", family: 6 }])) ?? "",
    /private address/);
  assert.match(
    (await sender.webhookDnsSendError("https://ula.example/hook",
      async () => [{ address: "fd00::1", family: 6 }])) ?? "",
    /private address/);
  // Resolution failure / empty answer: fail closed.
  assert.match(
    (await sender.webhookDnsSendError("https://down.example/hook",
      async () => { throw new Error("ENOTFOUND"); })) ?? "",
    /could not be resolved/);
  assert.match(
    (await sender.webhookDnsSendError("https://empty.example/hook", async () => [])) ?? "",
    /could not be resolved/);
  // Public resolution proceeds to the (mocked) fetch.
  const { dist } = await mkEndpoint("https://public.example/hook", "dns-public");
  const calls: string[] = [];
  const summary = await sender.deliverDueWebhooks({
    distributorId: dist,
    fetchImpl: mockFetch(calls),
    resolveImpl: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  assert.equal(summary.delivered, 1);
  assert.deepEqual(calls, ["https://public.example/hook"]);
});

test("webhook: production rejects loopback at registration and at send time", async () => {
  // Dev keeps the localhost convenience.
  assert.equal(sender.webhookUrlSendError("http://localhost:9999/hook"), null);
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.match(sender.webhookUrlSendError("http://localhost:9999/hook") ?? "", /loopback/);
    assert.match(sender.webhookUrlSendError("http://127.0.0.1:9999/hook") ?? "", /loopback/);
    assert.match(sender.webhookUrlSendError("https://localhost/hook") ?? "", /loopback/);
    const dist = (await pool().query(
      "INSERT INTO distributors(name,status) VALUES('Hook Prod','approved') RETURNING id")).rows[0].id;
    await assert.rejects(
      partner.registerWebhookEndpoint({
        distributorId: dist, url: "http://localhost:9999/hook", createdBy: "test" }),
      /loopback in production/);
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev;
  }
});

// --- Snapshot immutability (migration 0024) --------------------------------

test("snapshot: UPDATE and DELETE are refused by the database, row unchanged", async () => {
  const dist = (await pool().query(
    "INSERT INTO distributors(name,status) VALUES('Snapshot Co','approved') RETURNING id")).rows[0].id;
  const snap = (await pool().query(
    `INSERT INTO receivables_snapshots(distributor_id,business_date,capture_source,total_outstanding,current_debt,buckets,disputed,in_review,pending_cash,pending_credits,verified_allocated,approved_credits,outstanding_invoices,shops_with_debt)
     VALUES($1,'2026-12-01','test',20000,20000,'{}',0,0,0,0,0,0,1,1) RETURNING id`,
    [dist])).rows[0];
  await assert.rejects(
    pool().query("UPDATE receivables_snapshots SET total_outstanding=0 WHERE id=$1", [snap.id]),
    /immutable/);
  await assert.rejects(
    pool().query("DELETE FROM receivables_snapshots WHERE id=$1", [snap.id]),
    /immutable/);
  const row = (await pool().query(
    "SELECT total_outstanding FROM receivables_snapshots WHERE id=$1", [snap.id])).rows[0];
  assert.equal(Number(row.total_outstanding), 20000);
});

test("snapshot migration: up installs the trigger, down removes protection only", async () => {
  const mig = (await import("../migrations/0024_snapshot_immutability.js")).default;
  const capture = () => {
    const sql: string[] = [];
    return { sql, pgm: { sql: (s: string) => sql.push(s) } };
  };
  const up = capture();
  mig.up(up.pgm);
  assert.match(up.sql.join("\n"), /BEFORE UPDATE OR DELETE ON receivables_snapshots/);
  const down = capture();
  mig.down(down.pgm);
  const downSql = down.sql.join("\n");
  assert.match(downSql, /DROP TRIGGER IF EXISTS receivables_snapshots_immutable/);
  assert.match(downSql, /DROP FUNCTION IF EXISTS receivables_snapshots_immutable\(\)/);
  assert.doesNotMatch(downSql, /DROP TABLE|DELETE FROM|TRUNCATE/i,
    "down must not touch snapshot data");
});

// --- ROI 0% -----------------------------------------------------------------

test("roi: explicit 0% reduction stays 0 in the simulator and the page parse", () => {
  const zero = roi({ staff: 2, hoursPerMonth: 40, costPerHour: 200, reductionPct: 0, subscription: null, otherCost: 0 });
  assert.equal(zero.potentialSaving, 0);
  assert.equal(zero.breakEvenSubscription, 0);
  // The page must not turn "0" back into the 25 default via `|| 25`.
  const page = readFileSync(
    path.join(process.cwd(), "app/dashboard/business/page.tsx"), "utf8");
  assert.match(page, /sp\.reduction !== undefined && sp\.reduction !== ""/);
  assert.doesNotMatch(page, /Number\(sp\.reduction\) \|\| 25/);
});
