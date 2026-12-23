// "Reported is not received": cash somebody reported is shown to the shop and
// to the owner beside the shop's own words, and never counts until the owner
// confirms it. Also the wording and typing fixes made with it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("reported_cash", { disposable: true });
after(async () => { await teardownTestSchema(schema, db); });
const pool = db.getPool();
const { disputeDetails, decideDispute } = await import("../lib/disputes.ts");
const { scrubCallHistoryForShop, runRetentionCleanup } = await import("../lib/retention.ts");
const { takaDigits, parseTakaInput } = await import("../lib/format.ts");
const { RETAILER_STRINGS } = await import("../lib/retailer-i18n.ts");
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const owner = await db.createUser("rc-owner", "x", "admin", 1);
let seq = 0;
async function bill(amount = 12000) {
  seq++;
  const shop = await db.createShop(`Cash Shop ${seq}`, `017130${String(seq).padStart(5, "0")}`, 900000, 1);
  return { shop, id: await db.createInvoice(shop, `RC-${seq}`, amount, "2026-12-20") };
}
const cash = (id: number, amount: number) => db.recordCashPaymentAtomic(id, amount, "CASH", "CASH · recorded by rc-sr", randomUUID());
const shown = async (shop: number) => (await db.retailerInvoices(shop))[0]!;

test("the shop's own bill carries reported cash, and the balance has not moved", async () => {
  const { shop, id } = await bill();
  await cash(id, 3000);
  const b = await shown(shop);
  assert.equal(Number(b.pending_declarations), 3000);
  assert.equal(Number(b.accounting_remainder), 12000);
});

test("the owner sees the reported cash beside what the shop says, and it cannot be confirmed until decided", async () => {
  const { shop, id } = await bill();
  await cash(id, 3000);
  const row = async () => (await db.listPendingCashPayments(1)).find((p: { invoiceId: number | null }) => p.invoiceId === id)!;
  assert.equal((await row()).dispute, null, "no dispute, nothing extra");
  await db.openDispute(id, "I gave 5,000 to the SR", "MISSING_PAYMENT", undefined, { openedBy: "retailer", disputedAmount: 5000 });
  const p = await row();
  assert.deepEqual([p.amount, p.recordedBy, p.dispute], [3000, "rc-sr", { reason: "I gave 5,000 to the SR", amount: 5000, byRetailer: true }]);
  const refused = await db.confirmCashPaymentAtomic(p.id, 1);
  assert.equal(refused.ok, false, "a disputed bill takes no cash");
  const d = (await disputeDetails(1, { invoiceId: id }))[0]!;
  assert.deepEqual([d.category, d.reported_cash], ["MISSING_PAYMENT", 3000]);
  assert.equal(Number((await shown(shop)).accounting_remainder), 12000);

  // The right ending: no correction amount, so no credit note is written.
  const decided = await decideDispute(1, { id: owner, role: "admin" }, d.id, { outcome: "upheld", reason: "SR agrees it was 5,000; entry corrected." });
  assert.equal(decided.status, 200, JSON.stringify(decided));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM invoice_adjustments WHERE invoice_id=$1", [id])).rows[0].n, 0);
  assert.equal((await db.rejectPendingCash(1, owner, p.id, "Wrong amount: it was 5,000")).status, 200);
  await cash(id, 5000);
  assert.equal((await db.confirmCashPaymentAtomic((await row()).id, 1)).ok, true);
  const end = await shown(shop);
  assert.deepEqual([Number(end.accounting_remainder), Number(end.pending_declarations), end.status], [7000, 0, "OPEN"], "5,000 counted once");
});

test("another distributor never sees the shop's words", async () => {
  const other = Number((await pool.query("INSERT INTO distributors(name) VALUES('Other RC') RETURNING id")).rows[0].id);
  assert.equal((await db.listPendingCashPayments(other)).length, 0);
});

test("the shop's delete button also removes the words of AI calls, and only that shop's", async () => {
  const a = await bill(), b = await bill();
  const add = async (x: { shop: number; id: number }) => Number((await pool.query(`INSERT INTO ai_calls(distributor_id,shop_id,invoice_id,scheduled_by,request_key,scheduled_for,status,brief,transcript,outcome,outcome_words,ended_at)
    VALUES(1,$1,$2,$3,$4,now(),'completed','{}','[{"heard":"x"}]','dispute','my words',now()) RETURNING id`, [x.shop, x.id, owner, randomUUID()])).rows[0].id);
  const mine = await add(a), theirs = await add(b);
  assert.equal(await scrubCallHistoryForShop(a.shop), 1);
  const get = async (id: number) => (await pool.query("SELECT transcript, outcome_words, outcome FROM ai_calls WHERE id=$1", [id])).rows[0];
  assert.deepEqual(await get(mine), { transcript: null, outcome_words: null, outcome: "dispute" });
  assert.equal((await get(theirs)).outcome_words, "my words");
  assert.equal(await scrubCallHistoryForShop(a.shop), 0, "nothing left to delete");
});

test("a dispute heard on an AI call and not on the bill yet keeps its words; old words go even with AI calls off", async () => {
  const add = async (x: { shop: number; id: number }, outcome: string, ended: string) => Number((await pool.query(`INSERT INTO ai_calls(distributor_id,shop_id,invoice_id,scheduled_by,request_key,scheduled_for,status,brief,transcript,outcome,outcome_words,review,ended_at)
    VALUES(1,$1,$2,$3,$4,now(),'completed','{}','[{"heard":"x"}]',$5,'my words','open',now()-$6::interval) RETURNING id`, [x.shop, x.id, owner, randomUUID(), outcome, ended])).rows[0].id);
  const words = async (id: number) => (await pool.query("SELECT transcript, outcome_words FROM ai_calls WHERE id=$1", [id])).rows[0];
  const b = await bill(), waiting = await add(b, "dispute", "1 day");
  assert.equal(await scrubCallHistoryForShop(b.shop), 1);
  assert.deepEqual(await words(waiting), { transcript: null, outcome_words: "my words" });
  assert.equal(await scrubCallHistoryForShop(b.shop), 0);
  const old = await add(await bill(), "dispute", "91 days"), fresh = await add(await bill(), "dispute", "89 days");
  await runRetentionCleanup();
  assert.deepEqual(await words(old), { transcript: null, outcome_words: null });
  assert.equal((await words(fresh)).outcome_words, "my words");
});

test("a dispute typed by staff is not shown as the retailer's own words", async () => {
  const { id } = await bill();
  await cash(id, 1000);
  await db.openDispute(id, "staff wrote this", "OTHER", undefined, { openedBy: "staff:9" });
  assert.equal((await db.listPendingCashPayments(1)).find((p: { invoiceId: number | null }) => p.invoiceId === id)!.dispute!.byRetailer, false);
});

test("amount boxes keep Bangla digits, and they are read as the same number", () => {
  assert.equal(takaDigits("৳৩,০০০ টাকা"), "৩০০০");
  assert.equal(parseTakaInput(takaDigits("৩০০০")), 3000);
  assert.equal(parseTakaInput(takaDigits("3,000")), 3000);
  for (const f of ["SrWorkspace", "AdjustmentsPanel", "DisputeResolveCard", "FollowUpWorkflow", "SettlementBlocks", "CashAssignment", "retailer/RetailerActions"])
    assert.doesNotMatch(read(`app/${f}.tsx`), /\[\^0-9\]|pattern="\[0-9,\]|type="number"/, `${f} drops Bangla digits`);
});

test("the shop is told what permission covers, and that a confirmation is not a payment", () => {
  assert.match(RETAILER_STRINGS.en.disclosureShop, /does not cover automated calls/);
  assert.match(RETAILER_STRINGS.bn.disclosureShop, /যন্ত্রের কলের জন্য নয়/);
  assert.match(RETAILER_STRINGS.en.confirmFootnote, /not a payment.*record of what you owed/);
  assert.match(RETAILER_STRINGS.bn.confirmFootnote, /টাকা দেওয়া হয় না.*প্রমাণ/);
  const bn = JSON.stringify(RETAILER_STRINGS.bn);
  assert.doesNotMatch(bn, /বিরোধ|ডিস্ট্রিবিউটর/, "one word for a dispute and one for the distributor");
});

test("an SR visit starts with no answer chosen and says when it is only a note", () => {
  const sr = read("app/SrWorkspace.tsx");
  assert.doesNotMatch(sr, /outcome: "proposed_date"/);
  assert.match(sr, /It does not pause the bill/);
});
