// v0.25.7 backend majors — regression suite.
// - bKash trxID mismatch: callback vs stored record can never diverge
//   (stored ID is never overwritten; a different query trxID refuses
//   settlement; a duplicate callback reports the stored ID).
// - Dispute amount is FROZEN at opening (full disputes included),
//   and an empty dispute never opens.
// - Shop full record timeline includes payment, payment
//   confirmation, balance confirmation, cap, consent, contact and
//   route events (cap numbers owner-only).
// - Groq status counts only finalized outcomes (reserved/released
//   rows are not failures), ordered by finalized_at.
// - Practice picker defaults to an eligible entry.
// - Weekly cap 0 is refused at create and at retailer revision.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("backend_majors_0257", { disposable: true });
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { shopProfile, shopRecords } = await import("../lib/shop-profile.ts");
const { classifyBkashQuery } = await import("../lib/bkash-verify.ts");
const { integrationStatus } = await import("../lib/integrations.ts");
const callbackRoute = await import("../app/api/payments/bkash/callback/route.ts");

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('Majors Traders') RETURNING id")).rows[0].id as number;
const boss = await db.createUser("majors-boss", "x", "admin", D1);
const shop = await db.createShop("Majors Store", "01711000077", 50000, D1);
const inv = await db.createInvoice(shop, "MJ-1", 10000, "2027-01-10");

test("cap 0 guard: create and retailer revision refuse 0, cap unchanged", async () => {
  await assert.rejects(db.createShop("Zero Cap", "01711000078", 0, D1), /more than ৳0/);
  await assert.rejects(db.setShopWeeklyCap(shop, 0), /more than ৳0/);
  await assert.rejects(db.setShopWeeklyCap(shop, -5), /more than ৳0/);
  const row = (await pool.query("SELECT b.weekly_cap FROM shops s JOIN businesses b ON b.id=s.business_id WHERE s.id=$1", [shop])).rows[0];
  assert.equal(Number(row.weekly_cap), 50000);
  const shopsRoute = readFileSync(new URL("../app/api/shops/route.ts", import.meta.url), "utf8");
  const capRoute = readFileSync(new URL("../app/api/retailer/cap/route.ts", import.meta.url), "utf8");
  assert.match(shopsRoute, /weeklyCap <= 0/);
  assert.match(capRoute, /weeklyCap <= 0/);
});

test("empty dispute guard: blank reason / bad category never open, at the choke point", async () => {
  const i = await db.createInvoice(shop, "MJ-EMPTY", 3000, "2027-01-10");
  await assert.rejects(db.openDispute(i, "   ", "OTHER"), /needs a reason/);
  await assert.rejects(db.openDispute(i, "", "OTHER"), /needs a reason/);
  await assert.rejects(db.openDispute(i, "real reason", "NOPE" as never), /category must be one of/);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM disputes WHERE invoice_id=$1", [i])).rows[0].n, 0);
  assert.equal((await pool.query("SELECT status FROM invoices WHERE id=$1", [i])).rows[0].status, "OPEN");
});

test("disputed amount is frozen at opening, full disputes included", async () => {
  const i = await db.createInvoice(shop, "MJ-FROZEN", 5000, "2027-01-10");
  const id = await db.openDispute(i, "whole bill wrong", "WRONG_AMOUNT", undefined, { openedBy: "retailer" });
  assert.equal((await pool.query("SELECT disputed_amount FROM disputes WHERE id=$1", [id])).rows[0].disputed_amount, 5000,
    "full dispute stores the frozen figure, not NULL");
  // Money later applied shrinks the remaining balance — the frozen
  // record must not move with it (current exposure still caps).
  await pool.query("INSERT INTO payments(invoice_id, amount, source, reference, matched) VALUES($1,2000,'CASH','fixture',true)", [i]);
  assert.equal((await pool.query("SELECT disputed_amount FROM disputes WHERE id=$1", [id])).rows[0].disputed_amount, 5000);
  const rec = await shopRecords(D1, shop);
  const d = rec.disputes.find((x) => x.id === id)!;
  assert.equal(d.remaining, 3000);
  assert.equal(d.amount, 3000, "current exposure caps at remaining; the frozen record stays 5000");
});

test("bKash trxID mismatch: stored ID wins, different query ID refuses, duplicate callback reports stored", async () => {
  const i = await db.createInvoice(shop, "MJ-BKASH", 100, "2027-01-10");
  const attempt = await db.createPaymentAttempt(i, 100);
  await db.updatePaymentAttempt(attempt.id, { bkash_payment_id: "MJ-PAY-1", bkash_trx_id: "TRX-STORED", status: "executed" });

  const refused = await db.settleBkashPaymentAtomic(attempt.id, i, 100, "TRX-OTHER");
  assert.equal(refused.paymentId, undefined);
  assert.match(refused.reason ?? "", /does not match the one already recorded/);
  assert.equal((await db.getPaymentAttempt(attempt.id))!.bkash_trx_id, "TRX-STORED", "stored ID untouched");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM payments WHERE invoice_id=$1", [i])).rows[0].n, 0,
    "no payment row written for the mismatched transaction");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM provider_postings WHERE attempt_id=$1", [attempt.id])).rows[0].n, 0);

  // A later terminal verdict naming another ID must not rewrite it.
  await db.markPaymentAttemptFailed(attempt.id, "TRX-OTHER");
  assert.equal((await db.getPaymentAttempt(attempt.id))!.bkash_trx_id, "TRX-STORED");

  // The stored transaction itself settles (padded input canonicalised),
  // and payment reference + attempt record + callback all agree.
  const settled = await db.settleBkashPaymentAtomic(attempt.id, i, 100, "  TRX-STORED  ");
  assert.ok(settled.paymentId);
  assert.equal((await db.getPaymentAttempt(attempt.id))!.bkash_trx_id, "TRX-STORED");
  assert.equal((await pool.query("SELECT reference FROM payments WHERE id=$1", [settled.paymentId])).rows[0].reference, "TRX-STORED");

  const dup = await callbackRoute.POST(new Request("http://localhost/api/payments/bkash/callback", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paymentID: "MJ-PAY-1" }),
  }));
  const body = await dup.json() as { alreadyVerified?: boolean; trxID?: string };
  assert.equal(body.alreadyVerified, true);
  assert.equal(body.trxID, "TRX-STORED", "duplicate callback reports the stored trxID");
});

test("classifyBkashQuery: whitespace trxID is no ID; padded ID is canonicalised", () => {
  const base = { transactionStatus: "Completed", amount: "100", currency: "BDT", paymentID: "P1" };
  const attempt = { amount: 100, paymentID: "P1", operational: false };
  assert.equal(classifyBkashQuery({ ...base, trxID: "   " }, attempt).kind, "terminal");
  assert.deepEqual(classifyBkashQuery({ ...base, trxID: " TRX-9 " }, attempt), { kind: "completed", trxID: "TRX-9" });
});

test("shop full record: payment/confirmation/cap/consent/contact/route events, cap numbers owner-only", async () => {
  await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  await db.setShopWeeklyCap(shop, 40000);
  await pool.query(
    "INSERT INTO contact_events(distributor_id, shop_id, invoice_id, event_type, actor, outcome, policy_result) VALUES($1,$2,$3,'phone_call','staff:1','allowed','within policy')",
    [D1, shop, inv]);
  await db.confirmBalance(inv, 9000, "agreed on the phone");
  const cash = await db.recordCashPaymentAtomic(inv, 1000, "CASH", "collector", "mj-cash-1");
  assert.ok(cash.ok);
  if (cash.ok) {
    await pool.query("UPDATE payments SET created_at = now() - interval '1 hour' WHERE id=$1", [cash.paymentId]);
    assert.ok((await db.confirmCashPaymentAtomic(cash.paymentId, D1)).ok);
  }
  const routeId = await db.createRoute(D1, "Majors Route", null);
  assert.equal(await db.assignShopsToRoute(D1, routeId, [shop], boss), 1);
  // Re-assigning to the same route is not an event.
  assert.equal(await db.assignShopsToRoute(D1, routeId, [shop], boss), 1);

  const ownerView = await shopProfile(D1, shop, "admin");
  const kinds = new Set(ownerView!.timeline.map((t) => t.kind));
  for (const kind of ["payment", "payment_confirmation", "balance_confirmation", "cap", "consent", "contact", "route"])
    assert.ok(kinds.has(kind), `timeline includes ${kind}: ${[...kinds].join(",")}`);
  const routeEvents = ownerView!.timeline.filter((t) => t.kind === "route");
  assert.equal(routeEvents.length, 1);
  assert.match(routeEvents[0].detail, /Majors Route/);
  const capEvent = ownerView!.timeline.find((t) => t.kind === "cap" && t.detail.includes("40000"));
  assert.ok(capEvent, "owner sees the cap figures");

  const staffView = await shopProfile(D1, shop, "staff");
  for (const t of staffView!.timeline.filter((x) => x.kind === "cap"))
    assert.doesNotMatch(t.detail, /40000|50000/, "cap numbers never leak to non-owner roles");
});

test("Groq status: only finalized outcomes count, ordered by finalized_at", async () => {
  const seen: string[] = [];
  const query = async (sql: string) => {
    seen.push(sql);
    if (sql.includes("provider_usage_events"))
      return { rows: [{ ok: "2026-12-20T10:00:00Z", fail: "2026-12-20T09:00:00Z" }] };
    if (sql.includes("pgmigrations")) return { rows: [] };
    return { rows: [{ n: 0 }] };
  };
  const env = { ...process.env, GROQ_API_KEY: "test-key", DATABASE_URL: "postgres://x/y" };
  const rows = await integrationStatus(query, env, D1);
  const ai = rows.find((r) => r.key === "ai")!;
  assert.equal(ai.state, "active", "a finalized success after the failure clears the failed state");
  const groqSql = seen.find((s) => s.includes("provider_usage_events"))!;
  assert.match(groqSql, /status='finalized'/, "reserved/released rows are not failures");
  assert.match(groqSql, /coalesce\(finalized_at, created_at\)/, "outcome time, not reservation time");
  const route = readFileSync(new URL("../app/api/workspace/groq-test/route.ts", import.meta.url), "utf8");
  assert.match(route, /recorded = await finalizeAiUsage/, "retry test only claims the row flipped when recorded");
});

test("practice default: eligible entries sort first on the server", () => {
  const page = readFileSync(new URL("../app/dashboard/practice/page.tsx", import.meta.url), "utf8");
  assert.match(page, /Number\(b\.permission && !b\.disputed\) - Number\(a\.permission && !a\.disputed\)/);
});
