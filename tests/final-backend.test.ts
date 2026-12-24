// Final backend round: each test here failed before its fix.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
register("./auth-hooks.mjs", import.meta.url);
const { withCsrf } = await import("./test-helpers.ts");
const { setupTestSchema, teardownTestSchema } = await import("./pg-test-setup.mjs");
process.env.DUEMATE_PG_POOL_MAX = "6";
const { schema, db } = await setupTestSchema("final_backend");
const auth = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const mod = (p: string) => import(`../app/api/${p}/route.ts`);
const login = await mod("auth/login"), changePassword = await mod("auth/change-password"), cash = await mod("payments/cash"),
  confirm = await mod("payments/cash/confirm"), reject = await mod("payments/cash/reject"), close = await mod("promises/close"),
  escalate = await mod("escalations"), assign = await mod("escalations/assign"), adj = await mod("adjustments"),
  commit = await mod("commitments"), commitId = await mod("commitments/[id]"), followUp = await mod("follow-up"), calls = await mod("calls");
after(async () => { await teardownTestSchema(schema, db); });

const pool = db.getPool();
const PASS = "fb-pass-0300";
let k = 0;
const send = (data: unknown, cookie = "", method = "POST", url = "http://localhost/x") =>
  new Request(url, withCsrf({ method, headers: { "Content-Type": "application/json", cookie }, ...(method === "GET" ? {} : { body: JSON.stringify(data) }) }));
const signIn = (username: string, password = PASS) => login.POST(send({ username, password })) as Promise<Response>;
async function session(name: string, role: string) {
  const id = await db.createUser(name, auth.hashPassword(PASS), role as "admin");
  await db.setUserPassword(id, auth.hashPassword(PASS), new Date().toISOString());
  const res = await signIn(name);
  assert.equal(res.status, 200);
  return { id, name, cookie: res.headers.getSetCookie()[0].split(";")[0] };
}
const boss = await session("fbboss", "admin"), staff = await session("fbstaff", "staff"), sr = await session("fbsr", "sr");
async function call(m: any, data: unknown, who = boss, params?: object, method = "POST") {
  const res: Response = await m[method](send(data, who.cookie, method), params ? { params: Promise.resolve(params) } : undefined);
  return { status: res.status, body: await res.json().catch(() => ({})) as any };
}
const get = async (m: any, query: string, who = boss) => {
  const res: Response = await m.GET(send(null, who.cookie, "GET", "http://localhost/x?" + query));
  return { status: res.status, body: await res.json().catch(() => ({})) as any };
};
const is = (r: { status: number; body: any }, want: number) => { assert.equal(r.status, want, JSON.stringify(r.body)); return r.body; };
const day = (d: number) => dhakaTodayISO(new Date(Date.now() + d * 864e5));
const newShop = () => db.createShop("FB Shop " + ++k, "0171" + String(3000000 + k), 1000000);
const newInv = async (amount: number, shop?: number) => db.createInvoice(shop ?? await newShop(), "FB-" + ++k, amount, day(30));
const one = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0];
const bill = (id: number) => one("SELECT * FROM invoice_financial_state WHERE id=$1", [id]);
const report = (inv: number, amount: number, who = staff, key: string = randomUUID()) => call(cash, { invoiceId: inv, amount, idempotencyKey: key }, who);
const promise = async (inv: number, amount: number, date: string) => {
  const r = await db.lockPromiseAtomic(inv, amount, day(1)); assert.ok(r.ok, JSON.stringify(r));
  await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [r.promiseId, date]);
  return r.promiseId as number;
};
const promiseStatus = async (id: number) => (await one("SELECT status FROM promises WHERE id=$1", [id])).status;
/** Every SQL text sent while fn runs, through the pool or a transaction. */
async function sqlOf(fn: () => Promise<unknown>): Promise<string[]> {
  const seen: string[] = [], real = pool.query;
  (pool as any).query = function (q: any, ...rest: any[]) { seen.push(String(q?.text ?? q)); return (real as any).call(pool, q, ...rest); };
  try { await fn(); } finally { delete (pool as any).query; }
  return seen;
}

// --- a promise before its date -------------------------------------------
test("a promise cannot be marked broken before its date, and money on the day still keeps it", async () => {
  const inv = await newInv(5000), p = await promise(inv, 5000, day(5));
  const early = is(await call(close, { promiseId: p, outcome: "BROKEN" }, staff), 409);
  assert.match(early.error, /not due until/);
  assert.equal(await promiseStatus(p), "LOCKED");
  const { paymentId } = is(await report(inv, 5000), 200);
  is(await call(confirm, { paymentId }), 200);
  assert.equal(await promiseStatus(p), "KEPT");
  assert.equal((await one("SELECT count(*)::int AS n FROM receipts WHERE promise_id=$1", [p])).n, 1);
});
test("on the promised date a person may mark it broken; a second close still says it is already closed", async () => {
  const p = await promise(await newInv(900), 900, day(0));
  is(await call(close, { promiseId: p, outcome: "BROKEN" }, staff), 200);
  assert.match(is(await call(close, { promiseId: p, outcome: "BROKEN" }, staff), 409).error, /already broken/);
  // Closed first, date in the future: "already closed" is still the answer.
  await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [p, day(9)]);
  assert.match(is(await call(close, { promiseId: p, outcome: "BROKEN" }, staff), 409).error, /already broken/);
});
test("two early closes at once both refuse", async () => {
  const p = await promise(await newInv(700), 700, day(1));
  const r = await Promise.all([boss, staff].map((w) => call(close, { promiseId: p, outcome: "BROKEN" }, w)));
  assert.deepEqual(r.map((x) => x.status), [409, 409]);
  assert.equal(await promiseStatus(p), "LOCKED");
});

// --- the same cash reported twice ----------------------------------------
test("cash already reported on a bill cannot be reported again beyond the balance", async () => {
  const inv = await newInv(5000), key = randomUUID();
  const first = is(await report(inv, 5000, staff, key), 200);
  const again = is(await report(inv, 5000, boss), 409);
  assert.match(again.error, /waiting for the owner/);
  // A retry of the first report is still the first report.
  const retry = is(await report(inv, 5000, staff, key), 200);
  assert.deepEqual([retry.paymentId, retry.duplicate], [first.paymentId, true]);
  assert.equal(Number((await bill(inv)).pending_declarations), 5000);
  // Rejecting it frees the amount.
  is(await call(reject, { paymentId: first.paymentId, reason: "counted twice" }), 200);
  is(await report(inv, 5000, boss), 200);
});
test("part payments may add up to exactly the balance, and one taka more is refused", async () => {
  const inv = await newInv(1000);
  is(await report(inv, 400), 200);
  is(await report(inv, 601, boss), 409);
  is(await report(inv, 600, boss), 200);
  is(await report(inv, 1, boss), 409);
  assert.equal(Number((await bill(inv)).pending_declarations), 1000);
});
test("two people reporting the same cash at the same moment store it once", async () => {
  const inv = await newInv(5000);
  const r = await Promise.all([report(inv, 5000, staff), report(inv, 5000, boss)]);
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409], JSON.stringify(r));
  assert.equal(Number((await bill(inv)).pending_declarations), 5000);
});

// --- ids that are not ids ------------------------------------------------
test("a fractional or oversized id is a clear refusal, never a 500", async () => {
  const cases: [string, (id: number) => unknown, string?][] = [
    ["payments/cash", (id) => ({ invoiceId: id, amount: 100 })],
    ["payments/cash/confirm", (id) => ({ paymentId: id })],
    ["payments/cash/reject", (id) => ({ paymentId: id, reason: "not received" })],
    ["payments/cash/unreferenced", (id) => ({ shopId: id, amount: 100 })],
    ["payments/bkash/trx-note", (id) => ({ invoiceId: id, trxNumber: "ABC" })],
    ["payments/bkash/reconcile", (id) => ({ action: "reverify", attemptId: id })],
    ["promises", (id) => ({ invoiceId: id, amount: 100, promisedDate: day(3) })],
    ["promises/close", (id) => ({ promiseId: id, outcome: "BROKEN" })],
    ["promises/delay", (id) => ({ promiseId: id, deliveryId: id })],
    ["disputes", (id) => ({ invoiceId: id, reason: "wrong goods" })],
    ["disputes/resolve", (id) => ({ invoiceId: id })],
    ["disputes/[id]", () => ({ action: "assign" }), "id"],
    ["deliveries/confirm", (id) => ({ promiseId: id, deliveryDate: day(0), products: "Rice", price: 10 })],
    ["escalations", (id) => ({ invoiceId: id, summary: "please check" })],
    ["escalations/assign", (id) => ({ escalationId: id, assignee: "" })],
    ["escalations/resolve", (id) => ({ escalationId: id })],
    ["adjustments", (id) => ({ invoiceId: id, category: "return", description: "Rice", reason: "damaged bag", amount: 10 })],
    ["adjustments/[id]", () => ({ action: "submit" }), "id"],
    ["commitments", (id) => ({ shopId: id, kind: "corrected_invoice", description: "Call back", dueDate: day(2) })],
    ["commitments/[id]", () => ({ action: "done" }), "id"],
    ["permissions", (id) => ({ shopId: id, allowed: false })],
    ["shops/rule", (id) => ({ shopId: id, shiftPerLateDay: 1, maxShiftDays: 2 })],
    ["proposals/[id]", () => ({ action: "withdraw" }), "id"],
  ];
  for (const [path, data, param] of cases) {
    const m = await mod(path);
    for (const id of [1.5, 9999999999]) {
      const r = await call(m, data(id), boss, param ? { id: String(id) } : undefined).catch((e) => ({ status: 500, body: String(e) }));
      assert.ok([400, 404, 409].includes(r.status), `${path} ${id}: ${r.status} ${JSON.stringify(r.body)}`);
      assert.ok(r.body.error, `${path} ${id} says why`);
    }
  }
  for (const [path, name] of [["adjustments", "invoiceId"], ["calls", "invoiceId"], ["promises", "invoiceId"], ["proposals", "shopId"], ["commitments", "shopId"], ["payments/bkash/status", "attemptId"], ["shops/rule", "shopId"]]) {
    const m = await mod(path);
    for (const id of ["1.5", "9999999999", "abc"]) {
      const r = await get(m, `${name}=${id}`).catch((e) => ({ status: 500, body: String(e) }));
      assert.ok([400, 404].includes(r.status), `GET ${path} ${id}: ${r.status}`);
    }
  }
  for (const id of [1.5, 9999999999, NaN]) {
    assert.equal(await db.tenantInvoice(id, 1), undefined);
    assert.equal(await db.tenantPromise(id, 1), undefined);
  }
});

// --- human review --------------------------------------------------------
test("two people asking for human review at once open one case", async () => {
  const inv = await newInv(800), other = await newInv(800);
  const r = await Promise.all([boss, staff].map((w) => call(escalate, { invoiceId: inv, summary: "Shop wants a person" }, w)));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409], JSON.stringify(r));
  assert.match(r.find((x) => x.status === 409)!.body.error, /already with a person/);
  assert.equal((await one("SELECT count(*)::int AS n FROM escalations WHERE invoice_id=$1 AND status='OPEN'", [inv])).n, 1);
  is(await call(escalate, { invoiceId: other, summary: "x".repeat(301) }), 400);
  is(await call(escalate, { invoiceId: other, summary: "x".repeat(300) }), 201);
});
test("a case or a commitment cannot be given to an SR, who has no dashboard", async () => {
  const shop = await newShop(), inv = await newInv(800, shop);
  assert.match(is(await call(escalate, { invoiceId: inv, summary: "check", assignee: sr.name }), 400).error, /works on the dashboard/);
  const { id } = is(await call(escalate, { invoiceId: inv, summary: "check", assignee: staff.name }), 201);
  is(await call(assign, { escalationId: id, assignee: sr.name }), 400);
  assert.equal((await one("SELECT assignee FROM escalations WHERE id=$1", [id])).assignee, staff.name);
  const c = { shopId: shop, kind: "corrected_invoice", description: "Call them back", dueDate: day(2) };
  is(await call(commit, { ...c, assignedTo: sr.id }), 400);
  const made = is(await call(commit, { ...c, assignedTo: staff.id }), 201);
  is(await call(commitId, { action: "assign", assignedTo: sr.id }, boss, { id: String(made.id) }), 400);
  is(await call(commitId, { action: "assign", assignedTo: 9999999999 }, boss, { id: String(made.id) }), 404);
  assert.equal((await one("SELECT assigned_to FROM distributor_commitments WHERE id=$1", [made.id])).assigned_to, staff.id);
});

// --- follow-up amounts ---------------------------------------------------
test("a reported payment cannot be more than the bill still owes; the exact balance and a retry are fine", async () => {
  const inv = await newInv(5000);
  const { paymentId } = is(await report(inv, 1000), 200);
  is(await call(confirm, { paymentId }), 200);
  const base = { invoiceId: inv, version: Number((await bill(inv)).balance_version), result: "payment_reported", channel: "in_person", identity: "verified", initiatedBy: "retailer" };
  is(await call(followUp, { ...base, key: randomUUID(), amount: 99999999999 }, staff), 400);
  assert.match(is(await call(followUp, { ...base, key: randomUUID(), amount: 4001 }, staff), 400).error, /still owed/);
  is(await call(followUp, { ...base, result: "dispute", category: "OTHER", detail: "wrong goods", key: randomUUID(), amount: 99999999999 }, staff), 400);
  is(await call(followUp, { ...base, result: "dispute", category: "OTHER", detail: "wrong goods", key: randomUUID(), amount: 4001 }, staff), 400);
  assert.equal((await bill(inv)).status, "OPEN");
  assert.equal((await one("SELECT count(*)::int AS n FROM follow_up_reviews WHERE invoice_id=$1", [inv])).n, 0);
  const key = randomUUID();
  const both = await Promise.all([1, 2].map(() => call(followUp, { ...base, key, amount: 4000 }, staff)));
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 201], JSON.stringify(both));
  assert.equal(is(await call(followUp, { ...base, key, amount: 4000 }, staff), 200).duplicate, true);
  assert.equal((await one("SELECT count(*)::int AS n FROM follow_up_reviews WHERE invoice_id=$1", [inv])).n, 1);
});

// --- one bill, one lookup ------------------------------------------------
test("a question about one bill does not load every bill", async () => {
  const inv = await newInv(800);
  const seen = await sqlOf(async () => {
    is(await get(calls, "invoiceId=" + inv), 200);
    is(await call(escalate, { invoiceId: inv, summary: "please check" }), 201);
  });
  assert.ok(seen.length > 0);
  assert.deepEqual(seen.filter((s) => /ORDER BY i\.due_date/.test(s)), []);
});

// --- credit notes --------------------------------------------------------
test("a credit note quantity or amount the ledger cannot hold is a 400", async () => {
  const inv = await newInv(5000);
  const note = { invoiceId: inv, category: "return", description: "Rice", reason: "damaged bag", amount: 100 };
  for (const quantity of [0.001, 1.234, 0, -1, 9999999999.999, 100000000000]) is(await call(adj, { ...note, quantity }), 400);
  is(await call(adj, { ...note, amount: 2147483648 }), 400);
  for (const quantity of [0.01, 2.35, 9999999999.99, "", null]) is(await call(adj, { ...note, quantity }), 201);
  const key = randomUUID();
  const two = await Promise.all([1, 2].map(() => call(adj, { ...note, quantity: 0.5, idempotencyKey: key })));
  assert.ok(two.every((r) => r.status < 300), JSON.stringify(two));
  assert.equal(new Set(two.map((r) => r.body.id)).size, 1);
});

// --- the session is read once --------------------------------------------
test("a staff or owner check reads the session once and keeps every refusal", async () => {
  const req = (who: { cookie: string }, path = "/api/invoices") => new Request("http://localhost" + path, { headers: { cookie: who.cookie } });
  for (const guard of [auth.requireStaffUser, auth.requireAdminUser]) {
    let user: any;
    const seen = await sqlOf(async () => { user = await guard(req(boss)); });
    assert.equal(user.username, "fbboss"); assert.equal(user.distributorId, 1);
    assert.equal(seen.filter((s) => /FROM sessions/i.test(s)).length, 1);
  }
  const status = async (r: Promise<unknown>) => { const x = await r; assert.ok(x, "never null"); return x instanceof Response ? x.status : 200; };
  assert.equal(await status(auth.requireAdminUser(req(staff))), 403);
  assert.equal(await status(auth.requireStaffUser(req(sr))), 403);
  assert.equal(await status(auth.requireStaffUser(req(sr, "/api/sr/shops"))), 200);
  assert.equal(await status(auth.requireStaffUser(new Request("http://localhost/x"))), 401);
  await pool.query("UPDATE users SET is_platform_admin=false WHERE id=$1", [boss.id]);
  assert.equal(await status(auth.requirePlatformAdminUser(req(boss))), 403);
  await pool.query("UPDATE users SET is_platform_admin=true WHERE id=$1", [boss.id]);
  assert.equal(await status(auth.requirePlatformAdminUser(req(boss))), 200);
  const fresh = await session("fbfresh", "staff");
  await pool.query("UPDATE users SET password_changed_at=NULL WHERE id=$1", [fresh.id]);
  assert.equal(await status(auth.requireStaffUser(req(fresh))), 403);
  await pool.query("UPDATE users SET active=false WHERE id=$1", [fresh.id]);
  assert.equal(await status(auth.requireStaffUser(req(fresh))), 401);
});

// --- guessing the current password ---------------------------------------
test("wrong current passwords are limited, without locking the person out of signing in", async () => {
  const who = await session("fbguess", "staff"), next = "fb-new-pass-0300";
  const change = (currentPassword: string, newPassword = next) => call(changePassword, { currentPassword, newPassword }, who);
  is(await change("wrong-1"), 401); is(await change("wrong-2"), 401);
  is(await change(PASS), 200); // the right one starts the count again
  const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => change("wrong-" + i, PASS)));
  assert.equal(burst.filter((r) => r.status === 401).length, 4, "four guesses are answered");
  assert.equal(burst.filter((r) => r.status === 429).length, 4);
  assert.match(is(await change(next, PASS), 429).error, /minutes/);
  assert.equal((await signIn(who.name, next)).status, 200, "sign-in has its own count");
});
