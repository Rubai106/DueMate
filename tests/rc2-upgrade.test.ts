import {after,test} from "node:test";
import assert from "node:assert/strict";
import {createTestSchema,dropTestSchema,testDatabaseUrl} from "./pg-isolated-schema.mjs";
import {runMigrations} from "../scripts/migrate.mjs";

const schema=await createTestSchema("rc2_upgrade",3);
process.env.DUEMATE_TEST_SCHEMA=schema;
const db=await import("../lib/db.ts");
const {decideHistory}=await import("../lib/historical-review.ts");
const {capacityMembership}=await import("../lib/capacity.ts");
const pool=db.getPool();
after(async()=>{await db.closeDb();await dropTestSchema(schema)});

test("upgrade preserves excluded originals, recognizes a substantiated transaction once, and keeps reversals auditable",async()=>{
  const shop=(await pool.query("INSERT INTO shops(name) VALUES('Upgrade fixture') RETURNING id")).rows[0].id;
  const owner=await db.createUser("upgrade-owner","fixture","admin");
  const id=(await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,status) VALUES($1,'OLD',8000,current_date,'SETTLED') RETURNING id",[shop])).rows[0].id;
  await pool.query("INSERT INTO payments(invoice_id,amount,source,reference,matched) VALUES ($1,5000,'BKASH','old reference',true),($1,3000,'STRIPE','preview',true)",[id]);
  await runMigrations({databaseUrl:testDatabaseUrl(),schema});
  const state=async()=>(await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1",[id])).rows[0];
  const cases=(await pool.query("SELECT id,snapshot FROM historical_cases ORDER BY payment_id")).rows;
  assert.equal(cases.length,2);
  assert.equal(Number((await state()).collectible),0);
  assert.equal((await state()).status,"HISTORICAL_REVIEW");
  assert.equal((await pool.query("SELECT import_historical_cases() AS n")).rows[0].n,0);
  const decide=(d:string,trx="R2-TRX")=>decideHistory(1,owner,cases[0].id,d,"Owner checked original statement",trx);
  assert.equal((await decideHistory(2,owner,cases[0].id,"substantiated","another tenant","R2-TRX")).status,404);
  assert.equal((await decideHistory(1,owner,cases[1].id,"substantiated","simulated payment","R2-SIM")).status,409);
  await Promise.all([decide("substantiated"),decide("substantiated")]);
  assert.equal(Number((await state()).allocated_total),5000);
  assert.equal((await decide("reverse")).status,200);
  assert.equal((await decide("substantiated","R2-OTHER")).status,409);
  assert.equal(Number((await state()).accounting_remainder),8000);
  assert.equal((await decide("substantiated")).status,200);
  const originals=(await pool.query("SELECT source,reference,matched FROM payments WHERE source IN ('BKASH','STRIPE') ORDER BY id")).rows;
  assert.deepEqual(originals,[{source:"BKASH",reference:"old reference",matched:true},{source:"STRIPE",reference:"preview",matched:true}]);
  assert.equal((await pool.query("SELECT * FROM historical_decisions")).rowCount,3);
});

test("linked parties cannot invite a third and reassignment expires private invitations",async()=>{
  const shops=await Promise.all([1,2,3].map(n=>db.createShop("Capacity "+n,"",50000)));
  const invite=()=>capacityMembership(shops[0],"invite","",0,"Retailer request");
  const first=await invite();assert.equal(first.status,201);
  assert.equal((await capacityMembership(shops[1],"accept",first.token!,50000,"Retailer confirms")).status,200);
  assert.equal((await invite()).status,409);
  await pool.query("UPDATE shops SET phone='01710000009' WHERE id=$1",[shops[0]]);
  const second=await invite();assert.equal(second.status,201);
  await pool.query("UPDATE shops SET phone='01710000010' WHERE id=$1",[shops[0]]);
  assert.equal((await capacityMembership(shops[2],"accept",second.token!,50000,"Stale invitation")).status,404);
});

test("owner can partially reallocate once and a subsequent hold survives a repeated review",async()=>{
  const shop=await db.createShop("Reviewed cash","",50000);
  const id=await db.createInvoice(shop,"REVIEW-1",10000,"2026-12-11");
  const owner=await db.createUser("review-owner","fixture","admin");
  const initial=await db.recordCashPaymentAtomic(id,10000,"CASH","fixture","review-cash");
  assert.ok(initial.ok);if(!initial.ok)return;
  assert.equal((await db.confirmCashPaymentAtomic(initial.paymentId,1)).ok,true);
  const originalProof=(await db.recentEvidence(1,shop))[0];
  await db.reverseAllocation(1,owner,initial.paymentId,"Wrong amount");
  const review=()=>db.reviewReversal(1,owner,initial.paymentId,4000,"Owner checked statement");
  assert.equal((await db.reviewReversal(2,owner,initial.paymentId,4000,"Wrong tenant")).status,404);
  const results=await Promise.all([review(),review()]);
  assert.ok(results.every(r=>r.status===200));
  assert.equal((await db.tenantInvoice(id,1))?.status,"OPEN");
  assert.equal(await db.paidTotalForInvoice(id),4000);
  assert.equal((await db.verifyReceipt(originalProof.code))?.amended,true);
  await pool.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1",[id]);
  await review();await db.reverseAllocation(1,owner,initial.paymentId,"Wrong amount");
  assert.equal((await db.tenantInvoice(id,1))?.status,"RETAILER_HOLD");
});
