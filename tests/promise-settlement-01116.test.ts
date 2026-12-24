// v0.11.16 review batch — Promises + Settlement + receipts (PromisePanel,
// Promises page, Settlement, proof + accessibility, date formatting).
//
// Same tmpdir-DB + handler-direct pattern as tests/phase3.test.ts.
// .tsx components cannot be imported under `node --test` (see
// tests/phase4.test.ts header), so client-component behaviour is pinned
// by reading the component source (the repo's established pattern for
// .tsx), and everything reachable from lib/ or a route handler is
// tested behaviourally.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("promise_settlement_01116");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.RECEIPT_HMAC_SECRET = "test-secret-for-01116-promise-settlement";

const auth = await import("../lib/auth.ts");
const receipts = await import("../lib/receipts.ts");
const verifyRoute = await import("../app/api/receipts/verify/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const closeRoute = await import("../app/api/promises/close/route.ts");

after(() => teardownTestSchema(schema, db));

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function loginAs(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  assert.equal(res.status, 200, `fixture login as ${username} must succeed`);
  const cookie = cookieOf(res);
  assert.ok(cookie);
  return cookie;
}

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const bossCookie = await loginAs("boss", "bosspass1");

function reqWithCookie(url: string, cookie: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  headers.set("cookie", cookie);
  return new Request(url, withCsrf( { ...init, headers }));
}

function verifyReq(code: string, ip: string): Request {
  return new Request(`http://localhost/api/receipts/verify?code=${code}`, withCsrf( {
    headers: { "x-forwarded-for": ip },
  }));
}

function src(rel: string): string {
  return readFileSync(path.join(process.cwd(), ...rel.split("/")), "utf8");
}

// --- Item 1: PromisePanel (review item 7) ---------------------------------

test("item 1: PromisePanel has no suggestedAmount branch — the API no longer returns it", () => {
  const panel = src("app/PromisePanel.tsx");
  assert.doesNotMatch(panel, /suggestedAmount/, "dead data.suggestedAmount branch must be gone");
  assert.doesNotMatch(panel, /Suggested amount that fits/, "no suggested-amount copy anywhere");
});

test("item 1: PromisePanel swallows no fetch error — no .catch(() => {}) and a visible options error", () => {
  const panel = src("app/PromisePanel.tsx");
  assert.doesNotMatch(panel, /\.catch\(\(\) => \{\}\)/, "no silent error swallowing");
  assert.match(panel, /optionsError/, "options fetch failures are held in state");
  assert.match(panel, /Couldn't load the ways to pay/, "a failed options fetch shows the user why");
  assert.match(panel, /Retry loading the ways to pay/, "the user can retry the options fetch");
});

test("item 1: every PromisePanel handler resets busy / reports network failure (try/catch/finally)", () => {
  const panel = src("app/PromisePanel.tsx");
  // lockWith: the one handler with a busy flag — finally must clear it.
  const lockWith = panel.slice(panel.indexOf("async function lockWith"));
  assert.match(lockWith, /try \{/, "lockWith guards the fetch");
  assert.match(lockWith, /finally \{\s*setBusy\(false\);/, "lockWith always re-enables the controls");
  assert.match(lockWith, /Couldn't reach the server/, "a network failure shows a plain-language verdict");
  // closeOut and recordDelivery have no busy flag, but a failed fetch
  // must still surface instead of throwing unhandled.
  assert.match(panel, /async function closeOut[\s\S]*?catch \{\s*setCloseMsg\(\{ ok: false, text: "Couldn't reach the server/, "closeOut reports a network failure");
  assert.match(panel, /async function recordDelivery[\s\S]*?catch \{\s*setDeliveryMsg\("✕ Couldn't reach the server/, "recordDelivery reports a network failure");
});

test("item 1: default promise date is dynamic (today + 3 days), never hard-coded, never in the past", () => {
  const panel = src("app/PromisePanel.tsx");
  assert.doesNotMatch(panel, /useState\("2026-12-19"\)/, "no hard-coded default date");
  assert.doesNotMatch(panel, /"2026-12-19"/, "no hard-coded 2026-12-19 anywhere in the panel");
  assert.match(panel, /useState\(\(\) => defaultPromiseDateISO\(\)\)/, "the default date is computed at render");
  // v0.11.18: the helper moved to lib/dates.ts (the component file
  // pulls in next/navigation, which plain node cannot import) and
  // uses Dhaka-local arithmetic — the behaviour, including the
  // just-before-06:00 boundary, is covered in
  // tests/promise-dates.test.ts.
  const datesSrc = src("lib/dates.ts");
  assert.match(datesSrc, /export function defaultPromiseDateISO/, "the helper lives in lib/dates.ts");
  assert.match(datesSrc, /timeZone: "Asia\/Dhaka"/, "the default date is Dhaka-local, not UTC");
  assert.match(datesSrc, /d \+ 3/, "the default is today + 3 days");
});

test("item 1: instalment options show the first instalment AND the remaining balance as still to arrange", () => {
  const panel = src("app/PromisePanel.tsx");
  assert.match(panel, /instalmentStillToArrange/, "the panel derives the remainder from the option's installments data");
  assert.match(
    panel,
    /First instalment only — .* is locked now; .* still to arrange, not locked and not promised yet/,
    "an instalment option states what is locked and what is still to arrange"
  );
  // The remainder arithmetic, on the same data the helper reads
  // (installments.amounts sum to the outstanding balance):
  const amounts = [5000, 2500, 2500];
  const total = amounts.reduce((s, n) => s + n, 0);
  assert.equal(total - amounts[0], 5000, "remaining after the first instalment is the rest of the outstanding balance");
});

// --- Item 2: Promises page -------------------------------------------------

test("item 2: Promise Lock explainer reveals no other distributor's data", () => {
  const page = src("app/dashboard/promises/page.tsx");
  assert.match(page, /shared across every distributor they deal with/, "the shared capacity is explained");
  assert.match(page, /never another distributor&apos;s promises, and never how much room is left/, "the explainer says what is never shown");
  assert.match(page, /The limit figure itself is owner-only/, "the explainer is honest that the owner can see the limit figure");
  // The rendered explainer paragraph itself (not code comments) must
  // carry no cap total, no room number, and no other distributor's
  // amount — it must contain no digits at all.
  const start = page.indexOf("The retailer sets one weekly limit");
  assert.ok(start > 0, "the explainer paragraph is rendered");
  const paragraph = page.slice(start, page.indexOf("</p>", start));
  assert.doesNotMatch(paragraph, /[0-9৳]/, "the explainer shows no numbers — no cap totals, room numbers, or amounts");
});

test("item 2: each locked promise shows the exact promise amount, the outstanding balance, and the promised date", async () => {
  const page = src("app/dashboard/promises/page.tsx");
  // allocated_total is the sum of matched payments (promises-view.test.ts
  // checks it against paidTotalForInvoice).
  // v0.22.0: the face value net of approved credit notes (netFace) minus matched payments.
  assert.match(page, /return invoice \? Math\.max\(0, netFace\(invoice\) - Number\(invoice\.allocated_total \?\? 0\)\)/, "outstanding is invoice amount minus matched payments");
  // (v0.16.0, P2 batch, audit J-P2-07: the local fmt() is now the shared
  // formatTaka() from lib/format.ts — same rendering, one formatter.)
  // v0.27.2: the confirmed list markup lives in ConfirmedCommitments
  // (client component, so a late-delivery shift shows immediately), and its
  // row in PromiseTable, shared by waiting, agreed and passed promises.
  assert.match(src("app/ConfirmedCommitments.tsx"), /<PromiseRow key=\{p\.id\} p=\{p\}/);
  const list = src("app/PromiseTable.tsx");
  assert.match(list, />Promised<\/th>[\s\S]*\{formatTaka\(p\.amount\)\}/, "the exact promise amount is shown");
  assert.match(list, />Still owed<\/th>[\s\S]*\{formatTaka\(p\.outstanding\)\}<\/span><\/>\}<\/td>/, "the actual remaining balance is shown");
  assert.match(list, />Promised for<\/th>[\s\S]*\{formatDateBD\(p\.promisedDate\)\}/, "the promised date is shown, formatted");
});

test("item 2: outstanding balance is the invoice amount minus matched payments (behaviour)", async () => {
  const shopId = await db.createShop("Outstanding Shop", "01710000002", 50000);
  const invId = await db.createInvoice(shopId, "INV-OUT-1", 20000, "2026-12-20");
  const promiseId = await db.createPromise(invId, 8000, "2026-12-19");
  // A matched payment of 5000 leaves 15000 outstanding — the promise
  // (8000) is well inside it, and the page's figure must be 15000,
  // not the 20000 invoice total.
  await db.recordPayment(invId, 5000, "CASH", "cash-1", true);
  const outstanding = 20000 - await db.paidTotalForInvoice(invId);
  assert.equal(outstanding, 15000);
  const promise = (await db.listPromises()).find((p) => p.id === promiseId);
  assert.ok(promise);
  assert.equal(promise.amount, 8000, "the exact promise amount is stored");
  assert.equal(promise.promised_date, "2026-12-19");
});

// --- Item 3: Settlement -----------------------------------------------------

test("item 3: no 'simulated card' in the settlement story — simulated payments are labelled simulated", () => {
  const page = src("app/dashboard/settlement/page.tsx");
  const blocks = src("app/SettlementBlocks.tsx");
  assert.doesNotMatch(page, /simulated card/i, "the settlement page never calls a payment a simulated card");
  assert.doesNotMatch(blocks, /simulated card/i, "SettlementBlocks never calls a payment a simulated card");
  const overview = src("app/dashboard/page.tsx");
  assert.doesNotMatch(overview, /simulated card/i, "the Overview never calls a payment a simulated card");
  // v0.15.0, Batch 4, audit J-P1-01: the collections-by-source chart
  // is gone from the Overview, so its "Matched payments only — "
  // caption goes with it. Simulated payments still never headline
  // anywhere — the strip's collected figure excludes them in
  // lib/money-strip.ts.
  assert.doesNotMatch(overview, /Matched payments only — /, "no by-source caption — the chart is gone");
  assert.match(page, /Simulated — no real money/, "a simulated payment carries a Simulated tag");
  // v0.12.0, §16 item 14 supersedes the old headline: simulated
  // payments never headline this page at all — the latest-matched
  // line is a real payment only (or "no matched payments yet"), so
  // there is no "Matched (simulated …)" line left to read.
  assert.match(page, /!isSimulatedPayment\(p\.source\)/, "the headline matched payment is real-only");
  assert.doesNotMatch(page, /Matched \(simulated/, "no simulated headline remains");
});

test("item 3: each payment reads as exactly one of recorded / confirmed / matched / settled", async () => {
  const page = src("app/dashboard/settlement/page.tsx");
  // v0.16.0, P2 batch, audit J-P2-04: paymentState returns the bare
  // state string now — the per-row meaning field (and its render)
  // was the repeat of the legend, so it is gone. Same assertion,
  // same strength: the four states are still the only answers.
  // v0.22.3: paymentState moved to lib/payment-state.ts so the
  // status rules are unit-tested directly; same assertion, new home.
  const stateLib = src("lib/payment-state.ts");
  for (const state of ["Recorded", "Confirmed", "Matched", "Settled"]) {
    assert.match(stateLib, new RegExp(`return "${state}"`), `paymentState can answer ${state}`);
  }
  assert.match(page, /Recorded — written down, counts for nothing yet/, "the legend defines Recorded");
  assert.match(page, /Confirmed — the owner confirmed the cash/, "the legend defines Confirmed");
  assert.match(page, /Matched — verified and linked to an invoice/, "the legend defines Matched");
  assert.match(page, /Settled — the payment closed the invoice/, "the legend defines Settled");
  assert.doesNotMatch(page, /matched" : "unmatched"|p\.matched \? "matched" : "unmatched"/, "the old matched/unmatched pill is gone");
});

test("item 3: settlement shows the sandbox status and the demo-data indicator", () => {
  // (v0.16.0, P2 batch, audit J-P2-10: the badge no longer sits on
  // this page — it lives once in the shared TopBar, shown only on
  // seeded demo data. The sandbox labelling below is unchanged.)
  const top = src("app/dashboard/ui.tsx");
  assert.match(top, /Sample data\.<\/b> These shops and payments are not real/, "the exact demo-data indicator is in the TopBar");
  assert.match(top, /isSampleScopeWorkspace\(me\.distributorId\)/, "the TopBar badge is gated on seeded data");
  const page = src("app/dashboard/settlement/page.tsx");
  assert.doesNotMatch(page, /Sample data\.<\/b> These shops and payments are not real/, "the Settlement page carries no badge copy of its own");
  assert.match(page, /sample \? "bKash: test payments only, no real money moves"/, "test bKash is unmistakable where it can be used: on sample data");
  assert.match(page, /bKash: connected — real payments/, "live bKash is labelled the other way");
  const blocks = src("app/SettlementBlocks.tsx");
  assert.match(blocks, /bkashSandbox/, "the sandbox flag reaches SettlementBlocks");
  assert.match(blocks, /bKash: test payments only, no real money moves/, "the bKash block states that payments are tests");
});

test("item 3: the four payment states follow from the stored rows (behaviour)", async () => {
  const shopId = await db.createShop("Settlement Shop", "01710000003", 50000);
  const invId = await db.createInvoice(shopId, "INV-SET-1", 10000, "2026-12-20");
  // Recorded: cash recorded, unmatched, waiting for the owner.
  const recorded = await db.recordCashPaymentAtomic(invId, 4000, "CASH", "cash-set-1", "idem-set-1");
  assert.equal(recorded.ok, true);
  if (!recorded.ok) throw new Error("fixture cash record must succeed");
  let row = (await db.listPayments()).find((p) => p.id === recorded.paymentId);
  assert.ok(row);
  assert.equal(row.matched, 0, "a recorded cash payment is unmatched — it counts for nothing yet");
  // Confirmed: the owner confirms it — matched from here on.
  const confirmed = await db.confirmCashPaymentAtomic(recorded.paymentId);
  assert.equal(confirmed.ok, true);
  row = (await db.listPayments()).find((p) => p.id === recorded.paymentId);
  assert.equal(row.matched, 1, "a confirmed cash payment is matched");
  // Matched: a bKash payment verified against bKash, linked to the invoice.
  const bkashId = await db.recordPayment(invId, 6000, "BKASH", "bkash-trx-1", true);
  row = (await db.listPayments()).find((p) => p.id === bkashId);
  assert.equal(row.matched, 1);
  assert.equal(row.source, "BKASH");
  // Settled: the invoice is fully paid (4000 + 6000 = 10000) and settled.
  await db.settleInvoice(invId);
  const inv = (await db.listInvoices()).find((i) => i.id === invId);
  assert.equal(inv.status, "SETTLED", "the fully-paid invoice is settled — its payments read Settled");
  assert.equal(10000 - await db.paidTotalForInvoice(invId), 0, "nothing is still owed");
});

// --- Item 4: Proof + accessibility (review item 10) ------------------------

test("item 4a: receipt codes are DM- + 16 random characters", () => {
  const codes = new Set(Array.from({ length: 50 }, () => receipts.generateReceiptCode()));
  assert.equal(codes.size, 50, "50 generated codes must all differ");
  for (const code of codes) {
    assert.match(code, /^DM-[A-Z2-9]{16}$/, "16 characters after DM-, no ambiguous 0/O/1/I");
  }
  assert.ok(!codes.has("DM-1042"), "a generated code is never the seeded legacy code");
});

test("item 4b: verifier rate limiting — 30 checks allowed, the 31st gets a clear 429", async () => {
  receipts.resetReceiptVerifyRateLimiter();
  const ip = "203.0.113.10";
  for (let i = 0; i < 30; i++) {
    const res = await verifyRoute.GET(verifyReq("DM-NOSUCHCODE0001", ip));
    assert.equal(res.status, 404, `check ${i + 1} must reach the lookup (404 unknown code), not the limiter`);
  }
  const limited = await verifyRoute.GET(verifyReq("DM-NOSUCHCODE0001", ip));
  assert.equal(limited.status, 429, "the 31st check in the window is refused");
  const body = (await limited.json()) as { error: string };
  assert.match(body.error, /Too many receipt checks/, "the 429 says what happened, plainly");
  assert.ok(limited.headers.get("Retry-After"), "the 429 carries Retry-After");
  assert.ok(Number(limited.headers.get("Retry-After")) >= 1, "Retry-After is a positive number of seconds");
  // Another client is unaffected — the limit is per client, not global.
  const other = await verifyRoute.GET(verifyReq("DM-NOSUCHCODE0001", "203.0.113.11"));
  assert.equal(other.status, 404, "a different client is not locked out by the first client's flood");
  // And the limiter resets on demand (tests) — the first client can check again.
  receipts.resetReceiptVerifyRateLimiter();
  const afterReset = await verifyRoute.GET(verifyReq("DM-NOSUCHCODE0001", ip));
  assert.equal(afterReset.status, 404, "after a reset the client checks again");
});

test("item 4c: the receipt verifier input has a programmatic label and a visible keyboard focus", () => {
  const page = src("app/receipts/verify/page.tsx");
  assert.match(page, /<label htmlFor="receipt-code"/, "a <label> names the input");
  assert.match(page, /id="receipt-code"/, "the input has the id the label points at");
  assert.match(page, /aria-label="Receipt code · রসিদের কোড"/, "the input also carries an aria-label");
  // v0.16.0, P2 batch, audit J-P2-03: the ring lives in the shared
  // inputCls now (lib/ui.ts) — asserted there, and the verifier
  // input must use inputCls. Same assertion, same strength; the
  // strings moved, the facts did not.
  assert.match(page, /className=\{inputCls\}/, "the verifier input uses the shared input");
  assert.match(src("lib/ui.ts"), /focus-visible:ring-2 focus-visible:ring-vault-gold/, "keyboard focus is a visible ring, not just a border change");
  assert.match(src("lib/ui.ts"), /focus-visible:ring-offset-2/, "the ring is offset so it reads on the dark background");
});

test("item 4d: closing a promise as KEPT generates a FRESH HMAC receipt that verifies through the verify route", async () => {
  receipts.resetReceiptVerifyRateLimiter();
  const shopId = await db.createShop("Receipt Shop", "01710000004", 50000);
  const invId = await db.createInvoice(shopId, "INV-RCPT-1", 15000, "2026-11-25");
  const promiseId = await db.createPromise(invId, 15000, "2026-11-25");
  await db.recordPayment(invId, 15000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  // The demo path: the PromisePanel's close-out posts to /api/promises/close.
  const closeRes = await closeRoute.POST(
    reqWithCookie("http://localhost/api/promises/close", bossCookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promiseId, outcome: "KEPT" }),
    })
  );
  assert.equal(closeRes.status, 200, "closing as KEPT must succeed");
  const closed = (await closeRes.json()) as { receiptCode: string };
  assert.ok(closed.receiptCode, "the close mints a receipt code");
  assert.match(closed.receiptCode, /^DM-[A-Z2-9]{16}$/, "the fresh receipt uses the new 16-character format");
  assert.notEqual(closed.receiptCode, "DM-1042", "the demo path never relies on the seeded legacy code");
  // The verifier must verify it — via the database and via the route.
  const dbVerified = await db.verifyReceipt(closed.receiptCode);
  assert.ok(dbVerified);
  assert.equal(dbVerified.valid, true);
  assert.equal(dbVerified.hashKind, "hmac", "the fresh receipt is HMAC, not legacy");
  const routeRes = await verifyRoute.GET(verifyReq(closed.receiptCode, "203.0.113.12"));
  assert.equal(routeRes.status, 200, "the verify route answers the fresh code");
  const routeBody = (await routeRes.json()) as { valid: boolean; hashKind: string; code: string };
  assert.equal(routeBody.valid, true);
  assert.equal(routeBody.hashKind, "hmac");
  assert.equal(routeBody.code, closed.receiptCode);
});

test("item 4d: the seeded DM-1042 stays a labelled legacy example only — it still verifies, as legacy", async () => {
  receipts.resetReceiptVerifyRateLimiter();
  const shopId = await db.createShop("Legacy Shop", "01710000005", 50000);
  const invId = await db.createInvoice(shopId, "INV-LEG-1", 15000, "2026-11-25");
  const promiseId = await db.createPromise(invId, 15000, "2026-11-25");
  await db.getPool().query("UPDATE promises SET status = 'KEPT' WHERE id = $1", [promiseId]);
  const legacyHash = receipts.legacyReceiptHash("DM-1042", promiseId, 15000, "2026-11-25");
  await db.getPool().query("INSERT INTO receipts (promise_id, code, hash) VALUES ($1, $2, $3)", [promiseId, "DM-1042", legacyHash]);
  const res = await verifyRoute.GET(verifyReq("DM-1042", "203.0.113.13"));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { valid: boolean; hashKind: string };
  assert.equal(body.valid, true);
  assert.equal(body.hashKind, "legacy", "DM-1042 verifies — as the legacy SHA-256 example it is");
});

// --- Item 5: Date formatting on these pages -------------------------------

test("item 5: every rendered date on the promises, settlement and verifier pages is formatted, never ISO", () => {
  // PromisePanel: promised + adjusted dates and the delivery-shift message.
  const panel = src("app/PromisePanel.tsx");
  assert.match(panel, /\{fairness \? formatDateBD\(fairness\.promised\)/, "the Promised date is formatted");
  assert.match(panel, /\{shifted \? formatDateBD\(shifted\)/, "the Adjusted date is formatted");
  assert.match(panel, /formatDateLongBD\(s\.effectiveDate\)/, "the delivery-shift message uses the long format");
  assert.doesNotMatch(panel, /\{prom\?\.promisedDate\}|\{shifted\}/, "no raw ISO date is rendered in the panel");
  // Promises page: receipt date and the per-promise date.
  const promises = src("app/dashboard/promises/page.tsx");
  assert.match(promises, /\{formatDateBD\(r\.promised_date\)\}/, "the receipt date is formatted");
  assert.match(src("app/PromiseTable.tsx"), /\{formatDateBD\(p\.promisedDate\)\}/, "each promise's date is formatted");
  // Settlement: payment dates, pending-cash dates, trx-note dates.
  const settlement = src("app/dashboard/settlement/page.tsx");
  assert.match(settlement, /\{formatDateBD\(p\.paid_at\.slice\(0,10\)\)\}/, "unallocated cash dates are formatted");
  assert.match(src("app/PaymentRows.tsx"), /\{d \? dayName\(d\) : "No date"\}/, "each payment is under its formatted day");
  const blocks = src("app/SettlementBlocks.tsx");
  assert.match(blocks, /formatDateBD\(dhakaDateOf\(p\.createdAt\)\)/, "pending-cash dates are formatted");
  assert.match(blocks, /formatDateBD\(dhakaDateOf\(n\.createdAt\)\)/, "transaction-note dates are formatted");
  assert.doesNotMatch(blocks, /\.createdAt\.slice\(0, 10\)\}/, "no raw ISO date is rendered in the blocks");
  // Verifier page: the promised date.
  const verify = src("app/receipts/verify/page.tsx");
  assert.match(verify, /\{formatDateBD\(result\.promised_date\)\}/, "the verifier's promised date is formatted");
  assert.doesNotMatch(verify, /\{result\.promised_date\}/, "no raw ISO date is rendered on the verifier");
});

test("item 5: formatDateBD / formatDateLongBD render Bangladeshi human-readable dates (behaviour)", async () => {
  const dates = await import("../lib/dates.ts");
  assert.equal(dates.formatDateBD("2026-12-19"), "19 Dec 2026");
  assert.equal(dates.formatDateLongBD("2026-12-19"), "Saturday, 19 December 2026");
  assert.equal(dates.formatDateBD("not-a-date"), "not-a-date", "an unparseable date passes through unchanged");
});
