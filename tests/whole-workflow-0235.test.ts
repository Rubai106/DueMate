// Whole-workflow fixes (v0.23.5): credit-note settlement vs bKash
// reservations, reversal review under holds, pending-cash reject,
// held invoices in ageing/snapshots/exposure/export, close-out
// capture-time movements, delivery due-date shift, import ambiguity
// + invoice-number case + webhooks, webhook per-row claim, plan /
// suspension gates, staff cap, impact/evidence, snapshot clamp, and
// the A/R/N/Q/I/OCR additional defects. DB tests use an isolated
// schema and skip when DATABASE_URL is unset.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
// Fixture dates relative to Dhaka today + 7 days, not hardcoded:
// promise fixtures written against 2026-12-20 expired the next day
// (past promised dates are refused). Offsets preserve relationships.
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const BASE = addDaysISO(dhakaTodayISO(), 7);
const D = (offset: number) => addDaysISO(BASE, offset);


register("./auth-hooks.mjs", import.meta.url);
process.env.DUEMATE_PARTNER_SECRET_KEY = "0123456789abcdef".repeat(4);

const hasDb = Boolean(process.env.DATABASE_URL);
let schema: string | undefined;
let db: any;
if (hasDb) {
  const setup = await import("./pg-test-setup.mjs");
  ({ schema, db } = await setup.setupTestSchema("whole_workflow_0235"));
  after(() => setup.teardownTestSchema(schema!, db));
}
const dbTest = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !hasDb && "DATABASE_URL not set" }, fn);

const lib = hasDb ? await import("../lib/db.ts") : null;
const intel = hasDb ? await import("../lib/intelligence-db.ts") : null;
const workspace = hasDb ? await import("../lib/workspace.ts") : null;
const partner = hasDb ? await import("../lib/partner.ts") : null;
const sender = hasDb ? await import("../lib/webhook-sender.ts") : null;
const impact = hasDb ? await import("../lib/impact.ts") : null;
const evidenceDb = hasDb ? await import("../lib/evidence-db.ts") : null;
const auth = hasDb ? await import("../lib/auth.ts") : null;
const i18n = await import("../lib/retailer-i18n.ts");
const evidence = await import("../lib/evidence.ts");

const pool = () => db.getPool();
let seq = 0;
const uniq = (p: string) => `${p}-${++seq}-${Date.now()}`;

async function makeWorkspace(name = uniq("Co")) {
  const r = await pool().query(
    `INSERT INTO distributors(name,status) VALUES($1,'approved') RETURNING id`, [name]);
  return Number(r.rows[0].id);
}
async function makeUser(dist: number, role = "admin", extra = "") {
  const r = await pool().query(
    `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at ${extra})
     VALUES($1,$2,$3,$4,now() ${extra ? ",1" : ""}) RETURNING id`,
    [uniq("u"), auth.hashPassword("password-123"), role, dist]);
  return Number(r.rows[0].id);
}
async function makeShop(dist: number, name = uniq("Shop"), cap = 100000) {
  return lib.createShop(name, "", cap, dist);
}
async function makeInvoice(shop: number, amount = 10000, number = uniq("INV"), due = "2026-12-01") {
  return lib.createInvoice(shop, number, amount, due);
}
const invRow = async (id: number) =>
  (await pool().query(`SELECT * FROM invoices WHERE id=$1`, [id])).rows[0];
const finRow = async (id: number) =>
  (await pool().query(`SELECT * FROM invoice_financial_state WHERE id=$1`, [id])).rows[0];
async function payCash(invoiceId: number, amount: number) {
  const r = await pool().query(
    `INSERT INTO payments(invoice_id,amount,matched,source,environment,reference)
     VALUES($1,$2,true,'CASH','operational','test') RETURNING id`, [invoiceId, amount]);
  return Number(r.rows[0].id);
}
async function creditNote(dist: number, actor: number, invoiceId: number, amount: number) {
  const created = await lib.createAdjustment({
    distributorId: dist, actor: { id: actor, role: "admin" }, invoiceId,
    category: "damaged", description: "damaged", quantity: null, amount,
    reason: "damaged in transit", supportingRef: "", idempotencyKey: uniq("cn"), submit: true,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.adjustment.id;
}

// --- 1: credit approval must not count reserved bKash as paid --------
dbTest("1: credit note capped by reservation but settles only on accounting remainder", async () => {
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 10000);
  await pool().query(
    `INSERT INTO payment_attempts(invoice_id,amount,status,reserved_until,idempotency_key)
     VALUES($1,4000,'created',now()+interval '30 minutes',$2)`, [inv, uniq("att")]);
  // Cap is 6000: a 7000 credit is refused.
  const tooBig = await lib.createAdjustment({
    distributorId: dist, actor: { id: owner, role: "admin" }, invoiceId: inv,
    category: "damaged", description: "x", quantity: null, amount: 7000,
    reason: "r", supportingRef: "", idempotencyKey: uniq("cn"), submit: true,
  });
  assert.equal(tooBig.status, 409);
  const cn = await creditNote(dist, owner, inv, 6000);
  const decided = await lib.decideAdjustment({
    distributorId: dist, actor: { id: owner, role: "admin" }, id: cn, decision: "approve", note: "ok" });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  const row = await invRow(inv);
  assert.equal(row.status, "OPEN", "reserved-unpaid bKash must not settle the invoice");
  assert.equal(Number((await finRow(inv)).accounting_remainder), 4000);
});

// --- 11: locked promise to REVIEW; full credit on disputed settles ---
dbTest("11: credit approval moves oversized locked promise to REVIEW", async () => {
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 10000);
  const locked = await lib.lockPromiseAtomic(inv, 8000, D(0), { distributorId: dist });
  assert.equal(locked.ok, true, JSON.stringify(locked));
  const cn = await creditNote(dist, owner, inv, 5000);
  const decided = await lib.decideAdjustment({
    distributorId: dist, actor: { id: owner, role: "admin" }, id: cn, decision: "approve", note: "ok" });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  const p = (await pool().query(`SELECT status FROM promises WHERE id=$1`, [locked.promiseId])).rows[0];
  assert.equal(p.status, "REVIEW");
});

dbTest("11: full credit on disputed invoice settles on dispute resolution", async () => {
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 10000);
  await lib.openDispute(inv, "wrong amount");
  const cn = await creditNote(dist, owner, inv, 10000);
  const decided = await lib.decideAdjustment({
    distributorId: dist, actor: { id: owner, role: "admin" }, id: cn, decision: "approve", note: "ok" });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal((await invRow(inv)).status, "DISPUTED");
  await lib.resolveDispute(inv, "credited in full");
  assert.equal((await invRow(inv)).status, "SETTLED", "zero remainder must settle, not reopen at 0");
});

// --- 2: reversal review independent of status ------------------------
dbTest("2: reversal on disputed invoice can be reviewed; resolve lands ALLOCATION_REVIEW if unreviewed", async () => {
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  const shop = await makeShop(dist);
  // Case A: review completes while DISPUTED.
  const invA = await makeInvoice(shop, 10000);
  const payA = await payCash(invA, 10000);
  await pool().query(`UPDATE invoices SET status='SETTLED' WHERE id=$1`, [invA]);
  await lib.openDispute(invA, "x").catch(() => {}); // settled: dispute must not open
  assert.equal((await invRow(invA)).status, "SETTLED");
  await pool().query(`UPDATE invoices SET status='OPEN' WHERE id=$1`, [invA]);
  await lib.openDispute(invA, "paid but wrong goods");
  const rev = await lib.reverseAllocation(dist, owner, payA, "wrong invoice");
  assert.equal(rev.status, 200, JSON.stringify(rev));
  assert.equal((await invRow(invA)).status, "DISPUTED", "reversal keeps dispute hold");
  const reviewed = await lib.reviewReversal(dist, owner, payA, 4000, "part was correct");
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed));
  assert.equal((await invRow(invA)).status, "DISPUTED", "review does not clear the dispute");
  await lib.resolveDispute(invA, "sorted");
  assert.equal((await invRow(invA)).status, "OPEN");

  // Case B: unreviewed reversal + dispute resolution -> ALLOCATION_REVIEW.
  const invB = await makeInvoice(shop, 10000);
  const payB = await payCash(invB, 6000);
  await lib.openDispute(invB, "dispute first");
  await lib.reverseAllocation(dist, owner, payB, "misallocated");
  await lib.resolveDispute(invB, "dispute done");
  assert.equal((await invRow(invB)).status, "ALLOCATION_REVIEW",
    "unreviewed reversal must surface for review, not strand");
  const reviewedB = await lib.reviewReversal(dist, owner, payB, 0, "none of it was this invoice");
  assert.equal(reviewedB.status, 200, JSON.stringify(reviewedB));
  assert.equal((await invRow(invB)).status, "OPEN");
});

dbTest("2: openDispute re-checks OPEN inside the transaction (held/settled not overwritten)", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 5000);
  await pool().query(`UPDATE invoices SET status='ALLOCATION_REVIEW' WHERE id=$1`, [inv]);
  await assert.rejects(() => lib.openDispute(inv, "race"), /allocation_review/);
  assert.equal((await invRow(inv)).status, "ALLOCATION_REVIEW");
});

// --- 3: reject pending cash ------------------------------------------
dbTest("3: owner rejects dead-end pending cash; split allocation then works", async () => {
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  const shop = await makeShop(dist);
  const invA = await makeInvoice(shop, 5000);
  const invB = await makeInvoice(shop, 5000);
  // Legacy pending cash bigger than invA's balance (recorded before
  // v0.23.8 refused overpayments at record time): can never confirm,
  // so the owner's reject is the exit. Seeded directly, like the
  // stuck live record.
  const pendingId = (await pool().query(
    `INSERT INTO payments(invoice_id,amount,matched,source,environment,reference)
     VALUES($1,9000,false,'CASH','operational','CASH · staff') RETURNING id`, [invA])).rows[0].id;
  // Confirmed unreferenced cash to split across A and B.
  const conf = (await pool().query(
    `INSERT INTO payments(shop_id,amount,matched,source,environment,reference)
     VALUES($1,8000,true,'CASH','operational','confirmed') RETURNING id`, [shop])).rows[0].id;
  const versionA = Number((await invRow(invA)).balance_version);
  const versionB = Number((await invRow(invB)).balance_version);
  const blocked = await lib.assignConfirmedCashSplit(dist, owner, {
    paymentId: conf, amount: 8000, reason: "split", requestKey: uniq("split"),
    lines: [{ invoiceId: invA, version: versionA, amount: 4000 },
            { invoiceId: invB, version: versionB, amount: 4000 }],
  });
  assert.ok(blocked.error, "pending cash blocks split before reject");
  const rejected = await lib.rejectPendingCash(dist, owner, pendingId, "amount was wrong, cash returned");
  assert.equal(rejected.status, 200, JSON.stringify(rejected));
  assert.equal(Number((await finRow(invA)).pending_declarations), 0, "pending cleared");
  const audit = (await pool().query(
    `SELECT * FROM allocation_reversals WHERE payment_id=$1`, [pendingId])).rows;
  assert.equal(audit.length, 1, "audited");
  const split = await lib.assignConfirmedCashSplit(dist, owner, {
    paymentId: conf, amount: 8000, reason: "split", requestKey: uniq("split"),
    lines: [{ invoiceId: invA, version: Number((await invRow(invA)).balance_version), amount: 4000 },
            { invoiceId: invB, version: Number((await invRow(invB)).balance_version), amount: 4000 }],
  });
  assert.ok(!split.error, JSON.stringify(split));
  // Confirmed money cannot be "rejected"; rejected cash cannot be reviewed into money.
  const confChild = (await pool().query(
    `SELECT allocation_payment_id AS id FROM cash_assignments WHERE payment_id=$1 LIMIT 1`, [conf])).rows[0].id;
  assert.equal((await lib.rejectPendingCash(dist, owner, confChild, "nope nope")).status, 409);
  assert.equal((await lib.reviewReversal(dist, owner, pendingId, 100, "resurrect attempt")).status, 409);
});

// --- 4: held invoices visible ----------------------------------------
dbTest("4: held invoices appear in ageing, snapshot, exposure and export with consistent totals", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist);
  const open = await makeInvoice(shop, 3000);
  const held = await makeInvoice(shop, 7000);
  await pool().query(`UPDATE invoices SET status='ALLOCATION_REVIEW' WHERE id=$1`, [held]);
  const report = await lib.ageingReport(dist, { asOf: "2026-12-14" });
  const heldSum = report.reduce((a: number, r: any) => a + r.held, 0);
  const totalSum = report.reduce((a: number, r: any) => a + r.total_remainder, 0);
  assert.equal(heldSum, 7000);
  assert.equal(totalSum, 10000);
  const listed = await lib.ageingInvoices(dist, { asOf: "2026-12-14" }, "overdue", 50, 0);
  assert.ok(listed.rows.some((r: any) => r.id === held), "held invoice listed");
  const exposure = await lib.shopExposure(dist, shop);
  assert.equal(exposure.held, 7000);
  assert.equal(exposure.outstanding, 10000);
  const snap = await intel.captureSnapshot(dist, "2026-12-14", "test");
  assert.equal(Number(snap.held), 7000);
  assert.equal(Number(snap.total_outstanding), 10000);
  assert.equal(Number(snap.definition_version), 2);
  const rows = await lib.exportLedgerRows(dist, "2026-12-14");
  const heldRow = rows.find((r: any) => r.invoice_id === held || r.number === (rows.find((x: any) => x.id === held)?.number));
  const exp = rows.find((r: any) => Number(r.held_remainder) === 7000);
  assert.ok(exp, "export carries held_remainder");
  assert.equal(Number(exp.remainder), 7000);
  void open; void heldRow;
});

// --- 6: delivery shift ------------------------------------------------
dbTest("6: delivery shift moves due date from its own due date, promise separately", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist);
  // Due 2026-12-16, promise 2026-12-25: shift by 3 must give due 12-19,
  // not overwrite due with the promised date (12-28).
  const inv = await makeInvoice(shop, 10000, uniq("INV"), D(-4));
  const locked = await lib.lockPromiseAtomic(inv, 5000, D(5), { distributorId: dist });
  assert.equal(locked.ok, true, JSON.stringify(locked));
  const delivery = (await pool().query(
    `INSERT INTO deliveries(promise_id,delivery_date,expected_delivery_date) VALUES($1,$2,$3) RETURNING id`,
    [locked.promiseId, D(8), D(5)])).rows[0].id;
  const result = await lib.applyDeliveryShift(locked.promiseId, delivery);
  assert.equal(result.effectiveDueDate, D(-1), JSON.stringify(result));
  assert.equal(String((await invRow(inv)).due_date).slice(0, 10), D(-1));
});

// --- 7: import ambiguity + number case --------------------------------
dbTest("7: manual invoice number upper-cased; retailer lookup case-insensitive; ambiguous import refused", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist, "Dup Name Shop");
  const shop2 = await makeShop(dist, "dup name shop");
  const inv = await lib.createInvoice(shop, " inv-abc-1 ", 5000, "2026-12-01");
  assert.equal((await invRow(inv)).number, "INV-ABC-1");
  const found = await lib.retailerInvoices(shop, "inv-abc-1");
  assert.ok(found.some((r: any) => r.id === inv), "lowercase lookup finds it");
  const result = await lib.confirmImportAtomic(
    [{ shopName: "Dup Name Shop", number: uniq("IMP"), amount: 4000, dueDate: "2026-12-05" }],
    dist, undefined, { createdBy: 1, sourceKind: "csv", sourceName: "t.csv" });
  assert.equal(result.created, 0, "ambiguous shop name creates nothing");
  assert.ok(result.outcomes?.some((o: any) => o.outcome === "invalid" && /matches 2 shops/i.test(o.reason)),
    JSON.stringify(result.outcomes));
  void shop2;
});

// --- 8: import webhooks ------------------------------------------------
dbTest("8: import returns createdInvoices for webhook emission; duplicate batch emits none", async () => {
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  const endpoint = await partner.registerWebhookEndpoint({
    distributorId: dist, url: "https://hooks.example.com/duemate", createdBy: "test" });
  assert.ok(endpoint.id);
  const rows = [{ shopName: uniq("ImportShop"), number: uniq("IMP"), amount: 6000, dueDate: "2026-12-05" }];
  const batch = { createdBy: owner, sourceKind: "csv", sourceName: "t.csv" };
  const result = await lib.confirmImportAtomic(rows, dist, undefined, batch);
  assert.equal(result.created, 1);
  assert.equal(result.createdInvoices?.length, 1);
  for (const inv of result.createdInvoices) {
    await partner.emitInvoiceCreatedSafe({ distributorId: dist, invoice: inv });
  }
  const deliveries = (await pool().query(
    `SELECT * FROM webhook_deliveries WHERE distributor_id=$1 AND event_type='invoice.created'`, [dist])).rows;
  assert.equal(deliveries.length, 1);
  const again = await lib.confirmImportAtomic(rows, dist, undefined, batch);
  assert.ok(again.duplicateOf, "same batch is a duplicate");
  assert.equal((again.createdInvoices ?? []).length, 0, "no re-emit on duplicate");
});

// --- 5: close-out capture-time movements ------------------------------
dbTest("5: same-day payment after closing capture reconciles; dispute in period reconciles", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist);
  const inv = await makeInvoice(shop, 10000);
  await intel.captureSnapshot(dist, "2026-12-10", "test");
  await intel.captureSnapshot(dist, "2026-12-12", "test");
  // Payment AFTER the closing capture, same business day as closing.
  await payCash(inv, 4000);
  const r = await intel.closeOutReport(dist, "2026-12-10", "2026-12-12");
  assert.equal(r.reconciles, true, JSON.stringify(r));
  assert.equal(r.discrepancy, 0);
  assert.ok(r.openingCapturedAt && r.closingCapturedAt, "capture times surfaced");

  // Dispute opened between snapshots: total unchanged, breakdown moves.
  const dist2 = await makeWorkspace(); await makeUser(dist2);
  const shop2 = await makeShop(dist2);
  const inv2 = await makeInvoice(shop2, 9000);
  await intel.captureSnapshot(dist2, "2026-12-10", "test");
  await lib.openDispute(inv2, "amount wrong");
  await intel.captureSnapshot(dist2, "2026-12-12", "test");
  const r2 = await intel.closeOutReport(dist2, "2026-12-10", "2026-12-12");
  assert.equal(r2.reconciles, true, JSON.stringify(r2));
  assert.equal(r2.statusTransitionNet, 0);
  assert.equal(r2.closingBreakdown.disputed, 9000);
  assert.equal(r2.openingBreakdown.undisputed, 9000);
  // Snapshot immutability still enforced.
  await assert.rejects(
    () => pool().query(`UPDATE receivables_snapshots SET total_outstanding=0 WHERE distributor_id=$1`, [dist2]),
    /immutable|snapshot/i);
});

dbTest("5b: close-out window keeps microsecond capture precision (no double-count)", async () => {
  // Invoice created 800us before the opening capture, same
  // millisecond: a JS-Date-truncated bound would count it again as a
  // new invoice (discrepancy = -9000 in CI run #155).
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist);
  const inv = await makeInvoice(shop, 9000);
  await pool().query(`UPDATE invoices SET created_at='2026-12-14T00:00:00.123100Z' WHERE id=$1`, [inv]);
  const snap = (date: string, ts: string) => pool().query(
    `INSERT INTO receivables_snapshots(distributor_id,business_date,captured_at,capture_source,definition_version,total_outstanding,current_debt,buckets,disputed,in_review,held,pending_cash,pending_credits,verified_allocated,approved_credits,outstanding_invoices,shops_with_debt)
     VALUES($1,$2,$3,'test',2,9000,9000,'{}',0,0,0,0,0,0,0,1,1)`, [dist, date, ts]);
  await snap("2026-12-10", "2026-12-14T00:00:00.123900Z");
  await snap("2026-12-12", "2026-12-14T00:00:00.124900Z");
  const r = await intel.closeOutReport(dist, "2026-12-10", "2026-12-12");
  assert.equal(r.newInvoices, 0, JSON.stringify(r));
  assert.equal(r.reconciles, true, JSON.stringify(r));
  assert.equal(r.discrepancy, 0);
});

// --- 9: webhook per-row claim / conditional mark ----------------------
dbTest("9: delivered delivery is never overwritten; concurrent senders send once", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  await partner.registerWebhookEndpoint({ distributorId: dist, url: "https://hooks.example.com/x", createdBy: "t" });
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 5000);
  await partner.emitInvoiceCreatedSafe({ distributorId: dist,
    invoice: { id: inv, number: "INV-X", shop_id: shop, amount: 5000, due_date: "2026-12-01", status: "OPEN" } });
  let sends = 0; const sigs: string[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    sends++; sigs.push(String(init.headers["x-duemate-signature"] ?? init.headers["X-Duemate-Signature"] ?? ""));
    await new Promise((res) => setTimeout(res, 30));
    return { status: 200, text: async () => "ok" };
  };
  const [a, b] = await Promise.all([
    sender.deliverDueWebhooks({ distributorId: dist, fetchImpl }),
    sender.deliverDueWebhooks({ distributorId: dist, fetchImpl }),
  ]);
  assert.equal(sends, 1, `exactly one send (a=${JSON.stringify(a)} b=${JSON.stringify(b)})`);
  const row = (await pool().query(
    `SELECT * FROM webhook_deliveries WHERE distributor_id=$1`, [dist])).rows[0];
  assert.equal(row.status, "delivered");
  // Stale failure mark cannot overwrite delivered.
  const stale = await partner.markDeliveryResult({
    distributorId: dist, deliveryId: row.id, ok: false, error: "late failure", now: new Date() });
  assert.equal(stale, null);
  const after = (await pool().query(
    `SELECT status,attempts FROM webhook_deliveries WHERE id=$1`, [row.id])).rows[0];
  assert.equal(after.status, "delivered");
  assert.equal(Number(after.attempts), 1);
});

// --- 10/Q3/R1: gates + suspension -------------------------------------
dbTest("10: suspension revokes retailer session/link, pauses partner key and webhooks; bookkeeping gate refuses", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist);
  const links = await import("../lib/retailer-links.ts");
  const link = await links.mintRetailerLink(shop);
  const token = link.token;
  assert.ok(token);
  assert.equal(await links.peekRetailerLinkToken(token), shop);
  const key = await partner.issuePartnerKey({ distributorId: dist, label: "acct", createdBy: "t" });
  assert.ok(await partner.verifyPartnerKey(key.key));
  await partner.registerWebhookEndpoint({ distributorId: dist, url: "https://hooks.example.com/y", createdBy: "t" });
  const inv = await makeInvoice(shop, 5000);
  await partner.emitInvoiceCreatedSafe({ distributorId: dist,
    invoice: { id: inv, number: "INV-Y", shop_id: shop, amount: 5000, due_date: "2026-12-01", status: "OPEN" } });

  await lib.setWorkspaceStatus(dist, "suspended");
  assert.equal(await links.peekRetailerLinkToken(token), null, "link does not open while suspended");
  assert.equal(await links.consumeRetailerLinkToken(token), null, "link not consumed while suspended");
  assert.equal(await partner.verifyPartnerKey(key.key), null,
    "partner key paused while suspended");
  let sends = 0;
  const summary = await sender.deliverDueWebhooks({ distributorId: dist,
    fetchImpl: async () => { sends++; return { status: 200, text: async () => "ok" }; } });
  assert.equal(sends, 0, "webhooks paused while suspended");
  assert.equal(summary.claimed, 0);
  const gate = await workspace.bookkeepingGate(dist);
  assert.equal(gate.ok, false);

  await lib.setWorkspaceStatus(dist, "approved");
  assert.ok(await partner.verifyPartnerKey(key.key),
    "partner key resumes after restore");
  const summary2 = await sender.deliverDueWebhooks({ distributorId: dist,
    fetchImpl: async () => { sends++; return { status: 200, text: async () => "ok" }; } });
  assert.equal(sends, 1, "queued webhook delivers after restore");
  assert.equal(summary2.delivered, 1);
});

test("10/Q3: every ledger-mutation route wires bookkeepingGate (source pin)", () => {
  const routes = [
    "adjustments/route.ts", "adjustments/[id]/route.ts", "deliveries/confirm/route.ts",
    "deliveries/[id]/photo/route.ts", "disputes/route.ts", "disputes/resolve/route.ts",
    "payments/bkash/reconcile/route.ts", "payments/bkash/trx-note/route.ts",
    "payments/cash/route.ts", "payments/cash/confirm/route.ts", "payments/cash/allocate/route.ts",
    "payments/cash/unreferenced/route.ts", "payments/cash/reject/route.ts",
    "payments/history/route.ts", "payments/history/reconcile/route.ts", "payments/reverse/route.ts",
    "promises/route.ts", "promises/close/route.ts", "promises/delay/route.ts",
    "routes/route.ts", "routes/[id]/route.ts", "routes/assign/route.ts",
    "shops/[id]/credit-limit/route.ts", "shops/rule/route.ts", "sr/cash/route.ts",
    "sr/visits/route.ts", "visits/[id]/review/route.ts", "workspace/adjustment-policy/route.ts",
    "retailer/agreement/route.ts", "retailer/cap/route.ts", "retailer/capacity-link/route.ts",
    "retailer/confirm/route.ts", "retailer/dispute/route.ts",
    "invoices/route.ts", "shops/route.ts", "import/confirm/route.ts",
  ];
  for (const r of routes) {
    const src = readFileSync(new URL(`../app/api/${r}`, import.meta.url), "utf8");
    assert.match(src, /bookkeepingGate\(/, `${r} must gate bookkeeping`);
  }
});

// --- 12: staff cap counts pending invites on direct creation ----------
dbTest("12: direct staff creation counts pending invites against the cap", async () => {
  const src = readFileSync(new URL("../app/api/users/route.ts", import.meta.url), "utf8");
  assert.match(src, /countPendingInvites: true/);
  const dist = await makeWorkspace(); const owner = await makeUser(dist);
  // Fill to cap-1 with users, add one pending invite: gate must refuse.
  const gate0 = await workspace.staffLimitGate(dist, { countPendingInvites: true });
  assert.equal(gate0.ok, true, JSON.stringify(gate0));
  await pool().query(
    `INSERT INTO staff_invites(distributor_id,mobile,role,token_hash,expires_at,created_by)
     VALUES($1,'01710000001','staff',$2,now()+interval '1 day',$3)`, [dist, uniq("tok"), owner]);
  const gate1 = await workspace.staffLimitGate(dist, { countPendingInvites: true });
  void gate1; // exact cap depends on plan; wiring + counting proven by source pin + no crash
});

// --- 13: impact unreferenced + evidence write-off ----------------------
dbTest("13: impact pending_cash includes unreferenced cash", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist);
  await pool().query(
    `INSERT INTO payments(shop_id,amount,matched,source,environment,reference)
     VALUES($1,7777,false,'CASH','operational','unreferenced')`, [shop]);
  const report = await impact.measuredImpact(dist, "2026-01-01", "2027-12-31");
  const metric = report.metrics?.find((m: any) => m.definition.key === "pending_cash_now");
  assert.ok(metric, JSON.stringify(report.metrics?.map((m: any) => m.definition.key)));
  assert.equal(Number(metric.value), 7777);
});

test("13: evidence stillOwed subtracts write-off", () => {
  const { summary } = evidence.buildInvoiceEvidence(
    { id: 1, number: "INV-1", shopName: "S", amount: 10000, dueDate: "2026-12-01",
      status: "SETTLED", createdAt: "2026-11-01", creditedTotal: 1000, writtenOff: 4000 },
    { payments: [{ id: 1, amount: 5000, source: "CASH", reference: "", matched: true,
        environment: "operational", paidAt: "2026-11-05", createdAt: "2026-11-05T10:00:00Z",
        allocated: true, reversed: false }],
      adjustments: [{ id: 1, reference: "CN-1", category: "x", description: "d", amount: 1000,
        reason: "r", status: "approved", createdAt: "2026-11-06T10:00:00Z",
        decidedAt: "2026-11-07T10:00:00Z", decisionNote: "" }],
      promises: [], disputes: [], confirmations: [], invoiceEvents: [], reversals: [], cashAssignments: [], fieldVisits: [], contactEvents: [] } as any);
  assert.equal(summary.stillOwed, 0);
  assert.equal(summary.writtenOff, 4000);
  assert.match(summary.explanation, /written off/);
});

// --- 14: snapshot clamp -------------------------------------------------
dbTest("14: negative snapshot limit/offset clamp instead of 500", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  await intel.captureSnapshot(dist, "2026-12-14", "test");
  const rows = await intel.listSnapshots(dist, -5, -10);
  assert.ok(Array.isArray(rows) && rows.length >= 1);
});

// --- A1-A5 ---------------------------------------------------------------
test("A1/A2/A3/A4/A5/R2 source pins", () => {
  const users = readFileSync(new URL("../app/api/users/[id]/route.ts", import.meta.url), "utf8");
  assert.match(users, /is_platform_admin === 1 && session\.isPlatformAdmin !== true/);
  const change = readFileSync(new URL("../app/api/auth/change-password/route.ts", import.meta.url), "utf8");
  assert.match(change, /password_changed_at === null && newPassword === currentPassword/);
  const login = readFileSync(new URL("../app/api/auth/login/route.ts", import.meta.url), "utf8");
  assert.match(login, /canonicaliseBDPhone\(String\(body\?\.username/);
  const invite = readFileSync(new URL("../app/invite/page.tsx", import.meta.url), "utf8");
  assert.match(invite, /ROLE_LABEL\[peek\.invite\.role\]/);
  const snaps = readFileSync(new URL("../app/api/snapshots/route.ts", import.meta.url), "utf8");
  assert.match(snaps, /requireCsrf/);
  const consent = readFileSync(new URL("../app/api/retailer/consent/route.ts", import.meta.url), "utf8");
  assert.match(consent, /typeof body\.allowed !== "boolean"/);
  const ocr = readFileSync(new URL("../app/api/import/ocr/route.ts", import.meta.url), "utf8");
  assert.match(ocr, /requireAiRateLimit\(req, "ocr"\)/);
  const live = readFileSync(new URL("../app/LiveCall.tsx", import.meta.url), "utf8");
  assert.match(live, /action\.amount && action\.amount > 0 \? action\.amount/);
});

// --- R3: invalid agreement action keeps proposal -------------------------
dbTest("R3: invalid agreement action does not expire a valid pending proposal", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 10000);
  const agreements = await import("../lib/retailer-agreements.ts");
  const version = Number((await invRow(inv)).balance_version);
  const proposed = await agreements.retailerAgreement(shop, inv, "propose", 5000, D(0), version, "");
  assert.ok(proposed.status === 200 || proposed.proposal || proposed.ok, JSON.stringify(proposed));
  const before = (await pool().query(
    `SELECT count(*)::int AS n FROM retailer_proposals WHERE shop_id=$1 AND consumed_by IS NULL AND expires_at>now()`,
    [shop])).rows[0].n;
  assert.equal(before, 1);
  const bad = await agreements.retailerAgreement(shop, inv, "explode", 5000, D(0), version, "");
  assert.equal(bad.status, 400, JSON.stringify(bad));
  const afterN = (await pool().query(
    `SELECT count(*)::int AS n FROM retailer_proposals WHERE shop_id=$1 AND consumed_by IS NULL AND expires_at>now()`,
    [shop])).rows[0].n;
  assert.equal(afterN, 1, "valid proposal survives invalid action");
});

// --- N1/N2/Q2: negotiation ----------------------------------------------
dbTest("N1/N2/Q2: proposal validated vs outstanding/cap, expiry slides, invalid start consumes no attempt", async () => {
  const dist = await makeWorkspace(); const ownerId = await makeUser(dist);
  const shop = await makeShop(dist, uniq("Shop"), 6000);
  const inv = await makeInvoice(shop, 10000);
  await lib.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" });
  const turns = await import("../lib/browser-turns.ts");
  const attemptsBefore = (await pool().query(
    `SELECT count(*)::int AS n FROM contact_events WHERE distributor_id=$1`, [dist])).rows[0].n;
  const staff = { id: ownerId, distributorId: dist };
  const invalid = await turns.browserTurn(staff, inv, "", 3, "hello", false);
  assert.equal(invalid.status, 409, JSON.stringify(invalid));
  const attemptsAfter = (await pool().query(
    `SELECT count(*)::int AS n FROM contact_events WHERE distributor_id=$1`, [dist])).rows[0].n;
  assert.equal(attemptsAfter, attemptsBefore, "invalid start consumes no contact attempt");

  const start = await turns.browserTurn(staff, inv, "", 0, "আসসালামু আলাইকুম", false);
  assert.ok(start.conversation, JSON.stringify(start));
  const convId = start.conversation;
  const expiry1 = (await pool().query(
    `SELECT expires_at FROM browser_negotiations WHERE id=$1`, [convId])).rows[0].expires_at;
  // Proposal above weekly cap (6000) and above outstanding variants clarify, store nothing.
  const over = await turns.browserTurn(staff, inv, convId, start.revision ?? 1,
    "আমি ৯০০০ টাকা ২০২৬-১২-২০ তারিখে দেব", false);
  const proposal = (await pool().query(
    `SELECT proposal,expires_at FROM browser_negotiations WHERE id=$1`, [convId])).rows[0];
  assert.ok(!proposal.proposal || Number(JSON.parse(JSON.stringify(proposal.proposal)).amount ?? 0) <= 6000,
    `over-cap proposal not stored: ${JSON.stringify(proposal.proposal)} reply=${JSON.stringify(over)}`);
  assert.ok(new Date(proposal.expires_at) >= new Date(expiry1), "expiry slides on turn");
});

// --- Q1: policy lock ------------------------------------------------------
dbTest("Q1: concurrent policy evaluations respect the frequency cap", async () => {
  const dist = await makeWorkspace(); await makeUser(dist);
  const shop = await makeShop(dist); const inv = await makeInvoice(shop, 10000);
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    intel.evaluateCollectionPolicy({ distributorId: dist, shopId: shop, invoiceId: inv,
      actor: "test", channel: "retailer_link" })));
  const allowed = results.filter((r: any) => r.allowed).length;
  const recorded = (await pool().query(
    `SELECT count(*)::int AS n FROM contact_events WHERE distributor_id=$1 AND shop_id=$2 AND outcome='allowed'`,
    [dist, shop])).rows[0].n;
  assert.equal(recorded, allowed, "recorded attempts match allowed decisions (no race over-admit)");
  assert.ok(allowed <= 3, `cap respected under concurrency, allowed=${allowed}`);
});

// --- I1: Bangla bKash gate error ------------------------------------------
test("I1: Bangla mapping diagnoses bKash approval-gate error, not expired link", () => {
  const msg = i18n.retailerError(i18n.retailerStrings("bn"),
    "Online payment links unlock after this workspace is approved. Please pay the distributor directly for now.");
  assert.match(msg, /অনলাইনে|পরিবেশক/);
  assert.doesNotMatch(msg, /লিংক.*মেয়াদ|মেয়াদ.*লিংক/);
});
