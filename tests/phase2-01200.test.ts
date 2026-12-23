import {addDaysISO} from "../lib/rules.ts";
import {grantSharedCapacity} from "./test-helpers.ts";
// v0.12.0 Phase 2 (§16) — P0 financial correctness + security
// regression tests. Each test proves the invariant the item states;
// the defect each one catches was reproduced first (see
// FIX_REPORT.md): settle left promises LOCKED, disputes still
// consumed cap, caps differed per distributor, the delivery shift
// moved only the due date, UTC "today" shifted Dhaka dates, LiveCall
// locked the original amount, reconciliations were unscoped, and the
// browser demo ignored stop requests.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("phase2_01200", {disposable:true});

process.env.RECEIPT_HMAC_SECRET = "phase2-test-hmac-secret";
process.env.RETAILER_LINK_SECRET = "phase2-test-link-secret";

const call = await import("../lib/call.ts");
const dates = await import("../lib/dates.ts");

after(() => teardownTestSchema(schema, db));

function src(rel: string): string {
  return readFileSync(path.join(process.cwd(), ...rel.split("/")), "utf8");
}

// One shop + one OPEN invoice + one LOCKED promise, all fresh. The
// phone is unique per fixture: lockedTotalForShop sums across shops
// sharing a phone, so a reused phone would count other fixtures'
// promises too.
function datePlus(days:number) {return addDaysISO(dates.dhakaTodayISO(),days);}
async function fixture(amount = 10000, promisedDate = dates.dhakaTodayISO(), weeklyCap = 50000) {
  const phone = `0171${String(Math.floor(Math.random() * 9000000 + 1000000))}`;
  const shopId = await db.createShop("Test Store", phone, weeklyCap, 1);
  const invoiceId = await db.createInvoice(shopId, `INV-${Math.floor(Math.random() * 90000 + 10000)}`, amount, "2026-12-05");
  const lock = await db.lockPromiseAtomic(invoiceId, amount, promisedDate);
  assert.equal(lock.ok, true, "fixture promise must lock");
  return { shopId, invoiceId, promiseId: (lock as { promiseId: number }).promiseId };
}

// --- Item 1: settle releases the promise -------------------------------

test("item 1: confirming full cash payment settles the invoice AND closes its promise as KEPT with a receipt", async () => {
  const { shopId, invoiceId, promiseId } = await fixture(10000);
  const rec = await db.recordCashPaymentAtomic(invoiceId, 10000, "CASH", "CASH · recorded by boss", `key-1-${invoiceId}`);
  assert.equal(rec.ok, true);
  const conf = await db.confirmCashPaymentAtomic((rec as { paymentId: number }).paymentId);
  assert.equal(conf.ok, true);
  assert.equal((conf as { settled: boolean }).settled, true);
  const invoice = (await db.listInvoices()).find((i) => i.id === invoiceId)!;
  assert.equal(invoice.status, "SETTLED");
  const promise = (await db.listPromises()).find((p) => p.id === promiseId)!;
  assert.equal(promise.status, "KEPT", "settlement must close the promise, not leave it LOCKED");
  assert.equal((await db.listReceipts()).filter((r) => r.promise_id === promiseId).length, 1, "a KEPT promise mints exactly one receipt");
  assert.equal(await db.lockedTotalForShop(shopId, dates.dhakaTodayISO()), 0, "settled promise consumes no weekly capacity");
});

test("item 1: direct settleInvoice (no outer transaction) also releases the promise", async () => {
  const { shopId, invoiceId, promiseId } = await fixture(5000);
  await db.recordPayment(invoiceId, 5000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  await db.settleInvoice(invoiceId);
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "SETTLED");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)!.status, "KEPT");
  assert.equal(await db.lockedTotalForShop(shopId, dates.dhakaTodayISO()), 0);
});

test("item 1: a partial payment does NOT close the promise", async () => {
  const { invoiceId, promiseId } = await fixture(10000);
  const rec = await db.recordCashPaymentAtomic(invoiceId, 4000, "CASH", "CASH · recorded by boss", `key-part-${invoiceId}`);
  assert.equal(rec.ok, true);
  const conf = await db.confirmCashPaymentAtomic((rec as { paymentId: number }).paymentId);
  assert.equal((conf as { settled: boolean }).settled, false);
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)!.status, "LOCKED");
});

// --- Item 2: dispute releases the capacity hold -----------------------

test("item 2: opening a dispute drops the promise out of the locked total; resolving it brings it back exactly once", async () => {
  const { shopId, invoiceId } = await fixture(10000);
  assert.equal(await db.lockedTotalForShop(shopId, dates.dhakaTodayISO()), 10000);
  await db.openDispute(invoiceId, "goods arrived damaged", "OTHER");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "DISPUTED");
  assert.equal(await db.lockedTotalForShop(shopId, dates.dhakaTodayISO()), 0, "disputed promise must stop counting against capacity");
  // A new promise on the same retailer still fits under the freed cap.
  const shop2 = await db.createShop("Second Store", "01710000002", 50000, 1);
  const inv2 = await db.createInvoice(shop2, `INV-${Math.floor(Math.random() * 90000 + 10000)}`, 8000, "2026-12-06");
  // Different phone, so this only proves the disputed amount is free, not the cap math.
  void inv2;
  await db.resolveDispute(invoiceId, "replacement agreed");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.status, "OPEN");
  assert.equal(await db.lockedTotalForShop(shopId, dates.dhakaTodayISO()), 10000, "resolved dispute restores the hold exactly once");
});

// --- Item 3: weekly cap syncs across distributors ----------------------

test("item 3: setShopWeeklyCap updates every shop sharing the retailer's phone, across distributors", async () => {
  const s1 = await db.createShop("Same Retailer D1", "01710000009", 50000, 1);
  const s2 = await db.createShop("Same Retailer D2", "01710000009", 50000, 2);
await grantSharedCapacity(s1,s2);
  const other = await db.createShop("Other Retailer", "01710000010", 50000, 1);
  await db.setShopWeeklyCap(s1, 20000);
  const shops = await db.listShops();
  assert.equal(shops.find((s) => s.id === s1)!.weekly_cap, 20000);
  assert.equal(shops.find((s) => s.id === s2)!.weekly_cap, 20000, "same phone under distributor 2 must see the same cap");
  assert.equal(shops.find((s) => s.id === other)!.weekly_cap, 50000, "a different phone is untouched");
});

// --- Item 4: Two-Way Promise date consistency --------------------------

test("item 4: delivery shift moves due date from its own due date and promise separately (v0.23.5), idempotent", async () => {
  const { invoiceId, promiseId } = await fixture(10000, dates.dhakaTodayISO());
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-03", "rice 10 bags", 10000, "photo", "2026-12-01");
  const first = await db.applyDeliveryShift(promiseId, deliveryId);
  assert.equal(first.daysLate, 2);
  assert.equal(first.shiftDays, 2);
  assert.equal(first.effectiveDate, datePlus(2));
  // v0.23.5: due date (fixture 2026-12-05) shifts by shiftDays from
  // itself — it is NOT overwritten with the promised date.
  assert.equal(first.effectiveDueDate, "2026-12-07");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.due_date, "2026-12-07");
  const promise = (await db.listPromises()).find((p) => p.id === promiseId)!;
  assert.equal(promise.promised_date, datePlus(2), "promise date must move with the due date");
  assert.equal(promise.original_promised_date, dates.dhakaTodayISO());
  const second = await db.applyDeliveryShift(promiseId, deliveryId);
  assert.equal(second.effectiveDate, datePlus(2), "re-applying must not shift twice");
  assert.equal((await db.listInvoices()).find((i) => i.id === invoiceId)!.due_date, "2026-12-07");
  assert.equal((await db.listPromises()).find((p) => p.id === promiseId)!.promised_date, datePlus(2));
});

// --- Item 5: Dhaka dates everywhere ------------------------------------

test("item 5: dhakaTodayISO uses the Dhaka calendar, not UTC — 00:30 Dhaka is the new day even though UTC is still yesterday", () => {
  // 2026-12-02 18:30 UTC = 2026-12-03 00:30 Dhaka (+06:00).
  assert.equal(dates.dhakaTodayISO(new Date("2026-12-02T18:30:00Z")), "2026-12-03");
  // 2026-12-02 17:30 UTC = 2026-12-02 23:30 Dhaka — still the old day.
  assert.equal(dates.dhakaTodayISO(new Date("2026-12-02T17:30:00Z")), "2026-12-02");
});

test("item 5: buildCallSystem dates the call on the Dhaka day, not the UTC day", async () => {
  const shopId = await db.createShop("Dhaka Store", "01710000011", 50000, 1);
  const invoiceId = await db.createInvoice(shopId, "INV-DHK1", 9000, "2026-12-20");
  const invoice = (await db.listInvoices()).find((i) => i.id === invoiceId)!;
  const shop = (await db.listShops()).find((s) => s.id === shopId)!;
  // 00:30 Dhaka on Thursday 2026-12-03; UTC still says Wednesday 2026-12-02.
  const sys = await call.buildCallSystem(invoice, shop, new Date("2026-12-02T18:30:00Z"));
  assert.match(sys, /Thursday 2026-12-03/, "today must be the Dhaka date");
  assert.match(sys, /Friday 2026-12-04/, "the week ahead must follow the Dhaka date");
  assert.doesNotMatch(sys, /Wednesday 2026-12-02/);
});

// --- Item 6: LiveCall uses the remaining balance -----------------------

test("item 6: LiveCall locks the REMAINING balance, never the original invoice amount (source pin)", async () => {
  const live = src("app/LiveCall.tsx");
  assert.match(live, /remaining/, "LiveCall must work from a remaining balance");
  assert.doesNotMatch(
    live,
    /Math\.min\(action\.amount, shop\.amount\)/,
    "must not clamp the promise to the original invoice amount"
  );
  assert.doesNotMatch(live, /Lock the promise — \$\{fmt\(shop\?\.amount/, "lock button must not offer the original amount");
  // v0.25.0: the browser conversation lives on Follow-up · Practice.
  const queue = src("app/dashboard/practice/page.tsx");
  // v0.21.2 (final audit B19): same remaining balance, from the batched
  // per-invoice allocation totals instead of one query per shop.
  // v0.22.0: the face value net of approved credit notes (netFace), minus
  // verified payments — still the remaining balance, never the original amount.
  assert.match(queue, /const remaining = Math\.max\(0, netFace\(inv\) - \(paid\.get\(inv\.id\) \?\? 0\)\)/, "the practice page must pass the remaining balance to the call UI");
  const panel = src("app/CallPanel.tsx");
  assert.match(panel, /remaining/, "CallShop must carry the remaining balance");
});

// --- Item 7: reconciliation scoping ------------------------------------

test("item 7: listOpenPaymentReconciliations scoped to a distributor never shows another distributor's records", async () => {
  const mk = async (distributorId: number, number: string, phone: string) => {
    const shopId = await db.createShop(`Recon ${number}`, phone, 50000, distributorId);
    const invoiceId = await db.createInvoice(shopId, number, 7000, "2026-12-05");
    const attempt = await db.createPaymentAttempt(invoiceId, 7000);
    const payId = await db.recordPayment(invoiceId, 7000, "BKASH", "trx", false);
    const info = await db.getPool().query("INSERT INTO payment_reconciliations (attempt_id, invoice_id, payment_id, amount, trx_id, reason) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id", [attempt.id, invoiceId, payId, 7000, `TRX-${number}`, "verified but unmatched"]);
    return Number(info.rows[0].id);
  };
  const r1 = await mk(1, "INV-REC1", "01710000021");
  const r2 = await mk(2, "INV-REC2", "01710000022");
  const d1 = (await db.listOpenPaymentReconciliations(1)).map((r) => r.id);
  const d2 = (await db.listOpenPaymentReconciliations(2)).map((r) => r.id);
  assert.ok(d1.includes(r1), "distributor 1 sees its own item");
  assert.ok(!d1.includes(r2), "distributor 1 must NOT see distributor 2's item");
  assert.ok(d2.includes(r2), "distributor 2 sees its own item");
  assert.ok(!d2.includes(r1), "distributor 2 must NOT see distributor 1's item");
  const route = src("app/api/payments/bkash/reconcile/route.ts");
  assert.match(route, /invoiceIsMine/, "the reconcile route must still tenant-check each item it touches");
});

// --- Item 8: opt-out works in the browser path -------------------------

test("item 8: a stop request in the browser call revokes permission immediately and blocks every future call", async () => {
  const shopId = await db.createShop("Opt Out Store", "01710000031", 50000, 1);
  const invoiceId = await db.createInvoice(shopId, "INV-OPT1", 6000, "2026-12-20");
  await db.setPermission(shopId, true, { capturedBy: "system", channel: "retailer-phone" }); // retailer channel: v0.19.0 strict consent — the gate must pass for the stop-request path to run
  assert.equal((await db.getPermissions()).get(shopId), true);
  const result = await call.runCallTurn(invoiceId, [
    { role: "assistant", content: "আসসালামু আলাইকুম, হিসাবটা কি ঠিক আছে?" },
    { role: "user", content: "আর ফোন করবেন না" },
  ]);
  assert.equal(result.ok, true, "opt-out must answer, not error");
  assert.equal((result as { action: { type: string } }).action.type, "STOP");
  assert.equal((await db.getPermissions()).get(shopId), false, "permission must be revoked and persist");
  const record = (await db.getPermissionRecords()).get(shopId)!;
  assert.equal(record.captured_by, "retailer");
  assert.ok(record.withdrawn_at, "revocation must be timestamped");
  const gate = await call.canPhoneCall(invoiceId);
  assert.equal(gate.ok, false, "future calls must be blocked everywhere by the gate");
  assert.equal((gate as { status: number }).status, 403);
  // A second stop request is still a STOP, not a model call — and the
  // gate already blocks, so runCallTurn refuses before the model.
  const again = await call.runCallTurn(invoiceId, [
    { role: "user", content: "আর ফোন করবেন না" },
  ]);
  assert.equal(again.ok, false);
});

test("item 8: LiveCall ends the demo on a STOP action and offers a typed reply (source pin)", () => {
  const live = src("app/LiveCall.tsx");
  assert.match(live, /STOP/, "LiveCall must handle the STOP action from the server");
  assert.match(live, /আর ফোন করব না|Calls stopped|no more calls/i, "LiveCall must tell the user calls have stopped");
  assert.match(live, /type as the retailer|Type your reply|typed/i, "LiveCall must offer a typed fallback when audio fails");
});

// --- Item 13: canned script is training material only ----------------

test("item 13: the canned CallPanel script is labelled training material only and fakes no outcome (source pin)", () => {
  const panel = src("app/CallPanel.tsx");
  assert.match(panel, /Training material only/, "CallPanel must be labelled training material only");
  assert.doesNotMatch(panel, /Balance confirmed · promise: Friday/, "the fake 'promise locked' ending must be gone");
  assert.match(panel, /no promise was locked and no call was made/, "the sample must say plainly that nothing was locked or dialled");
  const practice = src("app/dashboard/practice/page.tsx");
  assert.match(practice, /fixed wording, for training/i, "the practice page labels the sample the same way");
  assert.doesNotMatch(src("app/dashboard/queue/page.tsx"), /CallPanel|LiveCall/, "the work queue carries no demo call");
});

// --- Item 10: fake payout card is gone --------------------------------

test("item 10: the fake 'Next payout: Scheduled' card is deleted from the landing page (source pin)", () => {
  const landing = src("app/Landing.tsx");
  assert.doesNotMatch(landing, /Next payout/, "no payout card anywhere on the landing page");
  assert.doesNotMatch(landing, /figCard/, "the deleted card's element id must be gone too");
});

// --- Items 11 + 12: operational dashboard, no sidebar Lock % -----------

test("item 11: dashboard shows the money strip, a conditional first step + demo badge, and no pilot card (source pin)", () => {
  const dash = src("app/dashboard/page.tsx");
  // v0.15.0, Batch 4, audit J-P1-01: the old six labels are the money
  // strip now — Disputed is an amount ("no ask"), Promised carries
  // its earliest date, attention excludes disputed and promised
  // shops. "Total outstanding" is gone: disputed money is never
  // mixed into outstanding-to-chase.
  // v0.25.0: Today shows the money position, each figure defined in a line
  // (lib/money.ts), and what needs action (lib/today.ts).
  // Now one total split into three parts that add up to it, then what came
  // in, with reported cash and promises kept apart from received money.
  for (const label of ["Owed to you", "Late", "Not due yet", "Has a problem", "Received in", "Reported, not checked", "Promised, not paid", "How this is counted", "Reported cash and promises are not money yet"]) {
    assert.match(dash, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `dashboard must show "${label}"`);
  }
  assert.doesNotMatch(dash, /Promise-kept/, "decorative promise-kept % must be gone");
  // (v0.16.0, P2 batch, audit J-P2-10: the card is now a real branch —
  // full card at zero invoices, one muted line otherwise — and the
  // badge lives once in the TopBar, gated on seeded data.)
  assert.match(dash, /showChecklist && workspace/, "the setup checklist shows only while setup is unfinished");
  assert.match(dash, /href: "\/dashboard\/add-records"/, "Today links to adding retailers and invoices");
  const top = src("app/dashboard/ui.tsx");
  assert.match(top, /isSampleScopeWorkspace\(me\.distributorId\)/, "demo badge must be conditional on actual seeded state");
  // J-P1-01 removes the pilot card from the Overview entirely — the
  // honest "no pilot yet" line belongs in the submission summary,
  // not on the working dashboard.
  assert.doesNotMatch(dash, /Status — pilot evidence/, "no pilot-evidence section on the Overview");
  assert.doesNotMatch(dash, /getPilotEvidence/, "the Overview no longer reads pilot evidence");
  assert.match(dash, /moneyByShop\(distributorId, todayISO\)/, "the figures come from the one shared definition (lib/money.ts)");
});

test("item 12: the sidebar Promise Lock percentage is gone (source pin)", () => {
  const sidebar = src("app/DashboardSidebar.tsx");
  assert.doesNotMatch(sidebar, /Promise Lock/, "no Promise Lock block in the sidebar");
  assert.doesNotMatch(sidebar, /% of cap|of cap/, "no cap percentage anywhere");
  assert.doesNotMatch(sidebar, /SidebarLock/, "the lock prop type must be gone");
  const layout = src("app/dashboard/layout.tsx");
  assert.doesNotMatch(layout, /lock=\{\{/, "layout must not pass a lock to the sidebar");
});

// --- Item 14: STRIPE_SIM out of user-facing flows ----------------------

test("item 14: simulated payments never headline or join real totals (source pin)", () => {
  const settle = src("app/dashboard/settlement/page.tsx");
  assert.match(settle, /!isSimulatedPayment\(p\.source\)/, "latest matched must exclude simulated payments");
  assert.match(settle, /Simulated test payments/, "simulated payments live in their own labelled section");
  assert.doesNotMatch(settle, /Matched \(simulated/, "no simulated headline anymore");
  const dash = src("app/dashboard/page.tsx");
  // v0.15.0, Batch 4, audit J-P1-01: the dashboard no longer
  // totals collected inline — it routes every strip figure through
  // computeMoneyStrip, which excludes simulated payments in
  // lib/money-strip.ts (same rule, one definition).
  // v0.25.0: "Verified in <month>" comes from verifiedReceived, which
  // excludes simulated sources in SQL, like the money strip did.
  assert.match(dash, /verifiedReceived\(distributorId, monthStart, todayISO\)/, "dashboard figures come from the shared definition");
  // v0.25.4: verifiedReceived reads allocated_payments, whose view
  // (migration 0034) only admits operational/demo/sandbox money —
  // simulated payments carry environment='simulation' (0004/0034
  // trigger) and never enter the view, so they never count.
  assert.match(src("lib/money.ts"), /FROM allocated_payments a/, "verified totals come from the scoped view");
  assert.match(src("migrations/0034_demo_workspace_bkash.js"), /environment IN \('demo','sandbox'\)/, "view admits only operational/demo/sandbox money");
  assert.match(src("migrations/0034_demo_workspace_bkash.js"), /environment='simulation'/, "simulated sources are forced to simulation environment");
  const strip = src("lib/money-strip.ts");
  assert.match(strip, /isSimulatedPaymentSource/, "the strip excludes simulated payments by source");
  assert.match(strip, /STRIPE_SIM/, "simulated Stripe checkout never counts as collected");
  const ui = src("app/dashboard/ui.tsx");
  assert.match(ui, /isSimulatedPayment/, "the simulated-payment check is shared");
});

// --- Item 15: coin tower -------------------------------------------------

test("item 15: dead tower deleted, live coin loads vendored three.js once, pauses when hidden/offscreen, static fallback (source pin)", () => {
  assert.throws(
    () => readFileSync(path.join(process.cwd(), "app/CoinTower.tsx")),
    /ENOENT/,
    "app/CoinTower.tsx must be deleted"
  );
  const landing = src("app/LandingClient.tsx");
  assert.doesNotMatch(landing, /cdnjs|cdn/, "no CDN three.js load anywhere");
  assert.match(landing, /THREE_LOCAL = "\/three\.min\.js"/, "three.js loads once from the vendored local file");
  assert.match(landing, /setTimeout\(\(\) => \{\s*script\.remove\(\);\s*fail\(\);/, "the script load has a timeout that shows the fallback");
  assert.match(landing, /document\.hidden/, "rendering pauses when the tab is hidden");
  assert.match(landing, /IntersectionObserver/, "rendering pauses when the coin is offscreen");
  const page = src("app/Landing.tsx");
  assert.match(page, /<LandingClient/, "the recoloured coin renders in the hero (design apply)");
  assert.match(page, /t\.receipt\.label/);
});

// --- Item 16: bKash reconciliation UI ------------------------------------

test("item 16: the settlement page shows the bKash reconciliation UI for the owner (source pin)", () => {
  const settle = src("app/dashboard/settlement/page.tsx");
  assert.match(settle, /BkashReconciliationPanel/, "settlement page must render the reconciliation panel");
  assert.match(settle, /listOpenPaymentReconciliations\(distributorId\)/, "open items are listed scoped to the distributor");
  assert.match(settle, /me\.role === "admin"/, "reconciliation UI is owner-only");
  const panel = src("app/BkashReconciliationPanel.tsx");
  assert.match(panel, /Apply to invoice/, "owner can apply an item to its invoice");
  assert.match(panel, /Close with note/, "owner can close an item with a note");
  assert.match(panel, /\/api\/payments\/bkash\/reconcile/, "the panel posts to the existing reconcile route");
});

// --- Item 18: atomic imports --------------------------------------------

test("item 18: a batch with a globally-duplicate number saves the valid rows and creates NO partial shop for the duplicate", async () => {
  const shopId = await db.createShop("Existing Store", "01710000041", 50000, 1);
  await db.createInvoice(shopId, "INV-DUP1", 1000, "2026-12-05");
  const result = await db.confirmImportAtomic(
    [
      { shopName: "Brand New Shop", number: "INV-NEW1", amount: 3000, dueDate: "2026-12-10" },
      // Same number already exists (under this distributor): the old
      // loop created "Ghost Shop" and THEN failed on the invoice.
      { shopName: "Ghost Shop", number: "INV-DUP1", amount: 2000, dueDate: "2026-12-11" },
    ],
    1
  );
  assert.equal(result.created, 1);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].error, /already exists/);
  assert.equal((await db.listInvoices()).filter((i) => i.number === "INV-NEW1").length, 1, "valid row saved");
  assert.equal((await db.listShops()).filter((s) => s.name === "Ghost Shop").length, 0, "no partial shop for the failed row");
  assert.equal((await db.listShops()).filter((s) => s.name === "Brand New Shop").length, 1);
});

test("item 18: a duplicate number inside one batch saves once and skips the second row", async () => {
  const result = await db.confirmImportAtomic(
    [
      { shopName: "Batch Shop", number: "INV-BATCH1", amount: 1000, dueDate: "2026-12-10" },
      { shopName: "Batch Shop", number: "INV-BATCH1", amount: 1000, dueDate: "2026-12-10" },
    ],
    1
  );
  assert.equal(result.created, 1);
  assert.equal(result.skipped.length, 1);
  assert.equal((await db.listInvoices()).filter((i) => i.number === "INV-BATCH1").length, 1);
});
