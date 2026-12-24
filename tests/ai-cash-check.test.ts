// "Your SR wrote that you gave ৳8,000. Is that right?" An AI call that checks
// a cash entry with the shop. It is the shop's word beside the entry: it never
// confirms cash, and a different amount pauses the bill for a person.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "00:00";
const SECRET = process.env.AI_CALL_STATION_SECRET = "test-station-secret-0123456789abcdef";
const { schema, db } = await setupTestSchema("ai_cash_check", { disposable: true });
after(async () => { await teardownTestSchema(schema, db); });
const pool = db.getPool();
const auth = await import("../lib/auth.ts");
const calls = await import("../lib/ai-call/calls.ts");
const { callHistory } = await import("../lib/call-history.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { addDaysISO } = await import("../lib/date-input.ts");
const today = dhakaTodayISO();

type Out = { s: number; b: Record<string, any> };
async function http(route: string, body: unknown, o: { cookie?: string; id?: number; station?: boolean } = {}): Promise<Out> {
  const m = await import(`../app/api/ai-calls${route}/route.ts`) as Record<string, (r: Request, c?: unknown) => Promise<Response>>;
  const init = { method: "POST", headers: { ...(o.cookie && { cookie: o.cookie }), ...(o.station && { "x-ai-call-secret": SECRET }) }, body: JSON.stringify(body) };
  const r = await m.POST!(new Request("http://localhost/api/ai-calls", o.station ? init : withCsrf(init)), { params: Promise.resolve({ id: String(o.id) }) });
  return { s: r.status, b: await r.json() };
}
async function session(name: string, role: string, dist = 1) {
  const hash = auth.hashPassword("passw0rd1"), id = await db.createUser(name, hash, role, dist), t = auth.newSessionToken();
  await db.setUserPassword(id, hash, new Date().toISOString());
  await db.createSession(id, auth.hashToken(t), new Date(Date.now() + 8 * 3600e3).toISOString());
  return { id, cookie: `${auth.SESSION_COOKIE}=${t}` };
}
const other = Number((await pool.query("INSERT INTO distributors(name) VALUES('Other Traders') RETURNING id")).rows[0].id);
await pool.query("UPDATE distributors SET status='approved'");
const owner = await session("cc-owner", "admin"), sr = await session("cc-sr", "sr"), staff = await session("cc-staff", "staff"), accountant = await session("cc-acc", "accountant"), stranger = await session("cc-other", "admin", other);
let seq = 0;
async function reported(amount = 8000, permission = true) {
  seq++;
  const shop = await db.createShop(`Cash Check ${seq}`, `017150${String(seq).padStart(5, "0")}`, 900000, 1);
  if (permission) await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  const invoice = await db.createInvoice(shop, `CC-10${seq}`, 20000, addDaysISO(today, -5));
  const p = await db.recordCashPaymentAtomic(invoice, amount, "CASH", "CASH · recorded by cc-sr", randomUUID()) as { paymentId: number };
  return { shop, invoice, payment: p.paymentId };
}
type B = Awaited<ReturnType<typeof reported>>;
const ask = (b: B, cookie = owner.cookie, more: object = {}) => http("", { invoiceId: b.invoice, paymentId: b.payment, key: randomUUID(), distributorSpoken: "করিম ট্রেডার্স", shopSpoken: "রহিম স্টোর", ...more }, { cookie });
const station = (body: object) => http("/station", body, { station: true });
const review = (id: number, body: object, cookie = owner.cookie) => http("/[id]", body, { cookie, id });
const one = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0];
const row = (id: number) => one("SELECT * FROM ai_calls WHERE id=$1", [id]);
const pending = async (b: B) => (await db.listPendingCashPayments(1)).find((p: { id: number }) => p.id === b.payment);
async function dial(b: B) {
  const s = await ask(b); assert.equal(s.s, 201, JSON.stringify(s.b));
  const c = await station({ action: "claim" }); assert.equal(c.b.call?.id, s.b.id, `not dialled: ${(await row(s.b.id)).status_note}`);
  return c.b.call as { id: number; lease: string; brief: Record<string, any> };
}
const end = (c: { id: number; lease: string }, lines: (string | null)[], how = "Completed") => station({ action: "report", id: c.id, lease: c.lease, end: how, turns: lines.map((l) => (l === null ? { silent: true } : { heard: [l] })) });
const me = "হ্যাঁ, আমি মালিক";
const money = async (b: B) => { const r = await one("SELECT status, accounting_remainder, pending_declarations FROM invoice_financial_state WHERE id=$1", [b.invoice]); return [r.status, Number(r.accounting_remainder), Number(r.pending_declarations)]; };

test("the shop says the same: shown beside the entry, and the cash is still not confirmed", async () => {
  const b = await reported(), c = await dial(b);
  assert.deepEqual(Object.keys(c.brief).sort(), ["cash", "cashDay", "distributor", "kind", "number", "shop", "today"], "no balance, no phone number, no payment number leaves DueMate");
  assert.equal((await pending(b))!.check!.status, "calling");
  assert.equal((await end(c, [me, "হ্যাঁ, দিয়েছি"])).s, 200);
  const r = await row(c.id);
  assert.deepEqual([r.outcome, r.outcome_amount, r.brief.said, r.review], ["payment_reported", 8000, 8000, "open"]);
  assert.deepEqual(await money(b), ["OPEN", 20000, 8000], "a yes is not a payment");
  assert.equal((await one("SELECT matched FROM payments WHERE id=$1", [b.payment])).matched, false);
  assert.equal((await pending(b))!.check!.said, 8000);
  assert.equal((await review(c.id, { decision: "apply" })).s, 200);
  assert.deepEqual(await money(b), ["OPEN", 20000, 8000], "Got it changes no money either");
  assert.equal((await one("SELECT count(*)::int n FROM payments WHERE invoice_id=$1", [b.invoice])).n, 1, "the shop's yes is not a second payment");
  assert.equal((await db.confirmCashPaymentAtomic(b.payment, 1)).ok, true, "the owner confirms it");
  assert.deepEqual(await money(b), ["OPEN", 12000, 0]);
});

test("the shop says another amount: the whole bill is paused, and the owner sees both", async () => {
  const b = await reported(), c = await dial(b);
  await end(c, [me, "না, আমি দশ হাজার দিয়েছি", "হ্যাঁ"]);
  const r = await row(c.id);
  assert.deepEqual([r.outcome, r.outcome_amount, r.brief.said], ["dispute", 10000, 10000]); assert.ok(r.protected_at);
  assert.deepEqual(await money(b), ["DISPUTED", 20000, 8000]);
  const d = await one("SELECT * FROM disputes WHERE invoice_id=$1", [b.invoice]);
  assert.equal(d.category, "MISSING_PAYMENT"); assert.match(d.reason, /it gave ৳10,000\. We wrote down ৳8,000\. “না, আমি দশ হাজার দিয়েছি”/);
  const p = (await pending(b))!; assert.deepEqual([p.amount, p.check!.said, !!p.dispute], [8000, 10000, true]);
  assert.equal((await db.confirmCashPaymentAtomic(b.payment, 1)).ok, false, "disputed cash is not confirmed");
  const v = (await calls.aiCallsForInvoice(1, b.invoice))[0]!; assert.deepEqual([v.cash, v.said, v.cashWrong], [8000, 10000, true]);
  assert.match((await callHistory(1)).find((h) => h.key === `a${c.id}`)!.result, /does not match/);
});

test("nothing given, and not right without an amount", async () => {
  const a = await reported(), c1 = await dial(a); await end(c1, [me, "আমি কোনো টাকা দেই নাই", "হ্যাঁ"]);
  let r = await row(c1.id); assert.deepEqual([r.outcome, r.outcome_amount, r.brief.said], ["dispute", null, 0]);
  assert.match((await one("SELECT reason FROM disputes WHERE invoice_id=$1", [a.invoice])).reason, /it gave nothing/); assert.equal((await pending(a))!.check!.said, 0);
  const b = await reported(), c2 = await dial(b); await end(c2, [me, "না", "না", "না", "না"]);
  r = await row(c2.id); assert.deepEqual([r.outcome, r.outcome_amount, r.brief.said ?? null], ["dispute", null, null]);
  assert.equal((await money(b))[0], "DISPUTED"); assert.equal((await calls.aiCallsForInvoice(1, b.invoice))[0]!.cashWrong, true);
});

test("an amount that was not read back counts for nothing", async () => {
  for (const lines of [[me, "না, আমি দশ হাজার দিয়েছি"], [me, "না"], [me]]) {
    const b = await reported(), c = await dial(b); await end(c, lines);
    const r = await row(c.id); assert.deepEqual([r.outcome, r.outcome_amount, r.brief.said ?? null], ["hung_up", null, null]);
    assert.deepEqual(await money(b), ["OPEN", 20000, 8000]); assert.equal((await pending(b))!.check!.said, null);
    assert.equal((await review(c.id, { decision: "apply" })).s, 200, "no date is asked for");
  }
});

test("only the owner may ask, stop or put away a cash check", async () => {
  const b = await reported();
  for (const x of [staff, accountant]) assert.match((await ask(b, x.cookie)).b.error, /Only the owner/);
  assert.equal((await ask(b, sr.cookie)).s, 403); assert.equal((await ask(b, stranger.cookie)).s, 404);
  const s = await ask(b); assert.equal(s.s, 201);
  for (const x of [staff, accountant]) for (const decision of ["cancel", "apply", "dismiss"]) assert.match((await review(s.b.id, { decision }, x.cookie)).b.error, /Only the owner/, decision);
  assert.equal((await review(s.b.id, { decision: "cancel" }, sr.cookie)).s, 403, "an SR cannot stop the check of their own entry");
  assert.equal((await review(s.b.id, { decision: "cancel" }, stranger.cookie)).s, 404);
  const c = (await station({ action: "claim" })).b.call; await end(c, [me, "না, আমি দশ হাজার দিয়েছি", "হ্যাঁ"]);
  assert.equal((await review(c.id, { decision: "apply" }, sr.cookie)).s, 403);
  assert.equal((await row(c.id)).review, "open");
});

test("cash that is already decided is not asked about, also when it is decided while the call waits", async () => {
  const b = await reported(); assert.equal((await db.confirmCashPaymentAtomic(b.payment, 1)).ok, true);
  assert.match((await ask(b)).b.error, /already confirmed or rejected/);
  const d = await reported(), s = await ask(d); assert.equal(s.s, 201);
  assert.equal((await db.rejectPendingCash(1, owner.id, d.payment, "Wrong amount")).status, 200);
  assert.equal((await station({ action: "claim" })).b.call, null);
  assert.match((await row(s.b.id)).status_note, /already confirmed or rejected/);
  const x = await reported(), y = await reported();
  assert.equal((await ask(x, owner.cookie, { paymentId: y.payment })).s, 409, "another bill's cash");
  for (const paymentId of [null, "1", 0, -1, 1.5]) assert.equal((await ask(x, owner.cookie, { paymentId })).s, 409);
});

test("the ordinary call stays blocked while cash waits, and every contact rule holds for this one", async () => {
  const b = await reported();
  assert.match((await http("", { invoiceId: b.invoice, key: randomUUID(), distributorSpoken: "করিম", shopSpoken: "রহিম" }, { cookie: owner.cookie })).b.error, /Waiting for verification/);
  assert.match((await ask(await reported(8000, false))).b.error, /No call permission/);
  const stop = await reported(); await db.setPermission(stop.shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  assert.match((await ask(stop)).b.error, /asked not to be contacted/);
  const held = await reported(); await db.openDispute(held.invoice, "wrong bill", "OTHER"); assert.match((await ask(held)).b.error, /Disputed/);
  const s = await ask(b); assert.equal(s.s, 201); const c = (await station({ action: "claim" })).b.call; await end(c, [me, "আমাকে আর ফোন করবেন না"]);
  assert.equal((await one("SELECT calls_allowed FROM shop_permissions WHERE shop_id=$1", [b.shop])).calls_allowed, false);
  assert.deepEqual(await money(b), ["OPEN", 20000, 8000]);
});

test("once the owner has decided the cash, the shop's yes no longer waits for review", async () => {
  const b = await reported(), c = await dial(b); await end(c, [me, "হ্যাঁ"]); assert.equal((await row(c.id)).review, "open");
  await db.confirmCashPaymentAtomic(b.payment, 1); await calls.sweepAiCalls();
  assert.equal((await row(c.id)).review, "applied");
});

test("another problem than the cash is shown as that problem, with their words", async () => {
  const b = await reported(), c = await dial(b); await end(c, [me, "মাল নষ্ট ছিল"]);
  const p = (await pending(b))!; assert.deepEqual([p.check!.said, p.check!.disputed], [null, false]); assert.match(p.dispute!.reason, /মাল নষ্ট ছিল/);
  assert.equal((await calls.aiCallsForInvoice(1, b.invoice))[0]!.cashWrong, false);
  const d = await reported(); await end(await dial(d), [me, "না, আমি দশ হাজার দিয়েছি", "হ্যাঁ"]); assert.equal((await pending(d))!.check!.disputed, true);
});

test("cash decided while they were speaking: the owner is still told what the shop said", async () => {
  const a = await reported(), c1 = await dial(a); assert.equal((await db.rejectPendingCash(1, owner.id, a.payment, "Not received")).status, 200);
  await end(c1, [me, "হ্যাঁ, দিয়েছি"]); await calls.sweepAiCalls();
  assert.equal((await row(c1.id)).review, "open", "rejected, yet the shop says it gave it"); assert.equal((await calls.aiCallsForToday(1)).find((x) => x.id === c1.id)!.decided, "rejected");
  const b = await reported(20000), c2 = await dial(b); await db.confirmCashPaymentAtomic(b.payment, 1); assert.equal((await money(b))[0], "SETTLED");
  await end(c2, [me, "না, আমি দশ হাজার দিয়েছি", "হ্যাঁ"]);
  const v = (await calls.aiCallsForToday(1)).find((x) => x.id === c2.id)!; assert.deepEqual([v.outcome, v.applied, v.billOpen, v.decided, v.said], ["dispute", false, false, "confirmed", 10000]);
  assert.equal((await review(c2.id, { decision: "apply" })).s, 200); assert.equal((await money(b))[0], "SETTLED");
});

test("a later cancelled call does not hide the answer the shop gave", async () => {
  const b = await reported(), c = await dial(b); await end(c, [me, "হ্যাঁ, দিয়েছি"]); await review(c.id, { decision: "apply" });
  const s = await ask(b); assert.equal(s.s, 201, JSON.stringify(s.b)); assert.equal((await pending(b))!.check!.status, "scheduled");
  await review(s.b.id, { decision: "cancel" }); assert.equal((await pending(b))!.check!.said, 8000);
  const d = await reported(), t = await ask(d); await review(t.b.id, { decision: "cancel" }); assert.equal((await pending(d))!.check, null, "nobody was called");
});

test("permission withdrawn during the call: what they disputed is still filed, and the opt-out stays", async () => {
  const b = await reported(), c = await dial(b); await db.setPermission(b.shop, false, { capturedBy: "retailer", channel: "retailer-link" });
  await end(c, [me, "না, আমি দশ হাজার দিয়েছি", "হ্যাঁ"]);
  assert.ok((await row(c.id)).protected_at); assert.equal((await money(b))[0], "DISPUTED");
  assert.equal((await one("SELECT calls_allowed FROM shop_permissions WHERE shop_id=$1", [b.shop])).calls_allowed, false);
});
