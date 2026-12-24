// Automated Bangla calls: scheduling, the dial-time check, what a calling
// station may report, and staff review. No call is placed here; the station's
// messages are sent by hand.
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
const { schema, db } = await setupTestSchema("ai_calls", { disposable: true });
after(async () => { await teardownTestSchema(schema, db); });
const pool = db.getPool();
const auth = await import("../lib/auth.ts");
const calls = await import("../lib/ai-call/calls.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { addDaysISO } = await import("../lib/date-input.ts");
const { billWords, amountWords, readAmount, dateWords } = await import("../lib/ai-call/bangla.mjs");
const { banglaName } = await import("../lib/ai-call/names.mjs");
const { decideProposalAsRetailer } = await import("../lib/commitments.ts");
const { exportWorkspace } = await import("../lib/intelligence-db.ts");
const today = dhakaTodayISO();

type Out = { s: number; b: Record<string, any> };
async function http(route: string, method: string, body?: unknown, o: { cookie?: string; headers?: Record<string, string>; id?: number; query?: string; noCsrf?: boolean } = {}): Promise<Out> {
  const m = await import(`../app/api/ai-calls${route}/route.ts`) as Record<string, (r: Request, c?: unknown) => Promise<Response>>;
  const init = { method, headers: { ...o.headers, ...(o.cookie && { cookie: o.cookie }) }, body: body === undefined ? undefined : JSON.stringify(body) };
  const r = await m[method]!(new Request(`http://localhost/api/ai-calls${o.query ?? ""}`, o.noCsrf ? init : withCsrf(init)), { params: Promise.resolve({ id: String(o.id) }) });
  return { s: r.status, b: await r.json() };
}
async function session(name: string, role: string, dist: number) {
  const hash = auth.hashPassword("passw0rd1"), id = await db.createUser(name, hash, role, dist), t = auth.newSessionToken();
  await db.setUserPassword(id, hash, new Date().toISOString());
  await db.createSession(id, auth.hashToken(t), new Date(Date.now() + 8 * 3600e3).toISOString());
  return { id, cookie: `${auth.SESSION_COOKIE}=${t}` };
}
const other = Number((await pool.query("INSERT INTO distributors(name) VALUES('Other Traders') RETURNING id")).rows[0].id);
await pool.query("UPDATE distributors SET status='approved'");
const staff = await session("ai-owner", "admin", 1), stranger = await session("ai-other", "admin", other), sr = await session("ai-sr", "sr", 1);
let seq = 0;
async function bill(amount = 15000, dist = 1, permission = true) {
  seq++;
  const shop = await db.createShop(`AI Shop ${seq}`, `017120${String(seq).padStart(5, "0")}`, 900000, dist);
  if (permission) await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  return { shop, invoice: await db.createInvoice(shop, `INV-10${seq}`, amount, addDaysISO(today, -5)) };
}
const names = { distributorSpoken: "করিম ট্রেডার্স", shopSpoken: "রহিম স্টোর" };
const schedule = (invoice: number, more: object = {}, cookie = staff.cookie) => http("", "POST", { invoiceId: invoice, key: randomUUID(), ...names, ...more }, { cookie });
const station = (body: object, secret: string | null = SECRET) => http("/station", "POST", body, { headers: secret === null ? {} : { "x-ai-call-secret": secret }, noCsrf: true });
const review = (id: number, body: object, cookie = staff.cookie) => http("/[id]", "POST", body, { cookie, id });
const row = async (id: number) => (await pool.query("SELECT *, outcome_date::text AS day FROM ai_calls WHERE id=$1", [id])).rows[0];
const one = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0];
async function dial(invoice: number) {
  const s = await schedule(invoice); assert.equal(s.s, 201, JSON.stringify(s.b));
  const c = await station({ action: "claim" }); assert.equal(c.b.call?.id, s.b.id, `not dialled: ${(await row(s.b.id)).status_note}`);
  return c.b.call as { id: number; lease: string; brief: Record<string, any> };
}
const say = (...lines: (string | null)[]) => lines.map((l) => (l === null ? { silent: true } : { heard: [l] }));
const end = (c: { id: number; lease: string }, turns: object[], more: object = {}) => station({ action: "report", id: c.id, lease: c.lease, end: "Completed", turns, ...more });
const friday = addDaysISO(today, 3), promise = () => say("হ্যাঁ, আমি মালিক", `${dateWords(friday)} পাঁচ হাজার টাকা দেব`, "হ্যাঁ, ঠিক আছে");

test("a normal call: scheduled, dialled, proposal, approved, then only the retailer confirms", async () => {
  const { shop, invoice } = await bill();
  const c = await dial(invoice);
  assert.deepEqual(Object.keys(c.brief).sort(), ["balance", "distributor", "latestDate", "number", "shop", "today"], "the station gets nothing else: no phone number, no other bill");
  assert.equal(c.brief.balance, 15000);
  assert.equal((await station({ action: "report", id: c.id, lease: c.lease, status: "ringing" })).b.cancel, false);
  await station({ action: "report", id: c.id, lease: c.lease, status: "connected", turns: promise().slice(0, 1) });
  let v = (await http("", "GET", undefined, { cookie: staff.cookie, query: `?invoiceId=${invoice}` })).b;
  assert.equal(v.calls[0].status, "connected"); assert.equal(v.station, "ready"); assert.equal(v.calls[0].lines.at(-2).text, "হ্যাঁ, আমি মালিক");
  assert.equal((await end(c, promise())).s, 200);
  let r = await row(c.id);
  assert.deepEqual([r.status, r.outcome, r.outcome_amount, r.day, r.review], ["completed", "proposal", 5000, friday, "open"]);
  assert.deepEqual(r.events.map((e: any) => e.status), ["scheduled", "calling", "ringing", "connected", "completed"]);
  assert.equal(await one("SELECT 1 FROM commitment_proposals WHERE invoice_id=$1", [invoice]), undefined, "nothing exists before staff approve");
  const a = await review(c.id, { decision: "apply", amount: 14000 });
  assert.equal(a.s, 200, JSON.stringify(a.b));
  const p = await one("SELECT * FROM commitment_proposals WHERE invoice_id=$1", [invoice]);
  assert.deepEqual([p.amount, p.status, p.channel, p.recorded_by, p.retailer_said_yes], [5000, "awaiting_retailer", "phone", staff.id, true], "staff cannot change what was heard");
  assert.equal(await one("SELECT 1 FROM promises WHERE invoice_id=$1", [invoice]), undefined);
  assert.equal((await one("SELECT count(*)::int n FROM contact_events WHERE shop_id=$1 AND outcome IN ('allowed','reported')", [shop])).n, 1, "one call counts once");
  assert.equal((await review(c.id, { decision: "apply" })).b.duplicate, true);
  assert.equal((await one("SELECT count(*)::int n FROM commitment_proposals WHERE invoice_id=$1", [invoice])).n, 1);
  assert.equal((await decideProposalAsRetailer(shop, p.id, "confirm", "retailer-link")).status, 201);
  assert.match((await schedule(invoice)).b.error, /confirmed commitment/);
});

test("the station cannot claim a result: DueMate works it out from what was heard", async () => {
  const { invoice } = await bill(), c = await dial(invoice);
  await end(c, say("হ্যাঁ, আমি মালিক", "পরে ফোন করেন"), { outcome: { outcome: "proposal", amount: 15000, date: friday }, amount: 15000 });
  const r = await row(c.id);
  assert.deepEqual([r.outcome, r.outcome_amount], ["callback_requested", null]);
  assert.equal((await review(c.id, { decision: "apply" })).s, 400, "a callback needs a day");
  assert.equal((await review(c.id, { decision: "apply", date: addDaysISO(today, 1) })).s, 200);
  assert.equal((await one("SELECT result FROM follow_up_reviews WHERE invoice_id=$1", [invoice])).result, "callback");
  assert.match((await schedule(invoice)).b.error, /Staff review scheduled/);
});

test("a proposal needs the read-back yes", async () => {
  const { invoice } = await bill(), c = await dial(invoice);
  await end(c, promise().slice(0, 2));
  const r = await row(c.id);
  assert.deepEqual([r.outcome, r.outcome_amount, r.day], ["hung_up", null, null]);
});

test("a stop request takes effect at once, even when the call then fails or the station is lost", async () => {
  for (const how of ["completed", "failed", "progress only", "late"] as const) {
    const { shop, invoice } = await bill(), c = await dial(invoice), turns = say("হ্যাঁ, আমি মালিক", "আমাকে আর ফোন করবেন না");
    if (how === "late") { await station({ action: "report", id: c.id, lease: c.lease, status: "connected", turns: turns.slice(0, 1) }); await pool.query("UPDATE ai_calls SET lease_until=now()-interval '1 second' WHERE id=$1", [c.id]); await calls.sweepAiCalls(); assert.equal((await row(c.id)).status, "failed"); }
    if (how === "progress only") await station({ action: "report", id: c.id, lease: c.lease, status: "connected", turns });
    else await end(c, turns, how === "failed" ? { end: "Failed" } : {});
    const p = await one("SELECT * FROM shop_permissions WHERE shop_id=$1", [shop]);
    assert.equal(p.calls_allowed, false, how); assert.equal(p.channel, "retailer-phone"); assert.equal(p.captured_by, `ai-call:${c.id}`);
    if (how === "progress only") { await pool.query("UPDATE ai_calls SET lease_until=now()-interval '1 second' WHERE id=$1", [c.id]); await calls.sweepAiCalls(); }
    const r = await row(c.id);
    assert.equal(r.outcome, "contact_declined", how); assert.ok(r.protected_at); assert.equal(r.review, "open");
    assert.equal((await review(c.id, { decision: "dismiss" })).b.state, "applied", "it can only be acknowledged");
    assert.equal((await one("SELECT count(*)::int n FROM follow_up_reviews WHERE invoice_id=$1", [invoice])).n, 1);
    assert.match((await schedule(invoice)).b.error, /asked not to be contacted/);
  }
});

test("a dispute is filed with its kind, their words and the amount they said, and the bill's amount stays", async () => {
  for (const [words, category, amount] of [["পাঁচশো টাকার মাল নষ্ট ছিল", "DAMAGED_OR_MISSING", 500], ["হিসাব মিলছে না", "WRONG_AMOUNT", null], ["বিলটা ভুল আছে", "OTHER", null], ["দুইটা কার্টন ভাঙা ছিল", "DAMAGED_OR_MISSING", null], ["বিলে ভুল আছে, দাম বেশি ধরছেন", "WRONG_CHARGE", null]] as const) {
    const a = await bill(), before = await one("SELECT amount FROM invoices WHERE id=$1", [a.invoice]), c = await dial(a.invoice);
    await end(c, say("হ্যাঁ, আমি মালিক", words));
    const d = await one("SELECT category, reason, disputed_amount FROM disputes WHERE invoice_id=$1", [a.invoice]), r = await row(c.id);
    assert.deepEqual([d.category, r.outcome, r.outcome_amount], [category, "dispute", amount], words);
    assert.ok(d.reason.includes(words)); assert.equal(/Amount they mentioned: ৳500/.test(d.reason), amount !== null);
    assert.equal(d.disputed_amount, before.amount, "the whole bill is held, never only the amount heard on a call");
    assert.deepEqual(await one("SELECT amount FROM invoices WHERE id=$1", [a.invoice]), before);
  }
});

test("a dispute freezes the bill at once; a request for a person pauses it", async () => {
  const a = await bill(), c = await dial(a.invoice);
  await end(c, say("হ্যাঁ, আমি মালিক", "বিলটা ভুল আছে, এত টাকা হবে না"));
  assert.equal((await one("SELECT status FROM invoices WHERE id=$1", [a.invoice])).status, "DISPUTED");
  assert.match((await one("SELECT reason FROM disputes WHERE invoice_id=$1", [a.invoice])).reason, /এত টাকা হবে না/);
  const b = await bill(), d = await dial(b.invoice);
  await end(d, say("মানুষের সাথে কথা বলব"));
  assert.equal((await one("SELECT status FROM invoices WHERE id=$1", [b.invoice])).status, "RETAILER_HOLD");
  for (const x of [a, b]) assert.equal((await schedule(x.invoice)).s, 409);
});

test("a spoken payment is a report: no money moves", async () => {
  const { invoice } = await bill(), c = await dial(invoice);
  await end(c, say("হ্যাঁ, আমি মালিক", "আমি গত সপ্তাহে তিন হাজার টাকা দিয়ে দিয়েছি"));
  assert.equal((await row(c.id)).outcome, "payment_reported");
  assert.equal((await review(c.id, { decision: "apply" })).s, 200);
  assert.equal(await one("SELECT 1 FROM payments WHERE invoice_id=$1", [invoice]), undefined);
  assert.equal(Number((await one("SELECT accounting_remainder r FROM invoice_financial_state WHERE id=$1", [invoice])).r), 15000);
});

test("everything that must block a call blocks it when scheduling", async () => {
  const no = async (setup: (b: { shop: number; invoice: number }) => Promise<unknown>, why: RegExp, b?: { shop: number; invoice: number }) => {
    const x = b ?? await bill(); await setup(x); const r = await schedule(x.invoice); assert.equal(r.s, 409, String(why)); assert.match(r.b.error, why);
  };
  await no(async () => {}, /permission/i, await bill(15000, 1, false));
  await no((x) => db.setPermission(x.shop, false, { capturedBy: "retailer", channel: "retailer-link" }), /asked not to be contacted/);
  await no((x) => db.openDispute(x.invoice, "Goods missing"), /Disputed/);
  await no((x) => pool.query("UPDATE shops SET phone='abc' WHERE id=$1", [x.shop]), /phone number/);
  await no((x) => pool.query("INSERT INTO contact_events(distributor_id,shop_id,invoice_id,event_type,actor,outcome) SELECT 1,$1,$2,'phone_call','t','allowed' FROM generate_series(1,3)", [x.shop, x.invoice]), /Contact policy/);
  await no(async () => {}, /too large/, await bill(20_000_000));
  process.env.CALL_HOURS_START = "09:00"; process.env.CALL_HOURS_END = "20:00";
  try {
    const x = await bill(), tomorrow = addDaysISO(today, 1);
    assert.match((await schedule(x.invoice, { at: `${tomorrow}T21:00:00+06:00` })).b.error, /Contact policy/);
    assert.equal((await schedule(x.invoice, { at: `${tomorrow}T10:00:00+06:00` })).s, 201, "judged at the time of the call, not now");
    await pool.query("UPDATE ai_calls SET status='cancelled' WHERE status='scheduled'");
  } finally { process.env.CALL_HOURS_START = process.env.CALL_HOURS_END = "00:00"; }
});

test("bad input is refused", async () => {
  const { invoice } = await bill();
  for (const m of [{ at: "nonsense" }, { at: new Date(Date.now() - 3600e3).toISOString() }, { at: new Date(Date.now() + 8 * 864e5).toISOString() }, { key: "x" }, { shopSpoken: "12345" }, { distributorSpoken: "" }, { invoiceId: "1" }, { invoiceId: 1e12 }])
    assert.equal((await schedule(invoice, m)).s, 400, JSON.stringify(m));
  assert.equal((await http("", "POST", { invoiceId: invoice, key: randomUUID(), ...names }, { cookie: staff.cookie, noCsrf: true })).s, 403);
});

test("the last check, just before dialling, wins", async () => {
  for (const [change, why] of [
    [(x: any) => db.setPermission(x.shop, false, { capturedBy: "retailer", channel: "retailer-link" }), /asked not to be contacted/],
    [(x: any) => db.openDispute(x.invoice, "Wrong amount"), /Disputed/],
    [(x: any) => pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [x.invoice]), /Nothing is owed/],
  ] as const) {
    const x = await bill(), s = await schedule(x.invoice); await change(x);
    assert.equal((await station({ action: "claim" })).b.call, null);
    const r = await row(s.b.id); assert.equal(r.status, "cancelled"); assert.match(r.status_note, why); assert.equal(r.dialled_at, null); assert.equal(r.review, null);
    assert.equal((await one("SELECT count(*)::int n FROM contact_events WHERE shop_id=$1 AND outcome='allowed'", [x.shop])).n, 0);
  }
});

test("one call only: double click, two staff, two stations, and never a redial", async () => {
  const { invoice, shop } = await bill(), key = randomUUID();
  const both = await Promise.all([schedule(invoice, { key }), schedule(invoice, { key }), schedule(invoice)]);
  assert.equal((await one("SELECT count(*)::int n FROM ai_calls WHERE shop_id=$1", [shop])).n, 1, JSON.stringify(both));
  const got = (await Promise.all([1, 2, 3].map(() => station({ action: "claim" })))).filter((r) => r.b.call);
  assert.equal(got.length, 1);
  const c = got[0]!.b.call;
  await pool.query("UPDATE ai_calls SET lease_until=now()-interval '1 second' WHERE id=$1", [c.id]);
  assert.equal((await station({ action: "claim" })).b.call, null);
  const r = await row(c.id); assert.equal(r.status, "failed"); assert.match(r.status_note, /unknown/); assert.equal(r.outcome, null);
  await assert.rejects(pool.query("UPDATE ai_calls SET status='scheduled' WHERE id=$1", [c.id]), /cannot be rewritten/);
  assert.match((await schedule(invoice)).b.error, /Review the last AI call/);
});

test("unanswered calls: nothing invented, limit not used up, at most two a day", async () => {
  const { invoice, shop } = await bill();
  for (const [said, status] of [["No answer", "no_answer"], ["Busy", "busy"]]) {
    const c = await dial(invoice);
    await station({ action: "report", id: c.id, lease: c.lease, status: "ringing" });
    await station({ action: "report", id: c.id, lease: c.lease, end: said });
    const r = await row(c.id); assert.deepEqual([r.status, r.outcome, r.connected_at, r.review, r.transcript], [status, null, null, "open", null], "no words are shown for a call nobody heard");
    assert.equal((await review(c.id, { decision: "dismiss" })).s, 200);
  }
  assert.equal((await one("SELECT count(*)::int n FROM contact_events WHERE shop_id=$1 AND outcome IN ('allowed','reported')", [shop])).n, 0);
  assert.match((await schedule(invoice)).b.error, /already called 2 times/);
});

test("a phone that was not connected uses up neither the day's calls nor the weekly limit", async () => {
  const { invoice } = await bill();
  for (let k = 0; k < 3; k++) {
    const c = await dial(invoice);
    await station({ action: "report", id: c.id, lease: c.lease, end: "Not reachable" });
    assert.equal((await row(c.id)).status, "unreachable"); assert.equal((await review(c.id, { decision: "dismiss" })).s, 200);
  }
});

test("while the phone is away nothing is claimed, the screen says why, and the call starts when it returns", async () => {
  const { invoice } = await bill(), s = await schedule(invoice);
  assert.equal((await station({ action: "claim", waits: "phone" })).b.call, null);
  let v = (await http("", "GET", undefined, { cookie: staff.cookie, query: `?invoiceId=${invoice}` })).b;
  assert.equal(v.station, "phone"); assert.equal(v.calls[0].status, "scheduled"); assert.equal((await row(s.b.id)).dialled_at, null);
  assert.equal((await station({ action: "claim" })).b.call.id, s.b.id);
  assert.equal((await row(s.b.id)).status_note, null);
  await station({ action: "report", id: s.b.id, lease: (await row(s.b.id)).lease, end: "Not reachable" }); await review(s.b.id, { decision: "dismiss" });
  // Never came back: cancelled with the true reason, and Today says so once.
  const t = await schedule(invoice); await station({ action: "claim", waits: "phone" });
  await pool.query("UPDATE ai_calls SET scheduled_for=now()-interval '20 minutes' WHERE id=$1", [t.b.id]);
  await station({ action: "claim", waits: "phone" });
  const r = await row(t.b.id); assert.deepEqual([r.status, r.dialled_at, r.review], ["cancelled", null, null]); assert.match(r.status_note, /phone was not connected/);
  const onToday = async () => (await http("", "GET", undefined, { cookie: staff.cookie })).b.calls.filter((c: { id: number }) => c.id === t.b.id).length;
  assert.equal(await onToday(), 1);
  await pool.query("UPDATE ai_calls SET ended_at=now()-interval '1 day' WHERE id=$1", [t.b.id]); assert.equal(await onToday(), 1, "an evening call is still there in the morning");
  const u = await schedule(invoice); assert.equal(await onToday(), 0, "gone once it is planned again");
  await review(u.b.id, { decision: "cancel" });
  assert.equal((await http("", "GET", undefined, { cookie: staff.cookie })).b.calls.filter((c: { id: number }) => c.id === u.b.id).length, 0, "staff's own cancel is not news");
});

test("answered and hung up between two reports: a real call, not a station failure", async () => {
  const { invoice } = await bill(), c = await dial(invoice);
  assert.equal((await end(c, [], { status: "connected" })).s, 200);
  const r = await row(c.id); assert.deepEqual([r.status, r.outcome, r.review], ["completed", "hung_up", "open"]); assert.ok(r.connected_at);
});

test("a call cut off by closing the calling computer comes to Today; a dispute on a bill already paused can be closed", async () => {
  const a = await bill(), c = await dial(a.invoice);
  await station({ action: "report", id: c.id, lease: c.lease, status: "connected", end: "Cancelled", turns: promise().slice(0, 2), note: "The calling computer was closed before the call ended." });
  let r = await row(c.id); assert.deepEqual([r.status, r.outcome, r.review], ["cancelled", null, "open"]);
  const b = await bill(), d = await dial(b.invoice);
  await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [b.invoice]);
  await end(d, say("হ্যাঁ, আমি মালিক", "বিলটা ভুল আছে"));
  r = await row(d.id); assert.deepEqual([r.outcome, r.protected_at, r.review], ["dispute", null, "open"]);
  assert.equal((await review(d.id, { decision: "apply" })).s, 200); assert.equal((await row(d.id)).review, "dismissed");
});

test("a late station does not call at a surprising hour", async () => {
  const { invoice } = await bill(), s = await schedule(invoice);
  await pool.query("UPDATE ai_calls SET scheduled_for=now()-interval '20 minutes' WHERE id=$1", [s.b.id]);
  assert.equal((await station({ action: "claim" })).b.call, null);
  assert.match((await row(s.b.id)).status_note, /not running/);
});

test("cancel: before the call, and during it", async () => {
  const { invoice } = await bill(), s = await schedule(invoice);
  assert.equal((await review(s.b.id, { decision: "cancel" })).b.state, "cancelled");
  const c = await dial(invoice); await review(c.id, { decision: "cancel" });
  assert.equal((await station({ action: "report", id: c.id, lease: c.lease, status: "ringing" })).b.cancel, true);
  await station({ action: "report", id: c.id, lease: c.lease, end: "Cancelled" });
  assert.deepEqual([(await row(c.id)).status, (await row(c.id)).review], ["cancelled", null]);
  assert.equal((await review(c.id, { decision: "cancel" })).s, 409);
});

test("a balance that changed after the call cannot be approved on the old figure", async () => {
  const { invoice } = await bill(), c = await dial(invoice); await end(c, promise());
  await db.recordPayment(invoice, 14000, "CASH", { matched: true } as never).catch(() => pool.query("UPDATE invoices SET balance_version=balance_version+1 WHERE id=$1", [invoice]));
  const v = (await http("", "GET", undefined, { cookie: staff.cookie, query: `?invoiceId=${invoice}` })).b.calls[0];
  assert.equal(v.changed, true);
  assert.equal((await review(c.id, { decision: "apply" })).s, 409);
  assert.equal((await row(c.id)).review, "open", "a refused approval leaves the card in place");
  assert.equal((await review(c.id, { decision: "dismiss" })).b.state, "dismissed");
});

test("the third allowed call of the week can still be approved, also after contact hours", async () => {
  const { invoice, shop } = await bill();
  await pool.query("INSERT INTO contact_events(distributor_id,shop_id,invoice_id,event_type,actor,outcome,created_at) SELECT 1,$1,$2,'phone_call','t','allowed',now()-interval '2 days' FROM generate_series(1,2)", [shop, invoice]);
  const c = await dial(invoice); await end(c, promise());
  assert.equal((await review(c.id, { decision: "apply" })).s, 200);
  assert.match((await schedule((await db.createInvoice(shop, `INV-SECOND-${shop}`, 500, today)))).b.error, /Contact policy/, "and it did count");
});

test("another workspace sees and does nothing", async () => {
  const { invoice } = await bill(), c = await dial(invoice); await end(c, promise());
  assert.equal((await schedule(invoice, {}, stranger.cookie)).s, 404);
  assert.deepEqual((await http("", "GET", undefined, { cookie: stranger.cookie, query: `?invoiceId=${invoice}` })).b.calls, []);
  assert.deepEqual((await http("", "GET", undefined, { cookie: stranger.cookie })).b.calls, []);
  for (const decision of ["apply", "dismiss", "cancel"]) assert.equal((await review(c.id, { decision }, stranger.cookie)).s, 404);
  assert.equal((await http("", "GET", undefined, {})).s, 401);
  assert.equal((await schedule(invoice, {}, sr.cookie)).s, 403);
  const mine = JSON.stringify(await exportWorkspace(1)), theirs = JSON.stringify(await exportWorkspace(other));
  assert.match(mine, /রহিম স্টোর/); assert.doesNotMatch(theirs, /রহিম স্টোর/); assert.doesNotMatch(mine, new RegExp(c.lease));
});

test("the station address: secret, lease and shape", async () => {
  assert.equal((await station({ action: "claim" }, null)).s, 403);
  assert.equal((await station({ action: "claim" }, SECRET + "x")).s, 403);
  for (const s of ["", "short"]) { process.env.AI_CALL_STATION_SECRET = s; assert.equal((await station({ action: "claim" }, s)).s, 403); }
  const { invoice } = await bill();
  assert.equal((await schedule(invoice)).s, 404, "no secret: the feature does not exist");
  process.env.AI_CALL_STATION_SECRET = SECRET;
  const c = await dial(invoice);
  assert.equal((await end({ id: c.id, lease: randomUUID() }, promise())).s, 404);
  for (const m of [{ end: "Paid" }, { status: "completed" }, { turns: "x" }, { turns: Array(41).fill({ silent: true }) }, { turns: [{ heard: ["a".repeat(301)] }] }, { turns: [{ heard: [5] }] }, { end: "Completed", turns: [] }, { end: "Busy", turns: promise() }])
    assert.equal((await station({ action: "report", id: c.id, lease: c.lease, ...m })).s, 400, JSON.stringify(m).slice(0, 60));
  assert.equal((await row(c.id)).status, "calling");
  await end(c, promise()); assert.equal((await end(c, say("আমাকে আর ফোন করবেন না"))).b.duplicate, true);
  assert.equal((await row(c.id)).outcome, "proposal", "a second report changes nothing");
  await assert.rejects(pool.query("UPDATE ai_calls SET outcome_amount=1 WHERE id=$1", [c.id]), /cannot be rewritten/);
  await assert.rejects(pool.query("DELETE FROM ai_calls WHERE id=$1", [c.id]), /permanent/);
});

test("a real business never gets test-phone results", async () => {
  process.env.DUEMATE_DEMO_DATASET = "false";
  try { assert.equal((await schedule((await bill(15000, other)).invoice, {}, stranger.cookie)).s, 404); } finally { process.env.DUEMATE_DEMO_DATASET = "true"; }
});

test("conversations are erased after 90 days; the result stays", async () => {
  const { invoice } = await bill(), c = await dial(invoice); await end(c, promise());
  await pool.query("UPDATE ai_calls SET ended_at=now()-interval '91 days' WHERE id=$1", [c.id]); await calls.sweepAiCalls();
  const r = await row(c.id); assert.equal(r.transcript, null); assert.equal(r.outcome_amount, 5000);
});

test("names may be typed in English or Bangla; the voice always gets Bangla letters", async () => {
  for (const [en, b] of [["Rahim Store", "রহিম স্টোর"], ["Karim Traders", "করিম ট্রেডার্স"], ["M/S Haque & Sons Ltd.", "মেসার্স হক অ্যান্ড সন্স লিমিটেড"], ["TEST-E2E-20261221-2108 Shop", "টেস্ট ই ২ ই শপ"], ["DueMate sample distributor", "ডিউমেট স্যাম্পল ডিস্ট্রিবিউটর"], ["রহিম Store", "রহিম স্টোর"], ["রহিম স্টোর", "রহিম স্টোর"], ["20261221", ""]]) assert.equal(banglaName(en), b, en);
  for (const n of ["Tarek", "Zaman", "Nurul", "Shukla", "Quader", "Wahid", "Yasin", "Xyz", "O'Neil"]) assert.match(banglaName(n), /^[\u0980-\u09ff ]+$/, n);
  const a = await bill(), r = await schedule(a.invoice, { distributorSpoken: "Karim Traders", shopSpoken: "Rahim Store" });
  assert.equal(r.s, 201); assert.deepEqual((await one("SELECT brief FROM ai_calls WHERE invoice_id=$1", [a.invoice])).brief, { distributor: "করিম ট্রেডার্স", shop: "রহিম স্টোর" });
});

test("numbers the voice says", () => {
  assert.equal(billWords("INV-1042"), "এক শূন্য চার দুই"); assert.equal(billWords("2026/00012345"), "দুই তিন চার পাঁচ"); assert.equal(billWords("ABC"), null);
  for (const v of [100, 500, 15000, 99999, 100000, 120000, 250500, 1234567, 9999999]) assert.equal(readAmount(`${amountWords(v)} টাকা`), v, amountWords(v));
  assert.throws(() => amountWords(10_000_000));
});
