// v0.23.3 hardening: workspace export completeness + reconstruction.
//
// Seeds one workspace with an allocation, a cash-assignment line, a
// reversed allocation, an approved credit note (+ its audit event), a
// retailer confirmation, an invoice event and an AI decision trace,
// plus a second workspace that must never leak into the export. Then:
//  - every financial/audit file is present and tenant-scoped,
//  - no secret-bearing column name appears anywhere in the export,
//  - the SHA-256 manifest verifies against the files,
//  - outstanding reconstructed from the exported files alone equals
//    the database's own outstanding total.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

const { schema, db } = await setupTestSchema("hardening_export");
const intel = await import("../lib/intelligence-db.ts");
const { manifest, verifyManifest } = await import("../lib/intelligence.ts");
after(() => teardownTestSchema(schema, db));

const pool = db.getPool();
const one = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0];

const dist = (await one("INSERT INTO distributors(name) VALUES('Export Workspace') RETURNING id")).id;
const other = (await one("INSERT INTO distributors(name) VALUES('Other Workspace') RETURNING id")).id;
const owner = (await one(
  "INSERT INTO users(username,password_hash,role,distributor_id) VALUES('export-owner','x','admin',$1) RETURNING id",
  [dist])).id;
const shop = (await one("INSERT INTO shops(name,distributor_id) VALUES('Export Shop',$1) RETURNING id", [dist])).id;
const otherShop = (await one("INSERT INTO shops(name,distributor_id) VALUES('Other Shop',$1) RETURNING id", [other])).id;
const inv = (await one(
  "INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date,status) VALUES($1,$2,'EXP-1',10000,'2027-01-15','OPEN') RETURNING id",
  [shop, dist])).id;
await pool.query(
  "INSERT INTO invoices(shop_id,distributor_id,number,amount,due_date,status) VALUES($1,$2,'EXP-OTHER',7777,'2027-01-15','OPEN')",
  [otherShop, other]);

// Verified allocation of 3,000 funded by a confirmed cash receipt,
// with its append-only cash-assignment line.
const receipt = (await one(
  "INSERT INTO payments(shop_id,amount,source,reference,matched) VALUES($1,3000,'CASH','cash receipt',true) RETURNING id",
  [shop])).id;
const alloc = (await one(
  "INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched) VALUES($1,$2,3000,'CASH','allocation',true) RETURNING id",
  [inv, shop])).id;
await pool.query(
  `INSERT INTO cash_assignments(payment_id,invoice_id,shop_id,actor_id,amount,prior_version,remaining,reason,allocation_payment_id)
   VALUES($1,$2,$3,$4,3000,1,0,'owner confirmed cash',$5)`,
  [receipt, inv, shop, owner, alloc]);

// A second allocation of 2,000 that was reversed: reversal row kept,
// payment un-matched, invoice in allocation review (real flow).
const reversed = (await one(
  "INSERT INTO payments(invoice_id,shop_id,amount,source,reference,matched) VALUES($1,$2,2000,'CASH','to reverse',true) RETURNING id",
  [inv, shop])).id;
await pool.query(
  "INSERT INTO allocation_reversals(payment_id,actor,reason,original_amount) VALUES($1,$2,'wrong invoice',2000)",
  [reversed, owner]);
await pool.query("UPDATE payments SET matched=false WHERE id=$1", [reversed]);
await pool.query("UPDATE invoices SET status='ALLOCATION_REVIEW' WHERE id=$1", [inv]);
await pool.query(
  "INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'allocation reversed',$3)",
  [inv, String(owner), JSON.stringify({ paymentId: reversed, amount: 2000 })]);

// Approved credit note of 1,000 + audit event; credited_total moves
// in the same transaction (deferred consistency trigger).
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const adj = (await client.query(
    `INSERT INTO invoice_adjustments(distributor_id,invoice_id,shop_id,reference,category,description,amount,reason,status,created_by,decided_by,decided_at)
     VALUES($1,$2,$3,'CN-EXP-1','damaged','damaged goods',1000,'returned damaged','approved',$4,$4,now()) RETURNING id`,
    [dist, inv, shop, owner])).rows[0].id;
  await client.query(
    "INSERT INTO adjustment_events(adjustment_id,actor_user_id,action,from_status,to_status) VALUES($1,$2,'approved','submitted','approved')",
    [adj, owner]);
  await client.query("UPDATE invoices SET credited_total=1000 WHERE id=$1", [inv]);
  await client.query("COMMIT");
} catch (e) {
  await client.query("ROLLBACK");
  throw e;
} finally {
  client.release();
}

// Retailer confirmation + AI decision trace + escalation + permission.
await pool.query("INSERT INTO confirmations(invoice_id,amount,note) VALUES($1,6000,'balance confirmed')", [inv]);
await pool.query(
  `INSERT INTO ai_decision_traces(distributor_id,invoice_id,ruleset_version,event_type,intent,actor)
   VALUES($1,$2,'v1','negotiation','promise',$3)`, [dist, inv, `staff:${owner}`]);
await pool.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,'retailer asked for a person')", [inv]);
await pool.query(
  "INSERT INTO shop_permissions(shop_id,calls_allowed,captured_by) VALUES($1,true,'export-owner')", [shop]);

const files = await intel.exportWorkspace(dist);
const rows = (name: string) => JSON.parse(files[name]);

test("export contains the complete financial/audit file set", () => {
  for (const name of [
    "workspace.json", "users.json", "shops.json", "invoices.json", "promises.json",
    "payments.json", "allocated_payments.json", "cash_assignments.json",
    "allocation_reversals.json", "allocation_reviews.json", "credit_notes.json",
    "adjustment_events.json", "invoice_events.json", "confirmations.json",
    "escalations.json", "disputes.json", "instalment_plans.json",
    "payment_attempts.json", "payment_reconciliations.json", "bkash_trx_notes.json",
    "receipts.json", "agreement_evidence.json", "deliveries.json",
    "historical_cases.json", "historical_decisions.json",
    "historical_reconciliations.json", "shop_permissions.json", "consent_events.json",
    "calls.json", "contact_events.json", "ai_decision_traces.json",
    "provider_usage_events.json", "snapshots.json", "field_visits.json",
    "routes.json", "import_batches.json", "partner_keys.json",
    "webhook_endpoints.json", "webhook_deliveries.json", "DATA-DICTIONARY.md",
  ]) assert.ok(name in files, `missing ${name}`);
  assert.equal(rows("cash_assignments.json").length, 1);
  assert.equal(rows("allocation_reversals.json").length, 1);
  assert.equal(rows("adjustment_events.json").length, 1);
  assert.ok(rows("invoice_events.json").some((e: any) => e.kind === "allocation reversed"));
  assert.equal(rows("confirmations.json").length, 1);
  assert.equal(rows("ai_decision_traces.json").length, 1);
  assert.equal(rows("escalations.json").length, 1);
  assert.equal(rows("shop_permissions.json").length, 1);
  assert.match(files["DATA-DICTIONARY.md"], /Reconstructing outstanding/);
  assert.match(files["DATA-DICTIONARY.md"], /not payments/);
});

test("export is tenant-scoped and carries no secret-bearing columns", () => {
  assert.equal(rows("invoices.json").length, 1);
  assert.equal(rows("invoices.json")[0].number, "EXP-1");
  assert.equal(rows("workspace.json")[0].id, dist);
  const whole = Object.values(files).join("\n");
  assert.ok(!whole.includes("EXP-OTHER"), "other workspace leaked");
  for (const secret of [
    "password_hash", "token_hash", "key_hash", "secret_ciphertext",
    "secret_prefix", "stream_token", "idempotency_key",
  ]) assert.ok(!whole.includes(secret), `export contains ${secret}`);
});

test("manifest hashes verify and tampering is detected", () => {
  const m = manifest(files);
  assert.equal(verifyManifest(files, m), true);
  for (const entry of m.entries) assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  const tampered = { ...files, "invoices.json": files["invoices.json"].replace("10000", "1") };
  assert.equal(verifyManifest(tampered, m), false);
});

test("outstanding reconstructed from exported files equals the database", async () => {
  const allocated = new Map<number, number>();
  for (const p of rows("allocated_payments.json"))
    allocated.set(p.invoice_id, (allocated.get(p.invoice_id) ?? 0) + Number(p.amount));
  // The reversed 2,000 must not count: only the verified 3,000 does.
  assert.equal(allocated.get(inv), 3000);
  let reconstructed = 0;
  for (const i of rows("invoices.json")) {
    if (i.status === "SETTLED") continue;
    reconstructed += Math.max(
      Number(i.amount) - (allocated.get(i.id) ?? 0) - Number(i.credited_total), 0);
  }
  assert.equal(reconstructed, 10000 - 3000 - 1000);
  assert.equal(reconstructed, await db.outstandingTotal(dist));
});

// v0.25.0: INSTALL and PRODUCTION-DEPLOYMENT were merged into docs/DEPLOYMENT.md
// and docs/CONFIGURATION.md (originals archived), so the release truth moves there.
test("docs carry one release truth (v0.25.4)", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  for (const p of ["README.md", "DEPLOY.md", "docs/DEPLOYMENT.md", "docs/USER-GUIDE.md"]) {
    assert.match(read(p), /v0\.25\.3/, `${p} not on v0.25.4`);
    assert.doesNotMatch(read(p), /[Dd]eploy v0\.23\.[123]\b|[Ii]nstall v0\.23\.[123]\b/,
      `${p} still instructs deploying an old release`);
  }
  assert.match(read("CHANGELOG.md"), /## v0\.25\.0/);
  assert.match(read("CHANGELOG.md"), /## v0\.24\.0/);
  assert.match(read("docs/PARTNER-INTEGRATION.md"), /On by default in\s+production/);
  assert.doesNotMatch(read("docs/PARTNER-INTEGRATION.md"), /On in production by default/);
});
