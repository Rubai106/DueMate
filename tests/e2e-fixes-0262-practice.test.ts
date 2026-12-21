// v0.26.2 — Practice dropdown included held/disputed bills.
// Held, disputed and settled bills are excluded from the Practice
// shop/bill selection AND hard-blocked server-side when starting
// practice (respond + ASR), while consent gating stays exactly as
// it was (no-permission bills still list, blocked, with guidance).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
register("./auth-hooks.mjs", import.meta.url);
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
const { schema, db } = await setupTestSchema("e2e_fixes_0262_practice");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { browserTurn, practiceBillBlock, practiceBillBlockReason } = await import("../lib/browser-turns.ts");
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('Practice Traders') RETURNING id")).rows[0].id as number;
const staff = await db.createUser("practice-staff", "x", "staff", D1);
let seq = 0;
async function bill(consent = true) {
  seq += 1;
  const shop = await db.createShop(`Practice Store ${seq}`, `017110001${String(seq).padStart(2, "0")}`, 50000, D1);
  const invoiceId = await db.createInvoice(shop, `PRAC-${seq}`, 10000, "2027-01-10");
  if (consent) await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-link" });
  return { shop, invoiceId };
}
const startPractice = (invoiceId: number) =>
  browserTurn({ id: staff, distributorId: D1 }, invoiceId, "", 0, "৫০০০ টাকা আগামীকাল দেব", false, { practice: true });

test("practice gate: only a plain OPEN bill may be practised on", () => {
  assert.equal(practiceBillBlockReason({ status: "OPEN" }), null);
  assert.match(practiceBillBlockReason({ status: "DISPUTED" })!, /Dispute open/);
  assert.match(practiceBillBlockReason({ status: "OPEN", openDispute: true })!, /Dispute open/);
  assert.match(practiceBillBlockReason({ status: "SETTLED" })!, /settled/);
  assert.match(practiceBillBlockReason({ status: "OPEN", humanHelp: true })!, /held with a person/);
  assert.match(practiceBillBlockReason({ status: "OPEN", historicalHold: true })!, /historical review/);
  for (const status of ["RETAILER_HOLD", "ALLOCATION_REVIEW", "DELIVERY_REVIEW", "HISTORICAL_REVIEW"])
    assert.match(practiceBillBlockReason({ status })!, /held/, status);
});

test("practice picker excludes held/disputed/settled; consent gating kept", () => {
  const page = read("app/dashboard/practice/page.tsx");
  assert.match(page, /\.filter\(\(i\) => i\.status === "OPEN" && i\.human_help !== true && i\.historical_hold !== true && !reasons\.has\(i\.id\)\)/,
    "only plain OPEN bills (no dispute row, no human-help/historical hold) list for practice");
  assert.doesNotMatch(page, /i\.status === "OPEN" \|\| i\.status === "DISPUTED"/, "disputed bills no longer list");
  assert.match(page, /disputed: false, disputeReason: null/, "no disputed entry reaches LiveCall/CallPanel");
  // Consent gating unchanged: the same gate derivation still decides
  // permission, and no-permission bills still list (blocked).
  assert.match(page, /practiceConsentGate\(rec, \{ demoWorkspace: demo \}\)/);
  assert.match(page, /permission: gate\.allowed/);
  // Server wiring: respond (via browserTurn) and ASR both hard-block.
  assert.match(read("lib/browser-turns.ts"), /if\(practice\)\{\s*\n\s*const block=await practiceBillBlock\(invoiceId\);/);
  assert.match(read("app/api/call/asr/route.ts"), /const billBlock = await practiceBillBlock\(invoiceId\);/);
});

test("server hard-blocks starting practice on disputed/held/settled bills", async () => {
  const cases: [string, (invoiceId: number) => Promise<unknown>, RegExp][] = [
    ["disputed status", (id) => pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [id]), /Dispute open/],
    ["open dispute row on OPEN bill", (id) => pool.query("INSERT INTO disputes(invoice_id,reason) VALUES($1,'wrong amount')", [id]), /Dispute open/],
    ["retailer hold", (id) => pool.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1", [id]), /held/],
    ["allocation review hold", (id) => pool.query("UPDATE invoices SET status='ALLOCATION_REVIEW' WHERE id=$1", [id]), /held/],
    ["human-help escalation on OPEN bill", (id) => pool.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,'Retailer requested human help')", [id]), /held with a person/],
    ["settled", (id) => pool.query("UPDATE invoices SET status='SETTLED' WHERE id=$1", [id]), /settled/],
  ];
  for (const [name, spoil, reason] of cases) {
    const f = await bill();
    await spoil(f.invoiceId);
    assert.match((await practiceBillBlock(f.invoiceId))!, reason, name);
    const r = await startPractice(f.invoiceId) as { status?: number; error?: string };
    assert.equal(r.status, 409, `${name}: practice start refused`);
    assert.match(r.error!, reason, name);
    assert.equal(Number((await pool.query("SELECT count(*) FROM browser_negotiations WHERE invoice_id=$1", [f.invoiceId])).rows[0].count), 0,
      `${name}: no conversation was created`);
  }
});

test("clean OPEN bill still starts practice; consent gate still blocks", async () => {
  const ok = await bill();
  assert.equal(await practiceBillBlock(ok.invoiceId), null);
  const started = await startPractice(ok.invoiceId) as { status?: number; conversation?: string };
  assert.equal(started.status, 200, JSON.stringify(started));
  assert.ok(started.conversation, "practice conversation started on a clean bill");

  const noConsent = await bill(false);
  assert.equal(await practiceBillBlock(noConsent.invoiceId), null, "bill itself is practisable");
  const refused = await startPractice(noConsent.invoiceId) as { status?: number; error?: string };
  assert.equal(refused.status, 403, "consent gating unchanged");
  assert.match(refused.error!, /No permission/);
});
