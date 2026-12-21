// Defect fixes D1–D10 (post-v0.25.5 E2E, v0.25.7).
// Behavioural checks for the pure definitions plus source pins for
// the UI refresh/count wiring that needs a browser to observe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { interpretTurn } from "../lib/browser-turns.ts";
import { isStopRequest } from "../lib/call.ts";
import { retailerError, retailerStrings } from "../lib/retailer-i18n.ts";
import { prioritise } from "../lib/rules.ts";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("D1: practice stop/thamun is a stop, acknowledged, transcript kept", () => {
  for (const said of ["stop", "thamun", "থামুন", "please stop", "ekhon thamun", "just stop"])
    assert.equal(interpretTurn(said, "2026-12-20").intent, "stop", said);
  for (const said of ["stop the delivery", "don't stop", "thamun bolini"])
    assert.notEqual(interpretTurn(said, "2026-12-20").intent, "stop", said);
  assert.equal(isStopRequest("thamun"), true);
  assert.equal(isStopRequest("stop"), true);
  const live = read("app/LiveCall.tsx");
  assert.match(live, /thamun\|thamen/);
  assert.match(live, /you asked us to stop calling/);
  assert.match(live, /Conversation transcript/);
});

test("D2: retailer EN errors are plain and correct; BN cap message is not mistranslated", () => {
  const en = retailerStrings("en"), bn = retailerStrings("bn");
  assert.match(retailerError(en, "invoice is retailer_hold"), /paused while a person reviews/);
  assert.match(retailerError(en, "category must be one of WRONG_CHARGE, OTHER"), /Choose what is wrong/);
  assert.match(retailerError(en, "allowed (boolean) is required"), /call permission could not be saved/);
  assert.match(retailerError(en, "shop not found"), /could not find that bill/);
  assert.doesNotMatch(retailerError(en, "some_internal_status"), /_/);
  // Already-plain English passes through.
  assert.equal(retailerError(en, "Choose the invoice and give a reason."), "Choose the invoice and give a reason.");
  // The committed-cap error must not read as a whole-number error in BN.
  const capBn = retailerError(bn, "Your weekly limit cannot be below the ৳5,000 already committed this week. Choose ৳5,000 or more, or wait until next week.");
  assert.match(capBn, /[\u0980-\u09FF]/);
  assert.doesNotMatch(capBn, /পূর্ণ টাকায়/);
  // Agreement/capacity errors go through the same localiser.
  assert.match(read("app/retailer/AgreementActions.tsx"), /retailerError\(retailerStrings/);
  assert.match(read("app/retailer/CapacityLink.tsx"), /retailerError\(retailerStrings/);
});

test("D3: retailer UI refreshes after proposal/dispute, no stale clickable cards", () => {
  const agreements = read("app/retailer/RetailerAgreements.tsx");
  assert.match(agreements, /visibleProposals/);
  assert.match(agreements, /setDecided/);
  assert.doesNotMatch(agreements, /location\.reload/);
  assert.match(agreements, /router\.refresh\(\)/);
  const actions = read("app/retailer/RetailerActions.tsx");
  assert.match(actions, /const \[done, setDone\] = useState\(false\)/);
  assert.match(actions, /disabled=\{busy \|\| done\}/);
  assert.match(read("app/retailer/AgreementActions.tsx"), /setAmount\(""\);setDate\(""\)/);
  assert.match(read("app/retailer/page.tsx"), /key=\{`\$\{inv\.id\}-\$\{inv\.status\}-\$\{inv\.balance_version\}`\}/);
});

test("D4: bKash reconciliation dedupes, excludes settled failures, counts agree", () => {
  const db = read("lib/db.ts");
  const attempts = db.slice(db.indexOf("export async function listBkashAttemptsNeedingVerification"),
    db.indexOf("export async function resolvePaymentReconciliation"));
  assert.match(attempts, /DISTINCT ON \(bkash_payment_id\)/);
  assert.match(attempts, /i\.status <> 'SETTLED'/);
  const recon = db.slice(db.indexOf("export async function listOpenPaymentReconciliations"),
    db.indexOf("export interface BkashAttemptNeedingVerificationRow"));
  assert.match(recon, /coalesce\(pr\.trx_id/);
  // Today counts the same pending set as the panel.
  const today = read("lib/today.ts");
  assert.match(today, /DISTINCT ON \(pa\.bkash_payment_id\)/);
  assert.match(today, /NOT EXISTS \(SELECT 1 FROM payment_reconciliations pr/);
  // The Money heading count is the two lists' lengths.
  assert.match(read("app/dashboard/settlement/page.tsx"),
    /bKash reconciliation \(\{bkashAttemptsToRecheck\.length \+ openReconciliations\.length\}\)/);
  assert.match(read("app/BkashReconciliationPanel.tsx"), /Open reconciliation items \(\{visibleItems\.length\}\)/);
});

test("D5: queue is most-overdue first, held last, explained", () => {
  const ranked = prioritise([
    { amount: 999999, dueDateISO: "2026-12-19", keptPromises: 5, totalPromises: 5, disputeOpen: false },
    { amount: 100, dueDateISO: "2026-11-20", keptPromises: 0, totalPromises: 0, disputeOpen: false },
    { amount: 5000, dueDateISO: "2026-12-01", keptPromises: 0, totalPromises: 0, disputeOpen: false },
    { amount: 888888, dueDateISO: "2026-01-01", keptPromises: 0, totalPromises: 0, disputeOpen: true },
    { amount: 777777, dueDateISO: "2026-02-01", keptPromises: 0, totalPromises: 0, disputeOpen: false, held: true },
  ], "2026-12-20");
  assert.deepEqual(ranked.map((r) => r.index), [1, 2, 0, 3, 4],
    "30-days-overdue small bill first; held/disputed last, most overdue first among themselves");
  // v0.26.0: the rule sentence is lib/worklist.ts ORDER_RULE, shown by the queue page.
  assert.match(read("lib/worklist.ts"), /Most overdue first/);
  assert.match(read("app/dashboard/queue/page.tsx"), /ORDER_RULE/);
});

test("D6: assigned-to-you count includes assigned disputes and updates on assign", () => {
  const db = read("lib/db.ts");
  assert.match(db, /export async function countAssignedToYou/);
  assert.match(db, /d\.assigned_to = \$3/);
  assert.match(db, /e\.assignee = \$2/);
  assert.match(read("app/dashboard/ui.tsx"), /countAssignedToYou\(me\.distributorId, me\.username, me\.userId/);
  // Assigning refreshes the page (TopBar included).
  assert.match(read("app/DisputeResolveCard.tsx"), /router\.refresh\(\)/);
});

test("D7: dispute amounts frozen, remaining shown separately", () => {
  const profile = read("lib/shop-profile.ts");
  assert.match(profile, /amount: r\.disputed_amount === null \? null : Number\(r\.disputed_amount\)/);
  assert.match(profile, /accounting_remainder - coalesce\(f\.written_off,0\)/);
  assert.match(read("app/dashboard/shops/[id]/page.tsx"), /disputed when opened.*still owed now/);
  assert.match(read("lib/disputes.ts"), /accounting_remainder - coalesce\(f\.written_off,0\)/);
  // Retailer dispute form validates against the remaining figure.
  assert.match(read("app/retailer/RetailerActions.tsx"), /partAmount > remaining/);
  assert.match(read("app/retailer/page.tsx"), /remaining=\{remaining\}/);
});

test("D8: Money waiting text refreshes after confirm/reject/record", () => {
  const blocks = read("app/SettlementBlocks.tsx");
  assert.match(blocks, /Cash waiting for owner confirmation \(\{visiblePending\.length\}\)/);
  assert.equal((blocks.match(/setCashMsg\(null\); setOfflineMsg\(null\)/g) ?? []).length, 2,
    "confirm and reject both clear the stale waiting messages");
  assert.match(blocks, /setConfirmMsg\(null\)/);
});

test("D9: routes credit limit -5 is a validation error, message consistent", () => {
  const panel = read("app/RoutesPanel.tsx");
  assert.match(panel, /parsed < 0 \|\| parsed > 1e11/);
  assert.match(panel, /enter the limit as a whole number of taka \(0 or more\), or clear it to set no limit\. Nothing was saved\./);
  const route = read("app/api/shops/[id]/credit-limit/route.ts");
  assert.match(route, /Enter the limit as a whole number of taka \(0 or more\), or clear it to set no limit\./);
  assert.match(route, /limit < 0/);
});

test("D10: invalid retailer link is a labelled 404 with no session bypass", () => {
  const link = read("app/retailer/link/route.ts");
  assert.match(link, /aria-label="Retailer link not found"/);
  assert.match(link, /status: 404/);
  assert.doesNotMatch(link, />Retailer view/);
  assert.doesNotMatch(link, /href="\/retailer"/);
  assert.match(read("app/not-found.tsx"), /aria-label="Page not found"/);
});
