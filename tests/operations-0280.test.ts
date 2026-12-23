// v0.28.0 — concurrency, owner screens and operator tools (FIN-6/OPS-2,
// FIN-7, FIN-10, FIN-14, OPS-1, OPS-4, OPS-5, OPS-6, OPS-7, F10).
// Races are forced by holding the exact lock the loser waits on, never by
// repeating a call and hoping.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
// instrumentation.ts migrates DATABASE_URL's public schema; this file works
// in an isolated, already migrated schema, so only that one call is stubbed.
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s,c,n){
  if(s==="./scripts/migrate.mjs"&&/instrumentation\\.ts/.test(c.parentURL??""))
    return {url:"data:text/javascript,export async function runMigrations(){}",shortCircuit:true};
  return n(s,c)}`));
delete process.env.GROQ_API_KEY;
delete process.env.DUEMATE_SEED_DEMO_STAFF;
process.env.DUEMATE_PG_POOL_MAX = "6";

const root = path.resolve(import.meta.dirname, "..");
const { schema, db } = await setupTestSchema("operations_0280");
const pool = db.getPool();
const auth = await import("../lib/auth.ts");
const intel = await import("../lib/intelligence-db.ts");
const { todayActions } = await import("../lib/today.ts");
const { moneyByShop } = await import("../lib/money.ts");
const { shopProfile } = await import("../lib/shop-profile.ts");
const { retailerAgreement } = await import("../lib/retailer-agreements.ts");
const { integrationStatus } = await import("../lib/integrations.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const login = await import("../app/api/auth/login/route.ts");
const reconcile = await import("../app/api/payments/bkash/reconcile/route.ts");
after(async () => { await teardownTestSchema(schema, db); });

const day = (n: number) => dhakaTodayISO(new Date(Date.now() + n * 864e5));
const boss = await db.createUser("ops280", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(boss, auth.hashPassword("bosspass1"), new Date().toISOString());
const post = (mod: any, data: unknown, cookie = "") => mod.POST(new Request("http://localhost/x", withCsrf({
  method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(data),
}))) as Promise<Response>;
const signed = await post(login, { username: "ops280", password: "bosspass1" });
assert.equal(signed.status, 200);
const cookie = signed.headers.getSetCookie()[0].split(";")[0];

let k = 0;
const newDist = async () => Number((await pool.query("INSERT INTO distributors(name) VALUES($1) RETURNING id", ["Ops " + ++k])).rows[0].id);
const newShop = (dist = 1) => db.createShop("Ops shop " + ++k, "0171" + String(2000000 + k), 1000000, dist);
const newInv = (shop: number, amount: number, due = day(20)) => db.createInvoice(shop, "OPS-" + ++k, amount, due);
const state = async (id: number) => (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1", [id])).rows[0];

/** Hold a lock while `during` runs; resolves when released. */
async function holding(sql: string, params: unknown[], during: () => Promise<void>) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(sql, params);
    await during();
  } finally { await c.query("COMMIT"); c.release(); }
}
/** Wait until `n` sessions of this schema are blocked on a lock. */
async function blocked(n: number) {
  for (let i = 0; i < 100; i++) {
    const r = await pool.query(`SELECT count(*)::int n FROM pg_stat_activity
      WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid)) > 0
        AND pg_blocking_pids(pid) && ARRAY(SELECT pid FROM pg_locks l WHERE l.relation = 'invoices'::regclass)`);
    if (r.rows[0].n >= n) return;
    await new Promise((s) => setTimeout(s, 30));
  }
  throw Error(`expected ${n} blocked session(s)`);
}
async function openItem() {
  const inv = await newInv(await newShop(), 1000);
  const attempt = await db.createPaymentAttempt(inv, 1000);
  const trx = "TRX" + ++k;
  const pay = await db.recordPayment(inv, 1000, "BKASH", trx, false, undefined, null);
  const rec = await db.createPaymentReconciliation(attempt.id, inv, pay, 1000, trx, "test");
  return { inv, pay, rec: rec!.id };
}
const item = async (id: number) => (await pool.query("SELECT status,resolution_note FROM payment_reconciliations WHERE id=$1", [id])).rows[0];
const resolve = (id: number, resolution: string) => post(reconcile,
  { action: "resolve", reconciliationId: id, resolution, note: "Refunded 1000 to retailer offline" }, cookie);

// ------------------------------------------------------- FIN-6 / OPS-2
test("FIN-6: a refund note during a waiting Apply cannot also succeed", async () => {
  const { inv, pay, rec } = await openItem();
  let apply!: Promise<Response>, note!: Promise<Response>;
  await holding("SELECT 1 FROM invoices WHERE id=$1 FOR UPDATE", [inv], async () => {
    apply = resolve(rec, "apply");
    await blocked(1);
    note = resolve(rec, "note");
    // The note must queue behind Apply (it returned 200 at once before).
    await Promise.race([note, new Promise((r) => setTimeout(r, 600))]);
  });
  const [a, n] = await Promise.all([apply, note]);
  assert.deepEqual([a.status, n.status], [200, 409]);
  assert.match((await item(rec)).resolution_note, /^Applied to invoice/);
  assert.equal((await state(inv)).status, "SETTLED");
  assert.equal((await pool.query("SELECT matched FROM payments WHERE id=$1", [pay])).rows[0].matched, true);
});

test("FIN-6: Apply after a committed refund note is refused and nothing settles", async () => {
  const { inv, pay, rec } = await openItem();
  let apply!: Promise<Response>;
  await holding("UPDATE payment_reconciliations SET status='RESOLVED', resolution_note='Refunded', resolved_at=now() WHERE id=$1", [rec], async () => {
    apply = resolve(rec, "apply");
    await new Promise((r) => setTimeout(r, 400));
  });
  assert.equal((await apply).status, 409);
  assert.equal((await item(rec)).resolution_note, "Refunded");
  assert.equal((await state(inv)).status, "OPEN");
  assert.equal((await pool.query("SELECT matched FROM payments WHERE id=$1", [pay])).rows[0].matched, false);
});

test("FIN-6: ledger-review lists items that an earlier version both noted and applied", async () => {
  const hit = await openItem(), noted = await openItem(), applied = await openItem();
  assert.equal((await resolve(noted.rec, "note")).status, 200);
  assert.equal((await resolve(applied.rec, "apply")).status, 200);
  await pool.query("UPDATE payment_reconciliations SET status='RESOLVED', resolution_note='Refunded offline', resolved_at=now() WHERE id=$1", [hit.rec]);
  await pool.query("UPDATE payments SET matched=true WHERE id=$1", [hit.pay]);
  const url = new URL(process.env.DATABASE_URL!);
  url.search = "options=" + encodeURIComponent(`-c search_path=${schema}`);
  const out = JSON.parse(execFileSync(process.execPath, ["scripts/ledger-review.mjs"],
    { cwd: root, env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" }));
  assert.equal(out.readOnly, true);
  assert.deepEqual(out.bkashNotedAndApplied.items.map((r: { reconciliation_id: number }) => r.reconciliation_id), [hit.rec]);
});

// -------------------------------------------------------------- FIN-7
test("FIN-7: close-out without a closing snapshot ignores rejected cash and counts reversed cash on both sides", async () => {
  const dist = await newDist(), shop = await newShop(dist), inv = await newInv(shop, 10000);
  const owner = await db.createUser("ops280b", auth.hashPassword("bosspass1"), "admin", dist);
  await pool.query("UPDATE invoices SET created_at=now()-interval '9 days' WHERE id=$1", [inv]);
  await intel.captureSnapshot(dist, day(-1), "test");
  const rejected = await db.recordPayment(inv, 3000, "CASH", "slip r", false, undefined, null);
  assert.equal((await db.rejectPendingCash(dist, owner, rejected, "not received")).status, 200);
  const paid = await db.recordPayment(inv, 2000, "CASH", "slip v", true, undefined, null);
  assert.equal((await db.reverseAllocation(dist, owner, paid, "wrong bill")).status, 200);
  const r = await intel.closeOutReport(dist, day(-1), day(0));
  assert.deepEqual([r.actualClosing, r.verifiedAllocations, r.reversals, r.expectedClosing], [null, 2000, 2000, 10000]);
});

test("FIN-7: a re-applied allocation counts when it was re-applied, not on the original money date", async () => {
  const dist = await newDist(), shop = await newShop(dist), inv = await newInv(shop, 10000);
  const owner = await db.createUser("ops280c", auth.hashPassword("bosspass1"), "admin", dist);
  await pool.query("UPDATE invoices SET created_at=now()-interval '9 days' WHERE id=$1", [inv]);
  const paid = await db.recordPayment(inv, 2000, "CASH", "slip", true, undefined, null);
  await pool.query("UPDATE payments SET paid_at=$2 WHERE id=$1", [paid, day(-3)]);
  assert.equal((await db.reverseAllocation(dist, owner, paid, "check the slip")).status, 200);
  assert.equal((await db.reviewReversal(dist, owner, paid, 2000, "slip was right")).status, 200);
  // The re-posting carries the original money date (FIN-11).
  await pool.query("UPDATE payments SET paid_at=$2 WHERE invoice_id=$1 AND source='REVIEW_ALLOCATION'", [inv, day(-3)]);
  const before = await intel.periodSources(dist, day(-5), day(-1));
  const now = await intel.periodSources(dist, day(-1), day(0));
  assert.deepEqual([before.verifiedAllocations, before.reversals], [2000, 0]);
  assert.deepEqual([now.verifiedAllocations, now.reversals], [2000, 2000]);
});

// ------------------------------------------------------------- FIN-10
test("FIN-10: cash reported without a bill reaches Today, the queue, the shop and stays out of other workspaces", async () => {
  const dist = await newDist(), other = await newDist(), shop = await newShop(dist), inv = await newInv(shop, 9000);
  const unref = await db.recordUnreferencedCashAtomic(shop, 7000, "no bill named", "ops-unref-1");
  assert.ok(unref.ok);
  const cash = async (d: number) => (await todayActions(d, day(0))).find((a) => a.key === "cash");
  const one = await cash(dist);
  assert.deepEqual([one?.count, one?.amount], [1, 7000]);
  assert.match(one!.text, /^1 cash entry is waiting for you to confirm/);
  await db.recordPayment(inv, 500, "CASH", "slip", false, undefined, null);
  const two = await cash(dist);
  assert.deepEqual([two?.count, two?.amount], [2, 7500]);
  const checks = await db.pendingChecks(dist);
  assert.deepEqual([checks.cashN, checks.cashSum], [2, 7500]);
  assert.equal((await db.listPendingCashPayments(dist)).length, 2, "the same rows Settlement lists");
  const pos = (await moneyByShop(dist, day(0))).get(shop)!;
  assert.deepEqual([pos.reported, pos.owed, pos.collectible], [7500, 9000, 9000]);
  const profile = await shopProfile(dist, shop, "admin");
  assert.equal(profile!.money.pending_cash, 7500);
  assert.equal(await cash(other), undefined);
  assert.equal((await db.pendingChecks(other)).cashN, 0);
  // Rejected cash leaves every figure.
  await db.rejectPendingCash(dist, boss, (unref as { paymentId: number }).paymentId, "never received");
  assert.deepEqual([(await cash(dist))?.count, (await db.pendingChecks(dist)).cashSum, (await moneyByShop(dist, day(0))).get(shop)!.reported], [1, 500, 500]);
});

// ------------------------------------------------------------- FIN-14
const noteFor = (invoiceId: number, idempotencyKey: string | null, amount = 1000) => db.createAdjustment({
  distributorId: 1, actor: { id: boss, role: "admin" }, invoiceId, category: "return", description: "soap", quantity: null,
  amount, reason: "returned", supportingRef: "", idempotencyKey, submit: true });

test("FIN-14: a double-clicked credit note answers with the saved note, not an error", async () => {
  const inv = await newInv(await newShop(), 1000);
  let both!: Promise<PromiseSettledResult<any>[]>;
  await holding("SELECT 1 FROM invoices WHERE id=$1 FOR UPDATE", [inv], async () => {
    both = Promise.allSettled([noteFor(inv, "dbl-1"), noteFor(inv, "dbl-1")]);
    await blocked(2);
  });
  const results = await both;
  assert.deepEqual(results.map((r) => r.status === "fulfilled" ? r.value.status : String(r.reason)).sort(), [200, 201]);
  assert.equal((await pool.query("SELECT count(*)::int n FROM invoice_adjustments WHERE invoice_id=$1", [inv])).rows[0].n, 1);
});

test("FIN-14: one key sent for two bills at once keeps the 'already used' answer", async () => {
  const shop = await newShop(), a = await newInv(shop, 5000), b = await newInv(shop, 5000);
  let both!: Promise<PromiseSettledResult<any>[]>;
  await holding("SELECT 1 FROM invoices WHERE id=ANY($1::int[]) FOR UPDATE", [[a, b]], async () => {
    both = Promise.allSettled([noteFor(a, "two-1"), noteFor(b, "two-1")]);
    await blocked(2);
  });
  const results = await both;
  assert.deepEqual(results.map((r) => r.status === "fulfilled" ? r.value.status : String(r.reason)).sort(), [201, 409]);
});

// -------------------------------------------------------------- OPS-1
test("OPS-1: a credit note and a retailer promise on the same bill do not deadlock", async () => {
  const shop = await newShop(), inv = await newInv(shop, 10000);
  let both!: Promise<PromiseSettledResult<any>[]>;
  // createAdjustment takes this advisory lock after the bill and before its
  // insert, so holding it freezes it exactly between the two locks.
  await holding("SELECT pg_advisory_xact_lock(hashtext('duemate:credit-note:' || '1'))", [], async () => {
    const note = noteFor(inv, null, 100);
    await new Promise((r) => setTimeout(r, 300));
    both = Promise.allSettled([note, retailerAgreement(shop, inv, "propose", 5000, day(5), (await state(inv)).balance_version, "")]);
    await new Promise((r) => setTimeout(r, 300));
  });
  const [note, promise] = await both;
  assert.equal(note.status, "fulfilled", String((note as PromiseRejectedResult).reason));
  assert.equal(promise.status, "fulfilled", String((promise as PromiseRejectedResult).reason));
  assert.equal((note as PromiseFulfilledResult<any>).value.status, 201);
  assert.ok([200, 201].includes((promise as PromiseFulfilledResult<any>).value.status), JSON.stringify(promise));
});

test("OPS-1: a cash split and a retailer promise on the same bill do not deadlock", async () => {
  const shop = await newShop(), a = await newInv(shop, 5000), b = await newInv(shop, 5000);
  const cash = await db.recordUnreferencedCashAtomic(shop, 2000, "receipt", "ops-split-1");
  assert.ok(cash.ok);
  const paymentId = (cash as { paymentId: number }).paymentId;
  await pool.query("UPDATE payments SET matched=true WHERE id=$1", [paymentId]);
  const va = (await state(a)).balance_version, vb = (await state(b)).balance_version;
  let both!: Promise<PromiseSettledResult<any>[]>;
  await holding("SELECT 1 FROM invoices WHERE id=$1 FOR UPDATE", [b], async () => {
    const split = db.assignConfirmedCashSplit(1, boss, { paymentId, amount: 2000, reason: "two bills", requestKey: "ops-split-key", lines: [
      { invoiceId: a, version: va, amount: 1000 }, { invoiceId: b, version: vb, amount: 1000 }] });
    await blocked(1);
    both = Promise.allSettled([split, retailerAgreement(shop, a, "propose", 3000, day(5), va, "")]);
    await new Promise((r) => setTimeout(r, 300));
  });
  const [split, promise] = await both;
  assert.equal(split.status, "fulfilled", String((split as PromiseRejectedResult).reason));
  assert.equal((split as PromiseFulfilledResult<any>).value.error, undefined);
  assert.equal(promise.status, "fulfilled", String((promise as PromiseRejectedResult).reason));
});

test("OPS-1: no shops/businesses lock blocks foreign-key inserts, and the lock still serialises writers", async () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const e of readdirSync(path.join(root, dir), { withFileTypes: true }))
    if (e.isDirectory()) walk(`${dir}/${e.name}`); else if (e.name.endsWith(".ts")) files.push(`${dir}/${e.name}`); };
  walk("lib"); walk("app");
  for (const f of files) for (const [sql] of readFileSync(path.join(root, f), "utf8").matchAll(/"SELECT[^"]*"|`\s*SELECT[^`]*`/g))
    if (/FROM (shops|businesses)\b/.test(sql)) assert.doesNotMatch(sql, /FOR UPDATE(?! OF [ipr]\b)/, `${f}: ${sql.slice(0, 120)}`);
  const shop = await newShop(), inv = await newInv(shop, 1000);
  let done = false;
  let later!: Promise<unknown>;
  await holding("SELECT 1 FROM shops WHERE id=$1 FOR NO KEY UPDATE", [shop], async () => {
    later = retailerAgreement(shop, inv, "propose", 500, day(5), 1, "").then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(done, false);
  });
  await later;
});

// -------------------------------------------------------------- OPS-4
test("OPS-4: server start disables published sample accounts and leaves contact numbers and consent alone", async () => {
  const id = await db.createUser("demo-staff-d1", auth.hashPassword("demo-d1-staff"), "staff", 1);
  await db.setUserPassword(id, auth.hashPassword("demo-d1-staff"), new Date().toISOString());
  const shop = await newShop();
  // A legacy spelling. Rewriting it at boot would count as a new contact and revoke consent.
  await pool.query("UPDATE shops SET phone='+8801710000009' WHERE id=$1", [shop]);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  const env = { ...process.env };
  Object.assign(process.env, { NEXT_RUNTIME: "nodejs", RETAILER_LINK_SECRET: "a".repeat(40), RECEIPT_HMAC_SECRET: "b".repeat(40) });
  const active = async () => (await pool.query("SELECT active FROM users WHERE id=$1", [id])).rows[0].active;
  try {
    const { register: start } = await import("../instrumentation.ts");
    process.env.DUEMATE_SEED_DEMO_STAFF = "true";
    process.env.DUEMATE_DEMO_DATASET = "true";
    await start();
    assert.equal(await active(), true, "a declared sample deployment keeps its logins");
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    delete process.env.DUEMATE_DEMO_DATASET;
    await start();
  } finally {
    for (const key of ["NEXT_RUNTIME", "RETAILER_LINK_SECRET", "RECEIPT_HMAC_SECRET", "DUEMATE_DEMO_DATASET"])
      if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
  }
  assert.equal(await active(), false);
  assert.equal((await post(login, { username: "demo-staff-d1", password: "demo-d1-staff" })).status, 401);
  assert.equal((await pool.query("SELECT phone FROM shops WHERE id=$1", [shop])).rows[0].phone, "+8801710000009");
  const p = (await pool.query("SELECT calls_allowed,channel FROM shop_permissions WHERE shop_id=$1", [shop])).rows[0];
  assert.deepEqual([p.calls_allowed, p.channel], [true, "retailer-link"]);
});

// -------------------------------------------------------------- OPS-5
test("OPS-5: an unmigrated or unreadable migration list is never 'all applied'", async () => {
  const env = { DATABASE_URL: "postgres://x@localhost/x" } as unknown as NodeJS.ProcessEnv;
  const status = async (error: Error | null) => (await integrationStatus(async (sql) => {
    if (/pgmigrations/.test(sql)) {
      if (error) throw error;
      return { rows: readdirSync(path.join(root, "migrations")).map((f) => ({ name: f.replace(/\.js$/, "") })) };
    }
    return { rows: [] };
  }, env)).find((i) => i.key === "database")!;
  const empty = await status(Object.assign(Error("relation does not exist"), { code: "42P01" }));
  assert.equal(empty.state, "error");
  assert.match(empty.detail, /no DueMate tables yet/i);
  assert.equal(empty.fix, "Run: npm run migrate");
  const denied = await status(Object.assign(Error("permission denied"), { code: "42501" }));
  assert.equal(denied.state, "error");
  assert.match(denied.detail, /could not check migrations/i);
  assert.equal((await status(null)).state, "ok");
});

// -------------------------------------------------------------- OPS-6
test("OPS-6: invoice pages match the full ordering exactly, ties and credits included", async () => {
  const dist = await newDist(), s1 = await newShop(dist), s2 = await newShop(dist);
  for (let i = 0; i < 23; i++) await newInv(i % 2 ? s1 : s2, 1000 + i, day(20 - (i % 4)));
  const all = (await pool.query(`SELECT i.* FROM invoice_financial_state i JOIN shops s ON s.id = i.shop_id
    WHERE s.distributor_id=$1 ORDER BY i.due_date, i.id`, [dist])).rows;
  await db.recordPayment(all[3].id, 100, "CASH", "slip", true, undefined, null);
  const want = await db.listInvoices(dist);
  const got = [];
  for (let offset = 0; offset < 30; offset += 5) {
    const page = await db.listInvoicesPage(dist, 5, offset);
    assert.equal(page.total, 23);
    got.push(...page.rows);
  }
  assert.deepEqual(got.map((r) => r.id), all.map((r) => r.id));
  const byId = new Map(want.map((r) => [r.id, r]));
  for (const row of got) for (const key of Object.keys(row)) assert.deepEqual((row as any)[key], (byId.get(row.id) as any)[key], key);
  // The view must be read for the page only: the ids are chosen first.
  const src = readFileSync(path.join(root, "lib/db.ts"), "utf8");
  const body = src.slice(src.indexOf("export async function listInvoicesPage"), src.indexOf("export async function listRecentInvoices"));
  assert.match(body, /FROM invoices i[\s\S]*LIMIT \$2 OFFSET \$3[\s\S]*invoice_financial_state/);
});

// -------------------------------------------------------------- OPS-7
test("OPS-7: the pilot report uses Dhaka days on a UTC database", async () => {
  const dist = await newDist(), inv = await newInv(await newShop(dist), 1000);
  await pool.query("INSERT INTO payments(invoice_id,amount,source,created_at,paid_at) VALUES($1,700,'CASH','2026-12-05 02:00+06','2026-12-05')", [inv]);
  await pool.query("INSERT INTO disputes(invoice_id,reason,created_at) VALUES($1,'x','2026-12-05 02:00+06')", [inv]);
  const url = new URL(process.env.DATABASE_URL!);
  url.search = "options=" + encodeURIComponent(`-c search_path=${schema} -c timezone=UTC`);
  const report = (d: string) => {
    const out = execFileSync(process.execPath, ["scripts/pilot-kpis.mjs", String(dist), d, d, "--json"],
      { cwd: root, env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" });
    const r = JSON.parse(out);
    return [r.pendingCashNotCounted.amount, r.disputes.opened];
  };
  assert.deepEqual(report("2026-12-04"), [0, 0]);
  assert.deepEqual(report("2026-12-05"), [700, 1]);
});

// ---------------------------------------------------------------- F10
test("F10: a missed commitment stays on Today after the expiry sweep, until someone follows up", async () => {
  const dist = await newDist(), shop = await newShop(dist), inv = await newInv(shop, 5000);
  const owner = await db.createUser("ops280d", auth.hashPassword("bosspass1"), "admin", dist);
  const missed = async () => (await todayActions(dist, day(0))).find((a) => a.key === "commitments-missed");
  const late = async () => {
    const r = await db.lockPromiseAtomic(inv, 500, day(1));
    assert.ok(r.ok, JSON.stringify(r));
    await pool.query("UPDATE promises SET promised_date=$2, created_at=now()-interval '3 days' WHERE id=$1", [r.promiseId, day(-1)]);
  };
  await late();
  assert.equal((await missed())?.count, 1);
  await db.expireOverduePromises();
  assert.equal((await missed())?.count, 1, "the sweep is not a follow-up");
  assert.equal((await missed())?.href, "/dashboard/promises#missed");
  // A dispute freezes the bill: it is not a missed-payment task.
  await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [inv]);
  assert.equal(await missed(), undefined);
  await pool.query("UPDATE invoices SET status='OPEN' WHERE id=$1", [inv]);
  assert.equal((await missed())?.count, 1);
  // A newer commitment replaces it.
  const next = await db.lockPromiseAtomic(inv, 500, day(2));
  assert.ok(next.ok, JSON.stringify(next));
  assert.equal(await missed(), undefined);
  await pool.query("UPDATE promises SET promised_date=$2, created_at=now()-interval '2 days' WHERE id=$1", [next.promiseId, day(-1)]);
  await db.expireOverduePromises();
  assert.equal((await missed())?.count, 1, "one bill, one task");
  await pool.query(`INSERT INTO follow_up_reviews(invoice_id,distributor_id,actor_id,request_key,balance_version,result,review_on)
    VALUES($1,$2,$3,gen_random_uuid(),1,'callback',$4)`, [inv, dist, owner, day(3)]);
  assert.equal(await missed(), undefined, "followed up");
});
