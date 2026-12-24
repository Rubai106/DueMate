// Backend defect fixes D1/D2/D5–D9 (post-v0.25.4 E2E).
// Source-assert style (no test DB in this environment) plus pure
// function checks for the shared definitions:
//  D1 bKash cancel/failure marks the attempt failed (retry unlocked,
//     dashboard waiting count drops), never pending_verification.
//  D2 one collectible/overdue definition: disputed/human/held/paused
//     excluded everywhere; overdue amount+count same set; routes
//     disputed/human counts real; fully-held shop reads On hold.
//  D5 weekly cap cannot drop below this week's committed promises.
//  D6 dispute amounts capped at remaining; decision clears the human
//     flag and always records history; escalate picker excludes
//     already-disputed/human bills and shows outstanding amounts.
//  D7 ROI rejects negative inputs; impact rejects reversed periods.
//  D8 credit-note over-amount error reports the real outstanding.
//  D9 reconciliation lists dedupe the same attempt; cash/credit
//     dropdown data excludes held/disputed bills.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { roi } from "../lib/intelligence.ts";
import { EMPTY_POSITION, shopStatusLabel } from "../lib/money.ts";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const db = read("lib/db.ts");
const money = read("lib/money.ts");

test("D1: bKash cancel/failure fails the attempt, copy says try again", () => {
  const route = read("app/api/payments/bkash/callback/route.ts");
  assert.match(route, /status === "cancel" \|\| status === "failure"/);
  assert.match(route, /await markPaymentAttemptFailed\(attempt\.id\)/);
  assert.doesNotMatch(route, /markPaymentAttemptPendingVerification\(attempt\.id\)/);
  assert.match(route, /Payment did not go through/);
  assert.match(route, /You can try paying again/);
  // Create-checkout lock and dashboard waiting count only count
  // created/executed/pending — a failed attempt holds no reservation.
  assert.match(db, /status IN \('created', 'executed', 'pending_verification'\)/);
  assert.doesNotMatch(db, /status IN \('created', 'executed', 'pending_verification', 'failed'\)\s*\n?\s*AND reserved_until/);
  const today = read("lib/today.ts");
  assert.match(today, /pa\.status='pending_verification'/);
  assert.match(today, /AS bkash_n/);
});

test("D2: collectible excludes disputed/human/held; overdue amount+count same set", () => {
  assert.match(money, /f\.status <> 'OPEN'/);
  assert.match(money, /FROM escalations e WHERE e\.invoice_id = f\.id AND e\.status = 'OPEN'/);
  assert.match(money, /FROM disputes d WHERE d\.invoice_id = f\.id AND d\.status = 'OPEN'/);
  assert.match(money, /sum\(collectible\) FILTER \(WHERE collectible > 0 AND due_date < \$2::date\) AS overdue/);
  assert.match(money, /count\(\*\) FILTER \(WHERE collectible > 0 AND due_date < \$2::date\) AS overdue_invoices/);
  // Routes: disputed count includes human-review cases, overdue
  // amount uses the identical filter as the overdue count.
  assert.match(db, /AS disputed_invoices/);
  assert.match(db, /AS human_invoices/);
  const routeBlock = db.slice(db.indexOf("export async function routeSummaries"), db.indexOf("export async function exportLedgerRows"));
  assert.equal((routeBlock.match(/f\.collectible > 0 AND f\.due_date < \$2::date/g) ?? []).length, 2,
    "routes overdue amount and count share one filter");
  assert.match(routeBlock, /f\.status = 'DISPUTED'\s*\n?\s*OR EXISTS \(SELECT 1 FROM escalations/);
});

test("D2: shop status — fully held reads On hold, never Overdue", () => {
  const held = { ...EMPTY_POSITION, owed: 800, collectible: 0, on_hold: 800, overdue: 0 };
  assert.equal(shopStatusLabel(held).text, "On hold");
  const mixed = { ...EMPTY_POSITION, owed: 1000, collectible: 400, on_hold: 600, overdue: 400 };
  assert.equal(shopStatusLabel(mixed).text, "Overdue", "collectible overdue money still reads Overdue");
  const disputed = { ...EMPTY_POSITION, owed: 300, collectible: 0, disputed: 300 };
  assert.equal(shopStatusLabel(disputed).text, "Disputed");
  assert.equal(shopStatusLabel(EMPTY_POSITION).text, "Nothing owed");
});

test("D5: weekly cap below this week's committed promises is rejected", () => {
  const capBlock = db.slice(db.indexOf("export async function setShopWeeklyCap"), db.indexOf("export async function retailerShop"));
  assert.match(capBlock, /p\.status = 'LOCKED'/);
  assert.match(capBlock, /date_trunc\('week', \$2::date\)/);
  assert.match(capBlock, /if \(weeklyCap < committed\)/);
  assert.match(capBlock, /already committed this week/);
  const route = read("app/api/retailer/cap/route.ts");
  assert.match(route, /catch \(e\)/);
  assert.match(route, /status: 400/);
});

test("D6: dispute amounts frozen; decision clears human flag + records history", () => {
  const disputes = read("lib/disputes.ts");
  assert.match(disputes, /disputed_amount: r\.disputed_amount === null \? null : Number\(r\.disputed_amount\)/);
  // v0.28.0: the release rules moved to releaseHoldTx, shared with human-help cases.
  const resolve = db.slice(db.indexOf("export async function releaseHoldTx"), db.indexOf("export async function resolutionNotesForDistributor"));
  assert.match(resolve, /accounting_remainder FROM invoice_financial_state/);
  assert.match(resolve, /UPDATE escalations SET status='DONE' WHERE invoice_id=\$1 AND status='OPEN'/);
  assert.match(resolve, /decidedRows/);
  assert.match(resolve, /INSERT INTO dispute_events.*'decided'/);
  // Escalate picker excludes already-disputed/human bills, shows outstanding.
  const page = read("app/dashboard/disputes/page.tsx");
  assert.match(page, /i\.status === "OPEN" && !i\.human_help/);
  assert.match(page, /accounting_remainder/);
  const escRoute = read("app/api/escalations/route.ts");
  assert.match(escRoute, /already with a person/);
});

test("D7: ROI negative inputs clamped + reported; impact reversed period rejected", () => {
  const bad = roi({ staff: -2, hoursPerMonth: 40, costPerHour: 200, reductionPct: 25, subscription: null, otherCost: 0 });
  assert.equal(bad.labour, 0, "staff=-2 never yields negative labour");
  assert.deepEqual(bad.invalidInputs, ["staff"]);
  const ok = roi({ staff: 2, hoursPerMonth: 40, costPerHour: 200, reductionPct: 25, subscription: null, otherCost: 0 });
  assert.equal(ok.labour, 16000);
  assert.deepEqual(ok.invalidInputs, []);
  const impact = read("lib/impact.ts");
  assert.match(impact, /if \(from > to\)\s*\n?\s*throw new Error/);
  const page = read("app/dashboard/impact/page.tsx");
  assert.match(page, /dateError/);
  assert.match(page, /swap the dates/);
  const business = read("app/dashboard/business/Calculator.tsx"); // the sum runs in the browser as the sliders move
  assert.match(business, /invalidInputs/);
  assert.match(business, /cannot be negative/);
});

test("D8: credit-note error reports real outstanding, reservation explained", () => {
  assert.match(db, /const outstanding = Math\.max\(0, accounting\);/);
  assert.match(db, /is outstanding, but ৳\$\{reserved\} is reserved by a bKash checkout/);
  assert.doesNotMatch(db, /more than the outstanding balance \(৳\$\{Math\.max\(0, outstanding\)\}\)`, outstanding: Math\.max\(0, outstanding\)/);
});

test("D9: reconciliation dedupes attempts; dropdown data excludes held/disputed", () => {
  const attempts = db.slice(db.indexOf("export async function listBkashAttemptsNeedingVerification"),
    db.indexOf("export async function resolvePaymentReconciliation"));
  assert.match(attempts, /DISTINCT ON \(bkash_payment_id\)/);
  assert.equal((attempts.match(/NOT EXISTS \(SELECT 1 FROM payment_reconciliations pr/g) ?? []).length, 2,
    "attempt with an open reconciliation item is not listed twice");
  const recon = db.slice(db.indexOf("export async function listOpenPaymentReconciliations"),
    db.indexOf("export interface BkashAttemptNeedingVerificationRow"));
  assert.match(recon, /DISTINCT ON \(coalesce\(pr\.trx_id/);
  const lookup = db.slice(db.indexOf("export async function lookupInvoices"),
    db.indexOf("export async function pendingChecks"));
  assert.match(lookup, /f\.status = 'OPEN'/);
  assert.match(lookup, /NOT EXISTS \(SELECT 1 FROM escalations/);
  assert.match(lookup, /NOT EXISTS \(SELECT 1 FROM disputes/);
  assert.match(lookup, /greatest\(f\.accounting_remainder, 0\) AS collectible/);
  const settlement = read("app/dashboard/settlement/page.tsx");
  assert.match(settlement, /i\.status === "OPEN" && !i\.human_help/);
});
