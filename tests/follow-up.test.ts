import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
register("./auth-hooks.mjs", import.meta.url);
// Policy (quiet hours) is enforced in saveReview now: keep the call
// window open so these tests are not time-of-day dependent. The
// quiet-hours refusal itself is covered in second-overhaul-fixes-a.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
const {schema, db}=await setupTestSchema("followup");
after(()=>teardownTestSchema(schema,db));
const {saveReview, latestReviews}=await import("../lib/follow-up.ts");
const {POST}=await import("../app/api/follow-up/route.ts");
const actor=await db.createUser("observer","unused","staff");
const shop=await db.createShop("Synthetic","01710000091",50000);
const invoiceId=await db.createInvoice(shop,"TEST-A",2000,"2026-12-20");
// v0.25.0: a phone conversation we start needs the retailer's own call
// permission (lib/follow-up.ts). The fixture shop has given it.
await db.setPermission(shop,true,{channel:"retailer-link"});
const report={invoiceId,version:1,result:"discussed",channel:"phone",identity:"verified",key:randomUUID()};
const send=(fields={})=>saveReview(1,actor,{...report,...fields});
test("reject anonymous, wrong tenant, stale balance and invalid date",async()=>{
  assert.equal((await POST(new Request("http://localhost/api/follow-up",{method:"POST"}))).status,401);
  assert.equal((await saveReview(2,actor,report)).status,404);
  assert.equal((await send({version:8})).status,409);
  assert.equal((await send({result:"callback",date:"2027-02-30"})).status,400);
});
test("concurrent retries leave one immutable report and no promise",async()=>{
  const results=await Promise.all([send(),send()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
  assert.equal((await send({result:"stop"})).status,409);
  assert.equal((await latestReviews(1,[invoiceId])).get(invoiceId)?.result,"discussed");
  assert.equal((await latestReviews(2,[invoiceId])).size,0);
  assert.equal((await db.listPromises(1)).length,0);
  await assert.rejects(db.getPool().query("DELETE FROM follow_up_reviews"));
});
test("dispute pauses reports but cannot block withdrawal",async()=>{
  await db.setPermission(shop,true,{channel:"retailer-link"});
  assert.equal((await send({key:randomUUID(),result:"dispute",category:"RETURN",detail:"Missing goods"})).status,201); // channel+identity ride along from report
  assert.equal((await send({key:randomUUID()})).status,409);
  assert.equal((await send({version:9,key:randomUUID(),result:"stop"})).status,201);
  assert.equal((await db.getPermissions(1)).get(shop),false);
});
test("request for assistance creates a hold",async()=>{
  const id=await db.createInvoice(shop,"TEST-B",1200,"2026-12-21");
  // The retailer withdrew permission above, so a call WE start is refused;
  // their own call asking for help is recorded.
  assert.equal((await send({invoiceId:id,result:"help",key:randomUUID()})).status,403);
  assert.equal((await send({invoiceId:id,result:"help",key:randomUUID(),initiatedBy:"retailer"})).status,201);
  assert.equal((await db.getPool().query("SELECT status FROM invoices WHERE id=$1",[id])).rows[0].status,"RETAILER_HOLD");
});
test("decisions retain reviewer, note and actual financial result",async()=>{
  assert.equal(await db.resolveDispute(invoiceId,"checked",undefined,{actor,tenant:1}),"OPEN");
  const row=(await db.getPool().query("SELECT actor_id,decision,resulting_status,remaining FROM dispute_decisions")).rows[0];
  assert.deepEqual(row,{actor_id:actor,decision:"checked",resulting_status:"OPEN",remaining:2000});
  await assert.rejects(db.getPool().query("DELETE FROM dispute_decisions"));
});
test("a dated callback defers ordinary outbound review",async()=>{
  // Earlier scenarios already used this shop's 7-day attempt budget;
  // age those attempts out (the cap itself is tested separately).
  await db.getPool().query("UPDATE contact_events SET created_at=created_at-interval '8 days' WHERE shop_id=$1",[shop]);
  const id=await db.createInvoice(shop,"TEST-C",2200,"2026-12-22");
  const date=(await db.getPool().query("SELECT ((now() AT TIME ZONE 'Asia/Dhaka')::date+1)::text AS day")).rows[0].day;
  await db.setPermission(shop,true,{channel:"retailer-link"});
  assert.equal((await send({invoiceId:id,result:"callback",key:randomUUID(),date})).status,201);
  const {evaluateCollectionPolicy}=await import("../lib/intelligence-db.ts");
  const decision=await evaluateCollectionPolicy({distributorId:1,shopId:shop,invoiceId:id,channel:"phone_call",actor:"staff",record:false});
  assert.equal(decision.allowed,false);
  assert.equal((await latestReviews(1,[id])).get(id)?.date,date);
});

test("v0.25.0: contact rules are enforced on the server, not only in the screen",async()=>{
  const other=await db.createShop("Synthetic Two","01710000092",50000);
  const id=await db.createInvoice(other,"TEST-RULES",900,"2026-12-23");
  const base={invoiceId:id,version:1,channel:"phone",identity:"verified",result:"discussed"};
  // No permission on record: our call is refused; a call the retailer made is recorded.
  assert.equal((await saveReview(1,actor,{...base,key:randomUUID()})).status,403);
  assert.equal((await saveReview(1,actor,{...base,key:randomUUID(),initiatedBy:"retailer"})).status,201);
  // A visit needs no call permission.
  assert.equal((await saveReview(1,actor,{...base,channel:"visit",key:randomUUID()})).status,201);
  // "Do not contact" heard on a visit is recorded as the retailer's own withdrawal…
  assert.equal((await saveReview(1,actor,{...base,channel:"visit",result:"stop",key:randomUUID()})).status,201);
  const perm=(await db.getPool().query("SELECT channel, withdrawn_at FROM shop_permissions WHERE shop_id=$1",[other])).rows[0];
  assert.equal(perm.channel,"retailer-in-person"); assert.ok(perm.withdrawn_at);
  // …after which neither calls nor visits we start are recorded,
  assert.equal((await saveReview(1,actor,{...base,channel:"visit",key:randomUUID()})).status,403);
  // A staff-initiated in-person record is contact too — also refused.
  assert.equal((await saveReview(1,actor,{...base,channel:"in_person",key:randomUUID()})).status,403);
  // But the retailer coming to the office themselves still records.
  assert.equal((await saveReview(1,actor,{...base,channel:"in_person",key:randomUUID(),initiatedBy:"retailer"})).status,201);
  // A bad initiator is refused.
  assert.equal((await saveReview(1,actor,{...base,key:randomUUID(),initiatedBy:"them"})).status,400);
  // The initiator is stored.
  const rows=(await db.getPool().query("SELECT initiated_by FROM follow_up_reviews WHERE invoice_id=$1 ORDER BY id",[id])).rows.map(r=>r.initiated_by);
  assert.deepEqual(rows,["retailer","us","us","retailer"]);
});
