// UI defects pass (post-v0.25.3 E2E): stale Money cards after confirm /
// bKash re-check, sidebar badge counts, practice consent guidance,
// retailer consent label + withdraw confirmation + toast language,
// bKash outstanding + sandbox contrast, and the low list (toasts with
// shop/invoice, hidden search filters, bKash-note outstanding, dispute
// history decision, partly-right amount, status wording, close-out
// reversed dates, "(or null)" jargon, ROI clamp note, duplicated
// partly-right text).
import { periodProblem } from "../lib/date-input.ts";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { consentBlockedState } from "../lib/consent.ts";
import { decisionTextWithoutOutcome, statusLabel } from "../lib/dispute-labels.ts";
import { roi } from "../lib/intelligence.ts";
import { retailerError, retailerStrings } from "../lib/retailer-i18n.ts";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const { schema, db } = await setupTestSchema("ui_defects_0254");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const D = await import("../lib/disputes.ts");
const { shopRecords } = await import("../lib/shop-profile.ts");

test("1: Money confirm/re-check cannot act on stale cards", () => {
  const blocks = read("app/SettlementBlocks.tsx");
  assert.match(blocks, /useTransition/);
  assert.match(blocks, /resolvedCash/);
  assert.match(blocks, /disabled=\{busy !== "" \|\| refreshing\}/);
  const panel = read("app/BkashReconciliationPanel.tsx");
  assert.match(panel, /useTransition/);
  assert.match(panel, /doneAttempts/);
  assert.match(panel, /doneItems/);
  assert.match(panel, /disabled=\{busyAttemptId !== null \|\| refreshing\}/);
});

test("5: sidebar Retailers badge counts owing shops; Agreements tooltip says what it counts", async () => {
  const owing = await db.createShop("Owing Store", "01712000001", 60000);
  await db.createShop("Clear Store", "01712000002", 60000);
  await db.createInvoice(owing, "UI-OWE-1", 5000, "2027-01-01");
  const settledShop = await db.createShop("Settled Store", "01712000003", 60000);
  const inv = await db.createInvoice(settledShop, "UI-SET-1", 3000, "2027-01-01");
  await pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [inv]);
  const counts = await db.sidebarCounts(1);
  assert.equal(counts.shops, 1, "only the shop with money still owed counts");
  const sidebar = read("app/DashboardSidebar.tsx");
  assert.match(sidebar, /`\$\{n\} owing`/);
  assert.match(sidebar, /invoices needing a person — open dispute or human review, counted once per invoice/);
});

test("7: practice shows consent unblock guidance when blocked", () => {
  assert.equal(consentBlockedState(null), "never-granted");
  assert.equal(consentBlockedState({ calls_allowed: 0, channel: "retailer-link", withdrawn_at: "2026-12-01" }), "withdrawn");
  assert.equal(consentBlockedState({ calls_allowed: 0, channel: "staff-toggle", withdrawn_at: "2026-12-01" }), "switched-off");
  assert.equal(consentBlockedState({ calls_allowed: 1, channel: "staff-toggle" }), "incomplete");
  assert.equal(consentBlockedState({ calls_allowed: 1, channel: "retailer-link", consent_version: "1", consent_granted_at: "2026-12-01", scope: "ai-calls" }), null);
  assert.equal(consentBlockedState({ calls_allowed: 1, channel: "seed-demo", consent_version: "demo-1", consent_granted_at: "2026-12-01" }), "incomplete");
  assert.equal(consentBlockedState({ calls_allowed: 1, channel: "seed-demo", consent_version: "demo-1", consent_granted_at: "2026-12-01" }, { demoWorkspace: true }), null);
  const practice = read("app/dashboard/practice/page.tsx");
  assert.match(practice, /practiceConsentGate\(rec, \{ demoWorkspace: demo \}\)/);
  assert.doesNotMatch(practice, /consentBlockedState: null/);
});

test("9: retailer consent label by source, withdraw confirmation, toast language, bKash outstanding, sandbox contrast", () => {
  for (const lang of ["en", "bn"] as const) {
    const t = retailerStrings(lang);
    assert.ok(t.consentGrantedLink.length > 10, lang);
    assert.match(t.consentGrantedAttested, /\{how\}/);
    assert.ok(t.consentWithdrawConfirmButton.length > 10, lang);
    assert.match(t.payOutstanding, /\{remaining\}/);
  }
  const actions = read("app/retailer/RetailerActions.tsx");
  assert.match(actions, /consentGrantedAttested/);
  assert.match(actions, /if \(granted && !armed\)/);
  assert.match(actions, /payOutstanding/);
  assert.doesNotMatch(actions, /text-pink-200/);
  assert.match(actions, /text-\[#8a0f45\]/);
  assert.match(read("app/retailer/page.tsx"), /source=\{source\}/);
  // Toast language follows the UI: raw English server errors never
  // reach the Bangla page, including RetailerAgreements.
  assert.doesNotMatch(read("app/retailer/RetailerAgreements.tsx"), /String\(r\.body\.error|String\(body\.error/);
  const bn = retailerError(retailerStrings("bn"), "invoice not found");
  assert.match(bn, /[\u0980-\u09FF]/);
  assert.match(retailerError(retailerStrings("en"), "invoice not found"), /could not find that bill/);
  // bKash reconciliation panel shows outstanding + shop.
  const panel = read("app/BkashReconciliationPanel.tsx");
  assert.match(panel, /still outstanding on this invoice/);
  assert.match(read("app/dashboard/settlement/page.tsx"), /outstanding: outstandingOf/);
  assert.doesNotMatch(read("app/dashboard/settlement/page.tsx"), /text-\[#9a6a00\]/);
});

test("10: toasts carry shop/invoice; hidden search filters are visible and clearable", () => {
  const blocks = read("app/SettlementBlocks.tsx");
  assert.match(blocks, /item\.shopName.*item\.invoiceNumber.*data\.message/);
  assert.match(blocks, /sel\?\.shopName.*sel\?\.number.*data\.message/);
  assert.match(read("app/DisputeResolveCard.tsx"), /d\.shopName.*d\.number.*ok/);
  const retailers = read("app/dashboard/retailers/page.tsx");
  assert.match(retailers, /Searching all retailers — filters are paused/); // v0.26.0 wording
  assert.doesNotMatch(retailers, /\{!query && \(\s*<nav aria-label="Show"/);
  assert.match(read("app/dashboard/queue/page.tsx"), /Clear the due-date filter/);
  assert.match(read("app/dashboard/settlement/page.tsx"), /Clear search/);
  assert.match(read("app/dashboard/settlement/page.tsx"), /Clear invoice search/);
});

test("10: bKash-note dropdown shows outstanding, not the full amount", () => {
  const blocks = read("app/SettlementBlocks.tsx");
  assert.match(blocks, /\{i\.number\} — \{i\.shopName\} — \{formatTaka\(i\.remaining\)\} still owed/);
  assert.doesNotMatch(blocks, /formatTaka\(i\.amount\)/);
});

test("10: partly-right amount is recorded; decision text is not duplicated; history shows the decision", async () => {
  assert.equal(
    decisionTextWithoutOutcome("Partly right — part of the balance to be corrected. Two cartons were short."),
    "Two cartons were short."
  );
  assert.equal(decisionTextWithoutOutcome("Plain reason"), "Plain reason");
  const shop = await db.createShop("Dispute Store", "01712000004", 60000);
  const inv = await db.createInvoice(shop, "UI-DSP-1", 10000, "2027-01-01");
  const id = await db.openDispute(inv, "two cartons short", "DAMAGED_OR_MISSING", undefined,
    { openedBy: "retailer", disputedAmount: 1800 });
  const ownerId = (await pool.query(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ('ui-owner','x','admin',1,now()) RETURNING id"
  )).rows[0].id as number;
  const owner = { id: ownerId, role: "admin" };
  const tooMuch = await D.decideDispute(1, owner, id,
    { outcome: "partly_upheld", reason: "Checked the delivery note", correctionAmount: 2000 });
  assert.equal(tooMuch.status, 400, "correction cannot exceed the disputed amount");
  const decided = await D.decideDispute(1, owner, id,
    { outcome: "partly_upheld", reason: "Checked the delivery note", correctionAmount: 1200 });
  assert.equal(decided.status, 200);
  assert.equal(decided.correctionAmount, 1200);
  const records = await shopRecords(1, shop);
  const row = records.disputes.find((d) => d.id === id)!;
  assert.equal(row.reason, "two cartons short", "the retailer's reason stays the reason");
  assert.match(row.decision ?? "", /Correction: ৳1,200 to be credited/);
  assert.ok(row.decidedAt);
  const profile = read("app/dashboard/shops/[id]/page.tsx");
  assert.match(profile, /Decision\{d\.decidedAt/);
  assert.match(profile, /decisionTextWithoutOutcome\(d\.decision\)/);
  assert.match(read("app/DisputeResolveCard.tsx"), /Correction amount — how much of the bill is wrong/);
});

test("10: status wording, close-out reversed dates, no '(or null)', ROI clamp note", () => {
  assert.equal(statusLabel("HISTORICAL_REVIEW"), "Historical payment under review — held");
  assert.equal(statusLabel("OPEN"), "Open — still owed");
  assert.equal(statusLabel("submitted"), "Waiting for approval");
  assert.doesNotMatch(read("app/dashboard/evidence/page.tsx"), /<td>\{[mr]\.status\}<\/td>/);
  const closeOut = read("app/dashboard/close-out/page.tsx");
  // v0.28.0: the refusal's words live in the shared rule (lib/date-input.ts).
  assert.match(closeOut, /const dateError = periodProblem\(from, to, today\)/);
  assert.match(String(periodProblem("2026-12-10", "2026-12-01", "2026-12-22")), /The start date .* is after the end date/);
  assert.match(String(periodProblem("2026-12-10", "2026-12-01", "2026-12-22")), /Swap them — the start must come first/); // v0.26.0: refused, not replaced
  assert.match(closeOut, /No summary or export was produced/);
  for (const f of ["app/api/routes/assign/route.ts", "app/api/shops/[id]/credit-limit/route.ts"]) {
    assert.doesNotMatch(read(f), /\(or null\)/, f);
  }
  const clamped = roi({ staff: 2, hoursPerMonth: 40, costPerHour: 200, reductionPct: 150, subscription: null, otherCost: 0 });
  assert.equal(clamped.effectiveReductionPct, 100);
  assert.equal(clamped.reductionClamped, true);
  assert.equal(clamped.potentialSaving, 16000);
  const normal = roi({ staff: 2, hoursPerMonth: 40, costPerHour: 200, reductionPct: 25, subscription: null, otherCost: 0 });
  assert.equal(normal.reductionClamped, false);
  assert.match(read("app/dashboard/business/Calculator.tsx"), /reductionClamped/);
});
