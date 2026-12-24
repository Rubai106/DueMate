// v0.27.2 — regressions for the remaining 2026-12-22 live-E2E issues
// (brief: duemate-v0271-remaining-fix-brief-2026-12-22). P1–P3.
// Immediate post-action state is asserted, not after-reload state.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("e2e_fixes_0272", { disposable: true });
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const D = await import("../lib/disputes.ts");
const { applyDeliveryShift } = await import("../lib/delivery-shift.ts");
const { formatDateBD } = await import("../lib/dates.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('E2E272 Traders') RETURNING id")).rows[0].id as number;
const ownerId = await db.createUser("e2e272-boss", "x", "admin", D1);
const owner = { id: ownerId, role: "admin" };
const shop = await db.createShop("E2E272 Store", "01711000098", 500000, D1);
const today = dhakaTodayISO();
const plus = (n: number) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test("P1-1 immediate state: the delivery answer shifts the row on screen at once (25th -> 27th, 2 days late)", () => {
  // The exact E2E shape: promised 25 Dec, delivered 22 Dec against an
  // agreed 20 Dec, so 2 days late and the date moves to 27 Dec.
  const onScreen = { id: 7, promisedDate: "2026-12-25", originalPromisedDate: null, deliveryLateDays: 0 };
  const immediate = applyDeliveryShift(onScreen, {
    promiseId: 7, promisedDate: "2026-12-27", originalPromisedDate: "2026-12-25", deliveryLateDays: 2,
  });
  assert.equal(immediate.promisedDate, "2026-12-27", "confirmed list / close-out date moves immediately");
  assert.equal(immediate.originalPromisedDate, "2026-12-25");
  assert.equal(immediate.deliveryLateDays, 2, "two-way record reads 2 days late immediately, not on time");
  // Refreshed props that already carry the shift are left untouched.
  const refreshed = { ...immediate };
  assert.equal(applyDeliveryShift(refreshed, {
    promiseId: 7, promisedDate: "2026-12-27", originalPromisedDate: "2026-12-25", deliveryLateDays: 2,
  }), refreshed);
});

test("P1-1 server shift answer carries everything the immediate update needs", async () => {
  const inv = await db.createInvoice(shop, "E2E272-DELIVERY", 10000, plus(10));
  const lock = await db.lockPromiseAtomic(inv, 5000, plus(5));
  assert.equal(lock.ok, true, JSON.stringify(lock));
  const promiseId = (await pool.query("SELECT id FROM promises WHERE invoice_id=$1", [inv])).rows[0].id as number;
  const r = await db.confirmDeliveryCommand(D1, "e2e272-boss", {
    promiseId, deliveryDate: today, expected: plus(-2), products: "10 cartons soap", price: 10000,
    evidence: "note", partial: false, key: "e2e272-delivery-1",
  }) as { status: number; shift?: { daysLate: number; shiftDays: number; effectiveDate: string; originalDate: string } };
  assert.equal(r.status, 201, JSON.stringify(r));
  assert.equal(r.shift?.daysLate, 2);
  assert.equal(r.shift?.originalDate, plus(5));
  assert.equal(r.shift?.effectiveDate, plus(7), "promised date shifted by the 2 late days");
  // Panels consume the answer immediately (no refresh dependency).
  const panel = read("app/PromisePanel.tsx");
  assert.match(panel, /applyDeliveryShift\(rawProm, shiftOverrides\[rawProm\.id\]\)/);
  assert.match(panel, /duemate:delivery-shift/);
  const list = read("app/ConfirmedCommitments.tsx");
  assert.match(list, /addEventListener\("duemate:delivery-shift"/);
  assert.match(list, /applyDeliveryShift\(row, overrides\[row\.id\]\)/);
  assert.match(read("app/dashboard/promises/page.tsx"), /<PromiseBoard today=\{todayISO\} agreed=\{lockedPromises\}/);
  assert.match(read("app/PromiseBoard.tsx"), /<ConfirmedCommitments rows=\{A\} \/>/);
});

test("P1-2 reviewer assignment persists and a partly-right decision saves with its credit note", async () => {
  const inv = await db.createInvoice(shop, "E2E272-DISPUTE", 10000, plus(10));
  const id = await db.openDispute(inv, "charged for goods not received", "WRONG_AMOUNT", undefined,
    { openedBy: "retailer", disputedAmount: 4000 });
  const assigned = await D.assignDispute(D1, owner, id, ownerId);
  assert.equal(assigned.status, 200, JSON.stringify(assigned));
  const [detail] = await D.disputeDetails(D1, { disputeId: id });
  assert.equal(detail.assigned_to, ownerId, "assignment sticks in the record the card re-reads");
  const decided = await D.decideDispute(D1, owner, id, {
    outcome: "partly_upheld", reason: "Part of the charge was wrong", correctionAmount: 1000,
  });
  assert.equal(decided.status, 200, JSON.stringify(decided));
  assert.match(String(decided.message), /Credit note CN-\d+/, "decision names its credit note");
  const [afterDecision] = await D.disputeDetails(D1, { disputeId: id });
  assert.notEqual(afterDecision.status, "OPEN");
  assert.equal(afterDecision.decision?.outcome, "partly_upheld");
  // Whole-bill freeze stayed while open, and the decision itself
  // moved no money (credit note pending approval).
  const invRow = (await pool.query("SELECT status FROM invoices WHERE id=$1", [inv])).rows[0];
  assert.equal(invRow.status, "OPEN", "decided dispute reopens the bill");
});

test("P1-2 card shows the real reason, times out, and applies assignment/decided state immediately", () => {
  const card = read("app/DisputeResolveCard.tsx");
  assert.match(card, /AbortController/);
  assert.match(card, /setTimeout\(\(\) => controller\.abort\(\), 20000\)/);
  assert.match(card, /Not saved: \$\{reason\}/, "failure carries the reason, never a bare Not saved.");
  assert.doesNotMatch(card, /b\.error \?\? "Not saved\."/);
  assert.match(card, /value=\{assignedTo \?\? ""\}/, "select is local state, not server props");
  assert.match(card, /if \(!saved\) setAssignedTo\(before\)/, "refused assignment reverts visibly");
  assert.match(card, /setDecidedLocally\(true\)/);
  const route = read("app/api/disputes/[id]/route.ts");
  assert.match(route, /catch \(e\)/, "thrown errors answer JSON with the message");
  assert.match(route, /status: 500/);
});

test("P2-3 kept receipt shows the verified/kept date and verified wording, promised date beside it", async () => {
  const inv = await db.createInvoice(shop, "E2E272-RECEIPT", 3000, plus(10));
  const lock = await db.lockPromiseAtomic(inv, 3000, plus(4));
  assert.equal(lock.ok, true, JSON.stringify(lock));
  const cash = await db.recordCashPaymentAtomic(inv, 3000, "CASH", "collector", "e2e272-cash-1");
  assert.equal(cash.ok, true, JSON.stringify(cash));
  if (cash.ok) assert.ok((await db.confirmCashPaymentAtomic(cash.paymentId, D1)).ok);
  const receipt = (await pool.query(
    "SELECT r.code FROM receipts r JOIN promises p ON p.id=r.promise_id WHERE p.invoice_id=$1", [inv])).rows[0];
  assert.ok(receipt?.code, "kept promise minted a receipt");
  const v = await db.verifyReceipt(receipt.code) as Record<string, unknown>;
  assert.equal(v.valid, true);
  assert.equal(v.kind, "kept commitment");
  assert.match(String(v.provenance), /verified payment/);
  assert.doesNotMatch(String(v.kind) + String(v.provenance) + String(v.environment), /fulfillment|historical/);
  assert.equal(v.eventDate, today, "event date is the verified day, not the future promised date");
  assert.equal(v.promised_date, plus(4), "promised date kept as its own fact");
  const page = read("app/receipts/verify/page.tsx");
  assert.match(page, /Kept \/ verified date/);
  assert.match(page, /Promised for/);
});

test("P3-8 recent invoices are newest first by creation, whatever their due dates", async () => {
  const a = await db.createInvoice(shop, "E2E272-RECENT-A", 1000, plus(30));
  const b = await db.createInvoice(shop, "E2E272-RECENT-B", 1000, plus(1));
  const c = await db.createInvoice(shop, "E2E272-RECENT-C", 1000, plus(15));
  const rows = await db.listRecentInvoices(D1, 3);
  assert.deepEqual(rows.map((r) => r.id), [c, b, a], "newest created first");
  assert.match(read("app/dashboard/evidence/page.tsx"), /listRecentInvoices\(distributorId, 12\)/);
});

test("P3-7 Bangla dates carry Bangla month names; English unchanged", () => {
  assert.equal(formatDateBD("2026-12-24"), "24 Dec 2026");
  const bn = formatDateBD("2026-12-24", "bn");
  assert.match(bn, /ডিসে/, `Bangla month name, got ${bn}`);
  assert.doesNotMatch(bn, /Dec/);
  const page = read("app/retailer/page.tsx");
  assert.match(page, /formatDateBD\(inv\.due_date, lang\)/);
  const agreements = read("app/retailer/RetailerAgreements.tsx");
  assert.match(agreements, /formatDateBD\(p\.promised_date, "bn"\)/);
  assert.match(agreements, /formatDateBD\(c\.due_date, "bn"\)/);
});

test("P2-4/P3-5/P3-6 retailer banners, confirm persistence, closed form, gap", () => {
  const agreements = read("app/retailer/RetailerAgreements.tsx");
  assert.match(agreements, /setTimeout\(\(\) => setMsg\(null\), 10000\)/, "success banner clears itself");
  assert.match(agreements, /aria-label=\{L\("বন্ধ করুন", "Dismiss"\)\}/);
  const actions = read("app/retailer/RetailerActions.tsx");
  assert.match(actions, /useState\(alreadyConfirmed\)/, "amount confirmation survives refresh");
  assert.match(read("app/retailer/page.tsx"), /alreadyConfirmed=\{Boolean\(inv\.confirmation/);
  const agreement = read("app/retailer/AgreementActions.tsx");
  assert.match(agreement, /if\(action==="confirm"\)setDone\(true\)/);
  assert.match(agreement, /I want to change the terms/);
  assert.match(agreement, /flex flex-wrap items-center gap-3/, "receipt link and Review button have a gap");
  assert.match(read("app/retailer/page.tsx"), /flex flex-wrap items-center gap-2 text-sm/);
});
