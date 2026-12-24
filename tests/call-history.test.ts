// Call history (lib/call-history.ts): every conversation once, only this
// workspace's, and every number on the page is the length of the list it opens.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
process.env.CALL_HOURS_START = process.env.CALL_HOURS_END = "00:00";
const { schema, db } = await setupTestSchema("call_history");
const pool = db.getPool();
const { callCounts, callHistory, callsPerDay, readCallFilter, CALLS_PER_PAGE, GROUPS } = await import("../lib/call-history.ts");
const { saveReview } = await import("../lib/follow-up.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { addDaysISO } = await import("../lib/date-input.ts");
const auth = await import("../lib/auth.ts");
const exportRoute = await import("../app/api/export/calls/route.ts");
after(() => teardownTestSchema(schema, db));

const today = dhakaTodayISO(), tomorrow = addDaysISO(today, 1);
let k = 0;
const workspace = async () => { const id = Number((await pool.query("INSERT INTO distributors(name,status) VALUES($1,'approved') RETURNING id", ["Calls " + ++k])).rows[0].id);
  return { id, user: await db.createUser("caller" + k, "x", "admin", id) }; };
const bill = async (dist: number, name = "Shop " + ++k) => {
  const shop = await db.createShop(name, "0181" + String(2000000 + ++k), 1000000, dist);
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  return { shop, invoice: await db.createInvoice(shop, "CH-" + ++k, 9000, addDaysISO(today, -5)) };
};
type B = Awaited<ReturnType<typeof bill>>;
const heard = async (w: { id: number; user: number }, b: B, body: object) => {
  const r = await saveReview(w.id, w.user, { invoiceId: b.invoice, version: Number((await pool.query("SELECT balance_version FROM invoices WHERE id=$1", [b.invoice])).rows[0].balance_version), key: randomUUID(), channel: "phone", identity: "verified", ...body }) as { status: number; error?: string };
  assert.equal(r.status, 201, r.error);
};
const visit = (w: { id: number; user: number }, b: B, outcome = "not_available", at = "now()") =>
  pool.query(`INSERT INTO field_visits(distributor_id,shop_id,recorded_by,outcome,created_at) VALUES($1,$2,$3,$4,${at})`, [w.id, b.shop, w.user, outcome]);
const ai = async (w: { id: number; user: number }, b: B, o: Record<string, unknown>) => {
  const row: Record<string, unknown> = { distributor_id: w.id, shop_id: b.shop, invoice_id: b.invoice, scheduled_by: w.user, request_key: randomUUID(), brief: "{}", scheduled_for: new Date(), ...o }, c = Object.keys(row);
  return (await pool.query(`INSERT INTO ai_calls(${c.join(",")}) VALUES(${c.map((_, n) => "$" + (n + 1)).join(",")}) RETURNING id, review_key`, Object.values(row))).rows[0] as { id: number; review_key: string };
};
const done = { status: "completed", dialled_at: new Date(), connected_at: new Date(Date.now() - 60_000), ended_at: new Date() };

test("calls by staff, visits and AI calls are each listed once, in plain words", async () => {
  const w = await workspace(), b = await bill(w.id);
  await heard(w, b, { result: "proposed", amount: 4000, proposedDate: tomorrow });
  await heard(w, await bill(w.id), { result: "missed", identity: "not_verified", date: tomorrow, channel: "visit" }); // a review and a visit, one event
  const talk = await ai(w, await bill(w.id), { ...done, outcome: "payment_reported", outcome_amount: 700, review: "open", transcript: JSON.stringify([{ who: "ai", text: "আসসালামু আলাইকুম" }, { who: "retailer", text: "দিয়ে দিয়েছি", alternatives: ["x"] }]) });
  await ai(w, await bill(w.id), { status: "scheduled", scheduled_for: new Date(Date.now() + 864e5) });
  await ai(w, await bill(w.id), { status: "cancelled", ended_at: new Date(), cancel_requested: true });
  await ai(w, await bill(w.id), { status: "no_answer", dialled_at: new Date(), ended_at: new Date(), review: "open" });
  const rows = await callHistory(w.id);
  assert.deepEqual(rows.map((r) => `${r.kind}: ${r.result}`).sort(), ["ai: Cancelled, no call was made", "ai: No answer", "ai: Planned", "ai: They say they paid", "staff: They offered", "visit: Shop closed, or owner not there"]);
  assert.equal(rows[0].planned, true, "the planned call is the newest");
  const said = rows.find((r) => r.id === talk.id && r.kind === "ai")!;
  assert.deepEqual(said.lines, [{ who: "ai", text: "আসসালামু আলাইকুম" }, { who: "retailer", text: "দিয়ে দিয়েছি" }]);
  assert.equal(said.review?.text, "Waiting for you"); assert.equal(said.amount, 700);
  const offer = rows.find((r) => r.kind === "staff")!;
  assert.equal(offer.amount, 4000); assert.equal(offer.date, tomorrow); assert.equal(offer.review?.text, "Waiting for the shop to confirm", "an offer is never shown as agreed");
  // Accepting the AI result writes a review with the call's key: still one row.
  await pool.query("INSERT INTO follow_up_reviews(invoice_id,distributor_id,actor_id,request_key,balance_version,result) SELECT invoice_id,$1,$2,review_key,1,'missed' FROM ai_calls WHERE id=$3", [w.id, w.user, talk.id]);
  assert.equal((await callHistory(w.id)).length, 6);
  // Planned and cancelled calls are not contacts.
  assert.deepEqual((await callsPerDay(w.id, today)).at(-1), { day: today, ai: 2, staff: 1, visit: 1 });
});

test("the day we chose to try again is never shown as something the shop said", async () => {
  const w = await workspace();
  await heard(w, await bill(w.id), { result: "missed", identity: "not_verified", date: tomorrow });
  const [row] = await callHistory(w.id);
  assert.equal(row.date, null); assert.equal(row.next, tomorrow);
});

test("planned calls are counted the same when one day is chosen, because their tab leaves the day out", async () => {
  const w = await workspace();
  await ai(w, await bill(w.id), { status: "scheduled", scheduled_for: new Date(Date.now() + 864e5) });
  assert.equal((await callCounts(w.id, { day: today })).kinds.planned, 1);
  assert.equal((await callHistory(w.id, { kind: "planned" })).length, 1);
});

test("another workspace's conversations never appear, in a list, a count or a chart", async () => {
  const mine = await workspace(), other = await workspace(), b = await bill(other.id);
  await heard(other, b, { result: "discussed" }); await visit(other, b); await ai(other, b, { ...done, outcome: "unclear", review: "open", transcript: "[]" });
  await pool.query("INSERT INTO calls(invoice_id,shop_id,twilio_sid,status) VALUES($1,$2,'CA1','completed')", [b.invoice, b.shop]);
  assert.equal((await callHistory(other.id)).length, 4);
  assert.deepEqual(await callHistory(mine.id), []); assert.deepEqual(await callHistory(-1), []);
  assert.equal((await callCounts(mine.id)).total, 0);
  assert.ok((await callsPerDay(mine.id, today)).every((d) => d.ai + d.staff + d.visit === 0));
});

test("pages follow each other without a gap or a repeat, newest first", async () => {
  const w = await workspace(), b = await bill(w.id);
  for (let n = 0; n < CALLS_PER_PAGE + 7; n++) await visit(w, b, "other", `now() - interval '${Math.floor(n / 3)} hours'`);
  const one = await callHistory(w.id, {}, 1), two = await callHistory(w.id, {}, 2);
  assert.equal(one.length, CALLS_PER_PAGE); assert.equal(two.length, 7);
  assert.equal(new Set([...one, ...two].map((r) => r.key)).size, CALLS_PER_PAGE + 7);
  assert.ok([...one, ...two].every((r, n, all) => !n || r.at <= all[n - 1].at));
});

test("every count is the length of the list it opens", async () => {
  const w = await workspace(), b = await bill(w.id, "রহিম 100% স্টোর"), c = await bill(w.id, "Karim");
  await heard(w, b, { result: "discussed" }); await heard(w, c, { result: "proposed", amount: 100, proposedDate: tomorrow });
  await heard(w, c, { result: "discussed", channel: "in_person", initiatedBy: "retailer" });
  for (const o of ["refused", "disputed", "other"]) await visit(w, b, o);
  await visit(w, c, "refused", "now() - interval '3 days'");
  await ai(w, b, { status: "scheduled", scheduled_for: new Date(Date.now() + 864e5) });
  await ai(w, c, { ...done, outcome: "hung_up", review: "dismissed" });
  await pool.query("INSERT INTO calls(invoice_id,shop_id,twilio_sid,status,outcome,history) VALUES($1,$2,'','failed','no_provider','[]'),($1,$2,'CA2','completed','a_new_word','not json')", [c.invoice, c.shop]);
  for (const f of [{}, { q: "karim" }, { q: "100%" }, { day: today }, { kind: "visit" as const }, { result: "talked" as const }, { q: "রহিম", day: today, kind: "visit" as const }]) {
    const n = await callCounts(w.id, f), of = async (x: object) => (await callHistory(w.id, { ...f, ...x })).length;
    assert.equal(await of({}), n.total, JSON.stringify(f));
    assert.equal(await of({ kind: undefined }), n.kinds.all);
    for (const kind of ["ai", "staff", "visit", "planned"] as const) assert.equal(await of({ kind, ...(kind === "planned" && { day: undefined }) }), n.kinds[kind], `${JSON.stringify(f)} ${kind}`); // the Planned tab opens without the day
    for (const g of GROUPS) assert.equal(await of({ result: g.key }), n.results[g.key], `${JSON.stringify(f)} ${g.key}`);
  }
  assert.equal((await callCounts(w.id, { q: "100%" })).kinds.visit, 3, "a percent sign is only a character");
  assert.equal((await callsPerDay(w.id, today)).reduce((n, d) => n + d.ai + d.staff + d.visit, 0), 9, "no planned call, and none that could not be placed");
});

test("the address cannot ask for anything that is not on the page", () => {
  assert.deepEqual(readCallFilter({ kind: "x'--", result: "all", day: "2026-02-31", q: "  " }), { kind: undefined, result: undefined, day: undefined, q: undefined });
  assert.equal(readCallFilter({ day: today }).day, today); assert.equal(readCallFilter({ q: ["a", "b"] }).q, undefined);
});

test("the file is for the owner and the accountant, and leaves out the words", async () => {
  const w = await workspace(), hash = auth.hashPassword("passw0rd1");
  await ai(w, await bill(w.id, "=Shop"), { ...done, outcome: "dispute", outcome_words: "গোপন কথা", review: "open", transcript: JSON.stringify([{ who: "retailer", text: "গোপন কথা" }]) });
  const get = async (role: string) => { const id = await db.createUser(`file-${role}`, hash, role, w.id), t = auth.newSessionToken(); await db.setUserPassword(id, hash, new Date().toISOString());
    await db.createSession(id, auth.hashToken(t), new Date(Date.now() + 36e5).toISOString()); return exportRoute.GET(new Request("http://localhost/api/export/calls", { headers: { cookie: `${auth.SESSION_COOKIE}=${t}` } })); };
  assert.equal((await get("staff")).status, 403); assert.equal((await get("sr")).status, 403);
  const text = await (await get("accountant")).text();
  assert.match(text, /'=Shop/); assert.match(text, /They say the bill is wrong/); assert.doesNotMatch(text, /গোপন/);
});

test("the page reads its workspace from the session and says what the words are", () => {
  const page = readFileSync(new URL("../app/dashboard/calls/page.tsx", import.meta.url), "utf8");
  assert.match(page, /dashboardSession\(\)/); assert.match(page, /Written by speech recognition, so words can be wrong; erased after 90 days/);
  assert.match(page, /An offer is not a promise until the shop confirms it/);
});
