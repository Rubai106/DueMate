// v0.26.0 — regression tests for the 13 reported defects (and the bugs
// found while fixing them). Each test names the issue it pins.
//  1  Groq HTTP 401 is reported honestly, with the Render fix
//  2  opted-out retailers cannot be contacted through UI or API
//  3  a dispute cannot be opened by an accidental single tap
//  4  the agreement receipt survives a later dispute decision
//  5  pending bKash payments are visible and never counted
//  6  the contact window (incl. 20:50) is one rule everywhere
//  7  allocations reconcile; over-recorded and unallocated cash are shown
//  8  an invalid phone blocks calls and shows the correction path
//  9  copying a bill link confirms honestly
// 10  close-out refuses reversed / future periods
// 11  bKash wording never calls a pending payment paid
// 12  the queue order is exactly the stated rule
// 13  Settings and Practice read one AI status
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("regress_0260");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const { hashPassword } = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const { saveReview } = await import("../lib/follow-up.ts");
const cw = await import("../lib/contact-window.ts");
const { contactStatusForShops, buildContactStatus } = await import("../lib/contact-status.ts");
const { evaluateCollectionPolicy } = await import("../lib/intelligence-db.ts");
const { shopRecords } = await import("../lib/shop-profile.ts");
const { buildInvoiceEvidence } = await import("../lib/evidence.ts");
const { orderWorklist, ORDER_RULE } = await import("../lib/worklist.ts");
const groq = await import("../lib/groq.ts");
const { aiAssistanceStatus, integrationStatus } = await import("../lib/integrations.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const linksRoute = await import("../app/api/retailer/links/route.ts");
const groqTestRoute = await import("../app/api/workspace/groq-test/route.ts");
const contactRulesRoute = await import("../app/api/workspace/contact-rules/route.ts");
const closeOutRoute = await import("../app/api/close-out/route.ts");
const disputeRoute = await import("../app/api/retailer/dispute/route.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
async function retailerSessionCookie(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${await retailerLinks.createRetailerSessionToken(shopId)}`;
}

const plus = (n: number) => { const d = new Date(dhakaTodayISO() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};
async function user(username: string, role: string) {
  const id = (await pool.query(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,1,now()) RETURNING id",
    [username, hashPassword("pass-" + username), role])).rows[0].id as number;
  const r = await loginRoute.POST(new Request("http://localhost/api/auth/login",
    withCsrf({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password: "pass-" + username }) })));
  assert.equal(r.status, 200, `login ${username}`);
  return { id, role, cookie: cookieOf(r) };
}
const owner = await user("rg-owner", "admin");
const staff = await user("rg-staff", "staff");
const post = (route: { POST: (r: Request) => Promise<Response> }, url: string, cookie: string, body: unknown) =>
  route.POST(new Request(url, withCsrf({ method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) })));
const allDay = () => { process.env.CALL_HOURS_START = "00:00"; process.env.CALL_HOURS_END = "00:00"; };
allDay();
let seq = 0;
async function fixture(opts: { phone?: string; consent?: boolean; amount?: number; due?: number } = {}) {
  seq += 1;
  const shop = await db.createShop(`Regress Store ${seq}`, opts.phone ?? `0171000${String(2000 + seq).padStart(4, "0")}`, 50000);
  const invoiceId = await db.createInvoice(shop, `RG-${seq}`, opts.amount ?? 10000, plus(opts.due ?? -5));
  if (opts.consent !== false) await db.setPermission(shop, true, { channel: "retailer-link", capturedBy: "retailer" });
  const version = Number((await pool.query("SELECT balance_version FROM invoices WHERE id=$1", [invoiceId])).rows[0].balance_version);
  return { shop, invoiceId, version };
}
const review = (f: { invoiceId: number; version: number }, fields: Record<string, unknown>) =>
  saveReview(1, staff.id, { key: randomUUID(), invoiceId: f.invoiceId, version: f.version, channel: "phone", identity: "verified", result: "discussed", ...fields });
/** A Date whose Asia/Dhaka wall clock reads hh:mm today. */
const dhakaAt = (hh: number, mm: number) => new Date(`${dhakaTodayISO()}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+06:00`);

// --- 1 + 13: Groq honest status ---------------------------------------------
test("1: Groq 401 → 'auth' kind, exact Render instructions, never a success; a valid key flips the status back", async () => {
  let mode: "401" | "ok" | "429" | "500" = "401";
  const server = createServer((req, res) => {
    if (mode === "ok") { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } })); return; }
    res.writeHead(Number(mode), { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: { message: "Invalid API Key" } }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  const prevBase = process.env.GROQ_API_BASE, prevKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_BASE = `http://127.0.0.1:${port}`;
  process.env.GROQ_API_KEY = "gsk_not_a_real_key_for_tests_only";
  try {
    // Library level: each failure is classified.
    for (const [m, kind] of [["401", "auth"], ["429", "rate_limit"], ["500", "server"]] as const) {
      mode = m;
      await assert.rejects(groq.groqChatWithUsage([{ role: "user", content: "hi" }], { timeoutMs: 5000 }),
        (e: unknown) => e instanceof groq.GroqError && e.kind === kind && !String(e.message).includes("gsk_"));
    }
    // Route level (owner, CSRF): 401 from Groq → honest failure, exact fix text, key never echoed.
    mode = "401";
    const r = await post(groqTestRoute, "http://localhost/api/workspace/groq-test", owner.cookie, {});
    const b = await r.json();
    assert.equal(r.status, 502, "a provider failure — not a 401 that would look like a signed-out session");
    assert.equal(b.ok, false);
    assert.equal(b.kind, "auth");
    assert.equal(b.error, "Groq authentication failed. Your API key may be invalid or expired. Add a fresh GROQ_API_KEY in Render → your service → Environment, then redeploy or restart the service.");
    assert.doesNotMatch(JSON.stringify(b), /gsk_/, "the key never appears in the response");
    // 13: Settings and Practice read the same derivation — both now say "Authentication failed".
    const q = (sql: string, p?: unknown[]) => pool.query(sql, p as unknown[]);
    const ai = await aiAssistanceStatus(q, process.env, 1);
    assert.equal(ai.state, "auth_failed");
    assert.equal(ai.usable, false);
    assert.match(String(ai.fix), /Render → your service → Environment/);
    const settingsRow = (await integrationStatus(q, process.env, 1)).find((i) => i.key === "ai");
    assert.equal(settingsRow?.state, ai.state, "Settings row and Practice strip agree");
    // Corrected key: Retry works and the state becomes Active from the recorded success.
    mode = "ok";
    await new Promise((res) => setTimeout(res, 20));
    const ok = await post(groqTestRoute, "http://localhost/api/workspace/groq-test", owner.cookie, {});
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).ok, true);
    const after = await aiAssistanceStatus(q, process.env, 1);
    assert.equal(after.state, "active");
    assert.equal(after.usable, true);
  } finally {
    server.close();
    if (prevBase === undefined) delete process.env.GROQ_API_BASE; else process.env.GROQ_API_BASE = prevBase;
    if (prevKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prevKey;
  }
});

test("13: Practice shows the shared AI status; no key → not configured on both pages", async () => {
  const prevKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    const ai = await aiAssistanceStatus(null, process.env, 1);
    assert.equal(ai.state, "not_configured");
    assert.equal(ai.usable, false);
  } finally { if (prevKey !== undefined) process.env.GROQ_API_KEY = prevKey; }
  assert.match(src("app/dashboard/practice/page.tsx"), /aiAssistanceStatus\(/, "Practice reads the shared status");
  assert.match(src("lib/integrations.ts"), /out\.push\(await aiAssistanceStatus\(/, "Settings reads the same function");
  assert.match(src("app/dashboard/practice/page.tsx"), /browser only, not a phone call/, "practice is never presented as a call");
});

// --- 2: opt-out --------------------------------------------------------------
test("2: an opted-out retailer is flagged everywhere and refused on every contact route", async () => {
  const f = await fixture();
  await db.setPermission(f.shop, false, { channel: "retailer-link", capturedBy: "retailer" });
  const st = (await contactStatusForShops(1, [f.shop])).get(f.shop)!;
  assert.equal(st.optedOut, true);
  assert.equal(st.canReach, false);
  assert.equal(st.canCall, false);
  assert.equal(st.blocks[0].key, "opted_out");
  // Server: bill link, phone, visit, in person — all refused; their own call still records.
  const link = await post(linksRoute, "http://localhost/api/retailer/links", staff.cookie, { shopId: f.shop });
  assert.equal(link.status, 409, "no bill link to a retailer who opted out");
  for (const channel of ["phone", "visit", "in_person"]) assert.equal((await review(f, { channel })).status, 403, `${channel} refused`);
  assert.equal((await review(f, { channel: "in_person", initiatedBy: "retailer" })).status, 201, "a conversation they start is recordable");
  // UI: the shop page, the list and the queue read the same status and disable/flag.
  const shopPage = src("app/dashboard/shops/[id]/page.tsx");
  assert.match(shopPage, /contactStatusForShops\(/);
  assert.match(shopPage, /blocked=\{followBlocked\}/, "Follow up / Record a visit are disabled with the reason");
  assert.match(shopPage, /reachBlocked \? \(/, "the bill link panel is replaced by the reason");
  assert.match(src("app/dashboard/retailers/page.tsx"), /Do not contact/);
  assert.match(src("app/dashboard/queue/page.tsx"), /if \(c\?\.optedOut\) return \{ text: "Asked not to be contacted", tone: "stop", group: "blocked" \}/);
  assert.match(src("app/api/sr/visits/route.ts"), /status\?\.optedOut[\s\S]*status: 403/, "SR visits refuse opted-out shops");
});

// --- 3: dispute confirmation -----------------------------------------------
test("3: a retailer dispute needs review + confirm, a chosen problem, whole/part, and a sane amount; recorded once", async () => {
  const f = await fixture({ amount: 700 });
  const cookie = await retailerSessionCookie(f.shop);
  const send = (body: Record<string, unknown>) => post(disputeRoute, "http://localhost/api/retailer/dispute", cookie, { invoiceId: f.invoiceId, ...body });
  const count = async () => Number((await pool.query("SELECT count(*) FROM disputes WHERE invoice_id=$1", [f.invoiceId])).rows[0].count);
  // The old one-tap body (defaults, no confirmation) is refused.
  assert.equal((await send({ category: "WRONG_CHARGE", reason: "Wrong charge" })).status, 400);
  assert.equal((await send({ reason: "something wrong", scope: "whole", confirmed: true })).status, 400, "no problem chosen");
  assert.equal((await send({ category: "WRONG_AMOUNT", reason: "x", scope: "whole", confirmed: true })).status, 400, "no explanation");
  assert.equal((await send({ category: "WRONG_AMOUNT", reason: "two cartons short", confirmed: true })).status, 400, "whole or part not said");
  assert.equal((await send({ category: "WRONG_AMOUNT", reason: "two cartons short", scope: "part", disputedAmount: 900, confirmed: true })).status, 400, "more than the bill");
  assert.equal((await send({ category: "WRONG_AMOUNT", reason: "two cartons short", scope: "part", disputedAmount: 0, confirmed: true })).status, 400);
  assert.equal(await count(), 0, "nothing was opened by any refused request");
  const ok = await send({ category: "WRONG_AMOUNT", reason: "two cartons short", scope: "part", disputedAmount: 200, confirmed: true });
  assert.equal(ok.status, 201);
  assert.equal((await send({ category: "WRONG_AMOUNT", reason: "two cartons short", scope: "part", disputedAmount: 200, confirmed: true })).status, 409, "a repeat does not open a second one");
  assert.equal(await count(), 1);
  assert.equal(Number((await pool.query("SELECT disputed_amount FROM disputes WHERE invoice_id=$1", [f.invoiceId])).rows[0].disputed_amount), 200);
  assert.equal(Number((await pool.query("SELECT amount FROM invoices WHERE id=$1", [f.invoiceId])).rows[0].amount), 700, "the invoice is untouched");
  // The form itself: nothing pre-chosen, a review step, then confirm.
  const form = src("app/retailer/RetailerActions.tsx");
  assert.match(form, /useState\(""\);\n {2}const \[scope, setScope\] = useState<"" \| "whole" \| "part">\(""\)/, "no default problem and no default scope");
  assert.match(form, /setReview\(true\)/);
  assert.match(form, /t\.disputeConfirm/);
});

// --- 4: agreement vs dispute decision ----------------------------------------
test("4: the original agreement receipt is unchanged after a dispute decision; the decision is shown separately", async () => {
  const f = await fixture({ amount: 9000, due: 3 });
  const date = plus(5);
  const lock = await db.lockPromiseAtomic(f.invoiceId, 6000, date, { source: "retailer-link", key: `rg-${randomUUID()}` });
  assert.equal(lock.ok, true);
  const code = (lock as { reference: string }).reference;
  const before = (await pool.query("SELECT amount, effective_date::text AS d, fingerprint, issued_at FROM agreement_evidence WHERE code=$1", [code])).rows[0];
  await db.openDispute(f.invoiceId, "goods short by two cartons", "WRONG_AMOUNT", undefined, { openedBy: "retailer", disputedAmount: 3000 });
  await db.resolveDispute(f.invoiceId, "Partly right: one carton was short. A credit note will follow.");
  const afterRow = (await pool.query("SELECT amount, effective_date::text AS d, fingerprint, issued_at FROM agreement_evidence WHERE code=$1", [code])).rows[0];
  assert.deepEqual(afterRow, before, "the agreement evidence row is byte-for-byte unchanged");
  const receipt = await db.verifyReceipt(code) as Record<string, unknown>;
  assert.equal(receipt.valid, true);
  assert.equal(receipt.amount, 6000, "original promised amount");
  assert.equal(String(receipt.promised_date).slice(0, 10), date, "original promised date");
  assert.ok(receipt.issuedAt, "original agreement timestamp");
  assert.equal(Number((await pool.query("SELECT amount FROM promises WHERE invoice_id=$1", [f.invoiceId])).rows[0].amount), 6000);
  // The retailer page labels a resolution note as a dispute decision, never as "Agreed".
  const i18n = src("lib/retailer-i18n.ts");
  assert.match(i18n, /agreed: "Dispute decision: “\{note\}”"/);
  assert.doesNotMatch(i18n, /agreed: "Agreed: “\{note\}”"/);
  assert.match(src("app/receipts/verify/page.tsx"), /Original agreement · মূল চুক্তি \(unchanged\)/);
  assert.match(src("app/receipts/verify/page.tsx"), /Later event · পরের ঘটনা/);
});

// --- 5: pending bKash ---------------------------------------------------------
test("5: a pending bKash attempt is visible on the shop, never counted, and stale once the bill is settled", async () => {
  const f = await fixture({ amount: 5000 });
  await pool.query(`INSERT INTO payment_attempts(invoice_id, amount, bkash_payment_id, status, reserved_until, idempotency_key, environment)
                    VALUES($1, 2000, $2, 'pending_verification', now() + interval '20 minutes', $3, 'sandbox')`, [f.invoiceId, `TR-${randomUUID()}`, randomUUID()]);
  let rec = await shopRecords(1, f.shop);
  assert.equal(rec.bkashAttempts.length, 1);
  assert.equal(rec.bkashAttempts[0].state, "pending");
  assert.equal(rec.bkashAttempts[0].amount, 2000);
  const owed = Number((await pool.query("SELECT accounting_remainder FROM invoice_financial_state WHERE id=$1", [f.invoiceId])).rows[0].accounting_remainder);
  assert.equal(owed, 5000, "pending bKash does not reduce what is owed");
  // The bill is then settled by verified cash: the attempt is no longer an actionable collection.
  await pool.query("INSERT INTO payments(invoice_id, shop_id, amount, source, matched, environment) VALUES($1,$2,5000,'CASH',true,'operational')", [f.invoiceId, f.shop]);
  await pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [f.invoiceId]);
  rec = await shopRecords(1, f.shop);
  assert.equal(rec.bkashAttempts[0].state, "stale", "flagged for a check, not shown as pending collection");
  assert.equal(rec.bkashAttempts[0].status, "pending_verification", "the stored record itself is not rewritten");
  assert.match(src("app/dashboard/shops/[id]/page.tsx"), /Started is not paid/);
});

// --- 6: contact window ---------------------------------------------------------
test("6: the contact window is inclusive at open, exclusive at close, Dhaka time — 20:50 is outside 09:00–19:00 and 09:00–20:00", () => {
  const w19 = { openMin: 9 * 60, closeMin: 19 * 60, source: "workspace" as const };
  const w20 = { openMin: 9 * 60, closeMin: 20 * 60, source: "default" as const };
  assert.equal(cw.insideWindow(w19, dhakaAt(8, 59)), false);
  assert.equal(cw.insideWindow(w19, dhakaAt(9, 0)), true);
  assert.equal(cw.insideWindow(w19, dhakaAt(18, 59)), true);
  assert.equal(cw.insideWindow(w19, dhakaAt(19, 0)), false);
  assert.equal(cw.insideWindow(w19, dhakaAt(20, 50)), false, "20:50 is outside 09:00–19:00");
  assert.equal(cw.insideWindow(w20, dhakaAt(20, 50)), false, "20:50 is outside the default too");
  assert.equal(cw.windowLabel(w19), "09:00–19:00");
  // One source: workspace row → server env → default.
  assert.deepEqual(cw.resolveContactWindow({ quiet_start_hour: 19, quiet_end_hour: 9 }), w19);
  assert.equal(cw.resolveContactWindow(null, { CALL_HOURS_START: "10:00", CALL_HOURS_END: "18:00" }).source, "server");
  assert.equal(cw.resolveContactWindow(null, {}).closeMin, 20 * 60);
  const st = buildContactStatus({ shopId: 1, phone: "01712345678", optedOutAt: null, window: w19, now: dhakaAt(20, 50) });
  assert.equal(st.canCall, false);
  assert.equal(st.canReach, false);
  assert.match(st.blocks[0].detail, /09:00–19:00/);
});

test("6: the policy engine applies the window to bill links too (no exemption), and the owner's setting is the source", async () => {
  const f = await fixture();
  delete process.env.CALL_HOURS_START; delete process.env.CALL_HOURS_END;
  try {
    // No workspace row: default window. Bill links were exempt before v0.26.0.
    const link = await evaluateCollectionPolicy({ distributorId: 1, shopId: f.shop, actor: "t", channel: "retailer_link", now: dhakaAt(20, 50), record: false });
    assert.equal(link.allowed, false, "a bill link at 20:50 is refused");
    assert.match(link.reason, /Outside contact hours \(09:00–20:00/);
    assert.equal((await evaluateCollectionPolicy({ distributorId: 1, shopId: f.shop, actor: "t", channel: "retailer_link", now: dhakaAt(10, 0), record: false })).allowed, true);
    // The owner sets 09:00–19:00 in Settings: the same value governs the engine.
    const set = await post(contactRulesRoute, "http://localhost/api/workspace/contact-rules", owner.cookie, { openHour: 9, closeHour: 19 });
    assert.equal(set.status, 200);
    assert.equal((await set.json()).window, "09:00–19:00");
    const at1930 = await evaluateCollectionPolicy({ distributorId: 1, shopId: f.shop, actor: "t", channel: "phone_call", now: dhakaAt(19, 30), record: false });
    assert.equal(at1930.allowed, false);
    assert.equal((await evaluateCollectionPolicy({ distributorId: 1, shopId: f.shop, actor: "t", channel: "phone_call", now: dhakaAt(18, 59), record: false })).allowed, true);
    const log = (await pool.query("SELECT old_value, new_value FROM workspace_changes WHERE distributor_id=1 AND field='contact_window' ORDER BY id DESC LIMIT 1")).rows[0];
    assert.equal(log.new_value, "09:00–19:00", "the change is kept in the append-only log");
    assert.equal((await post(contactRulesRoute, "http://localhost/api/workspace/contact-rules", staff.cookie, { openHour: 9, closeHour: 19 })).status, 403, "owner only");
    assert.equal((await post(contactRulesRoute, "http://localhost/api/workspace/contact-rules", owner.cookie, { openHour: 3, closeHour: 19 })).status, 400);
  } finally {
    await pool.query("DELETE FROM collection_policy_settings WHERE distributor_id=1");
    allDay();
  }
});

// --- 7: allocations ------------------------------------------------------------
test("7: a legacy 9,999 entry on a 300 invoice is flagged (never shown as allocated), numbered per invoice, and unallocated cash is listed", async () => {
  const inv = { id: 1, number: "L-300", shopName: "Legacy", amount: 300, dueDate: "2026-12-01", status: "OPEN", createdAt: "2026-11-01T00:00:00Z", creditedTotal: 0, writtenOff: 0 };
  const empty = { invoiceEvents: [], confirmations: [], disputes: [], promises: [], cashAssignments: [], reversals: [], adjustments: [], fieldVisits: [], contactEvents: [] };
  const ev = buildInvoiceEvidence(inv as never, { ...empty, payments: [
    { id: 912, amount: 100, source: "CASH", reference: "", matched: true, environment: "operational", paidAt: "2026-11-02", createdAt: "2026-11-02T00:00:00Z", allocated: true, reversed: false },
    { id: 4477, amount: 9999, source: "CASH", reference: "legacy", matched: false, environment: "operational", paidAt: "2026-11-03", createdAt: "2026-11-03T00:00:00Z", allocated: false, reversed: false },
  ] } as never);
  const titles = ev.timeline.filter((e) => e.kind === "payment").map((e) => e.title);
  assert.match(titles[0], /^Payment 1 of 2: /, "numbered per invoice — global ids never shown as a sequence");
  assert.match(titles[1], /^Payment 2 of 2: .*larger than the invoice, needs review/);
  assert.doesNotMatch(titles[1], /verified|allocated/i);
  assert.equal(ev.summary.verifiedReceived, 100, "only verified money reduces the balance");
  assert.equal(ev.summary.stillOwed, 200);
  assert.equal(ev.summary.anomalies.length, 1);
  assert.match(ev.summary.anomalies[0], /larger than the whole invoice/);
  // Unallocated confirmed cash on the shop: receipt minus its split lines.
  const f = await fixture({ amount: 1000 });
  const pay = (await pool.query("INSERT INTO payments(invoice_id, shop_id, amount, source, matched, environment) VALUES(NULL,$1,1500,'CASH',true,'operational') RETURNING id", [f.shop])).rows[0].id;
  let rec = await shopRecords(1, f.shop);
  assert.deepEqual(rec.unallocated.map((u) => [u.id, u.unallocated]), [[pay, 1500]]);
  const res = await db.assignConfirmedCashSplit(1, owner.id, { paymentId: pay, amount: 1500, reason: "split test", requestKey: randomUUID(),
    lines: [{ invoiceId: f.invoiceId, version: f.version, amount: 1000 }] }) as { remainder?: number; error?: string };
  assert.equal(res.error, undefined, String(res.error));
  rec = await shopRecords(1, f.shop);
  assert.deepEqual(rec.unallocated.map((u) => u.unallocated), [500], "the remainder stays visible as unallocated");
  assert.equal(Number((await pool.query("SELECT accounting_remainder FROM invoice_financial_state WHERE id=$1", [f.invoiceId])).rows[0].accounting_remainder), 0);
  // Over-bill pending cash is flagged on Payments instead of offering a confirmation that must fail.
  const big = await fixture({ amount: 300 });
  await pool.query("INSERT INTO payments(invoice_id, shop_id, amount, source, matched) VALUES($1,$2,9999,'CASH',false)", [big.invoiceId, big.shop]);
  const pending = (await db.listPendingCashPayments(1)).find((p) => p.invoiceId === big.invoiceId);
  assert.equal(pending?.invoiceRemaining, 300);
  assert.match(src("app/SettlementBlocks.tsx"), /Larger than what the bill still owes/);
});

// --- 8: invalid phone -------------------------------------------------------------
test("8: 'abc' is an invalid phone — calls refused server-side, correction path shown, fixed number restores calls", async () => {
  const f = await fixture({ phone: "abc" });
  const st = (await contactStatusForShops(1, [f.shop])).get(f.shop)!;
  assert.equal(st.phone, "abc", JSON.stringify(st));
  assert.equal(st.phoneState, "invalid", JSON.stringify(st.blocks));
  assert.equal(st.canCall, false);
  assert.equal(st.canReach, true, `a visit or a bill link is still possible: ${JSON.stringify(st.blocks)}`);
  const r = await review(f, { channel: "phone" }) as { status: number; error?: string };
  assert.equal(r.status, 409);
  assert.match(String(r.error), /no valid phone number/);
  assert.match(src("app/dashboard/shops/[id]/page.tsx"), /Correct the number →/);
  await pool.query("UPDATE shops SET phone='01712345678' WHERE id=$1", [f.shop]);
  // Bug found while fixing this: the phone-change trigger used to mark the
  // shop as if the RETAILER had withdrawn (blocking visits and links).
  // Migration 0039: it now means "no permission for the new number yet".
  const s2 = (await contactStatusForShops(1, [f.shop])).get(f.shop)!;
  assert.equal(s2.optedOut, false, "correcting a number is not an opt-out");
  assert.equal(s2.canCall, true, "a valid number restores the call action (subject to permission and hours)");
  assert.equal((await pool.query("SELECT channel FROM shop_permissions WHERE shop_id=$1", [f.shop])).rows[0].channel, "contact-change");
  const needs = await review(f, { channel: "phone" }) as { status: number; error?: string };
  assert.equal(needs.status, 403, "the old grant was for the old number — a new grant is needed");
  assert.match(String(needs.error), /No call permission/);
  await db.setPermission(f.shop, true, { channel: "retailer-link", capturedBy: "retailer" });
  assert.equal((await review(f, { channel: "phone" })).status, 201, "with permission for the new number the call records");
});

test("8b: a real retailer opt-out survives a later phone correction", async () => {
  const f = await fixture({ phone: "01712345678" });
  await db.setPermission(f.shop, true, { channel: "retailer-link", capturedBy: "retailer" });
  await db.setPermission(f.shop, false, { channel: "retailer-link", capturedBy: "retailer" });
  assert.equal((await contactStatusForShops(1, [f.shop])).get(f.shop)!.optedOut, true);
  await pool.query("UPDATE shops SET phone='01812345678' WHERE id=$1", [f.shop]);
  const st = (await contactStatusForShops(1, [f.shop])).get(f.shop)!;
  assert.equal(st.optedOut, true, "correcting the number must not erase the opt-out");
  assert.equal((await pool.query("SELECT channel FROM shop_permissions WHERE shop_id=$1", [f.shop])).rows[0].channel, "retailer-link");
});

// --- 9: copy link -------------------------------------------------------------------
test("9: Copy bill link names the shop on success, never claims success on failure, and shows the link for manual copy", () => {
  const panel = src("app/RetailerLinkPanel.tsx");
  assert.match(panel, /Copied the bill link for \$\{mintedFor \?\? shop\?\.name\}/);
  assert.match(panel, /catch \(err\) \{\n setCopied\(false\);\n setCopyFailed\(true\);/, "failure clears the success state");
  assert.match(panel, /readOnly aria-label="Bill link" value=\{link\}/, "manual-copy box with the exact link");
  assert.match(panel, /if \(data\.shopId !== selShopId\)/, "the link must belong to the selected retailer");
});

// --- 10: close-out --------------------------------------------------------------------
test("10: close-out refuses reversed, same-day and future periods; a valid period exports exactly that period", async () => {
  const get = (q: string) => closeOutRoute.GET(new Request(`http://localhost/api/close-out?${q}`, { headers: { cookie: owner.cookie } }));
  assert.equal((await get(`from=${plus(-1)}&to=${plus(-10)}`)).status, 400, "reversed");
  assert.equal((await get(`from=${plus(-1)}&to=${plus(-1)}`)).status, 400, "same day");
  assert.equal((await get(`from=${plus(-3)}&to=${plus(2)}`)).status, 400, "future end");
  const ok = await get(`from=${plus(-10)}&to=${plus(-1)}&format=csv`);
  assert.equal(ok.status, 200);
  assert.match(String(ok.headers.get("content-disposition")), new RegExp(`${plus(-10)}-to-${plus(-1)}`));
  const page = src("app/dashboard/close-out/page.tsx");
  assert.match(page, /if \(asked && dateError\) \{/, "an invalid period renders no summary and no downloads");
});

// --- 11: bKash wording ---------------------------------------------------------------
test("11: bKash wording separates started, pending, confirmed and sandbox", () => {
  const cb = src("app/api/payments/bkash/callback/route.ts");
  assert.match(cb, /Sandbox test — no real money moved/);
  assert.match(cb, /Started is not paid: until bKash confirms, nothing counts on your bill/);
  assert.match(cb, /"bKash confirmed the payment"/);
  assert.match(cb, /This is not a payment: nothing was recorded on your bill/);
  const i18n = src("lib/retailer-i18n.ts");
  assert.match(i18n, /Starting a payment is not a payment: your bill changes only after bKash confirms it/);
  assert.match(i18n, /পরিশোধ শুরু করা মানেই পরিশোধ নয়/);
});

// --- 12: queue order ----------------------------------------------------------------
test("12: Who to contact follows exactly the stated rule, with deterministic ties", () => {
  const w = (id: number, group: "now" | "waiting" | "blocked", due: string, remaining: number, keptAll = false, shopName = "S", number = `N${id}`) =>
    ({ id, group, dueDateISO: due, remaining, keptAll, shopName, number });
  const out = orderWorklist([
    w(1, "blocked", "2026-01-01", 99999),            // disputed / opted out — last however old
    w(2, "now", "2026-12-10", 500),
    w(3, "now", "2026-12-01", 100),                  // oldest due → first
    w(4, "waiting", "2026-11-01", 5000),             // waiting after every "now"
    w(5, "now", "2026-12-10", 500, true),            // same day & amount: kept-all first
    w(6, "now", "2026-12-10", 900),                  // same day: larger first
    w(7, "now", "2026-12-10", 500, true, "A Store"), // full tie: name, then number
  ]).map((x) => x.id);
  assert.deepEqual(out, [3, 6, 7, 5, 2, 4, 1]);
  assert.deepEqual(orderWorklist(orderWorklist([w(9, "now", "2026-12-10", 1), w(8, "now", "2026-12-10", 1)])).map((x) => x.id), [8, 9], "stable and repeatable");
  assert.match(ORDER_RULE, /Most overdue first/);
  assert.match(ORDER_RULE, /larger amount first, then retailers who kept every earlier commitment/);
  const q = src("app/dashboard/queue/page.tsx");
  assert.match(q, /orderWorklist\(rows\)\.map\(\(r, k\) => \(\{ \.\.\.r, rank: k \+ 1 \}\)\)/, "rank computed before any filter");
});
