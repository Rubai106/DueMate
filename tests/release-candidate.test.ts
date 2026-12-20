import {test,after} from "node:test";
import assert from "node:assert/strict";
import {setupTestSchema,teardownTestSchema} from "./pg-test-setup.mjs";
import {grantSharedCapacity} from "./test-helpers.ts";
import {dhakaTodayISO} from "../lib/dates.ts";
import {addDaysISO} from "../lib/rules.ts";
import {capacityMembership} from "../lib/capacity.ts";
import {retailerAgreement} from "../lib/retailer-agreements.ts";
import {browserTurn,interpretTurn} from "../lib/browser-turns.ts";
import {consentKind,hasCallConsent} from "../lib/consent.ts";

const {schema,db}=await setupTestSchema("release_candidate");
after(()=>teardownTestSchema(schema,db));
const today=dhakaTodayISO();
test("separate family contacts, two grants, a coordinated race, and retailer unlink",async()=>{
  const a=await db.createShop("Shop A","01710000001",50000,1),b=await db.createShop("Shop B","01710000001",50000,2);
  const first=await db.createInvoice(a,"BASE",30000,today),i=await db.createInvoice(a,"LAST-A",40000,today),j=await db.createInvoice(b,"LAST-B",40000,today);
  assert.ok((await db.lockPromiseAtomic(first,30000,today)).ok);
  assert.equal(await db.lockedTotalForShop(b,today),0);
  await grantSharedCapacity(a,b);
  assert.equal(await db.lockedTotalForShop(b,today),30000);
  const refused=await db.lockPromiseAtomic(j,25000,today);assert.equal(refused.ok,false);
  const racers=await Promise.all([db.lockPromiseAtomic(i,20000,today),db.lockPromiseAtomic(j,20000,today)]);
  assert.equal(racers.filter(r=>r.ok).length,1);
  assert.equal(await db.lockedTotalForShop(a,today),50000);
  await assert.rejects(db.setShopWeeklyCap(b,1000),/already committed this week/);
  assert.equal(await db.lockedTotalForShop(a,today),50000);
  await capacityMembership(b,"unlink","",0,"Wrong branch correction");
  assert.notEqual((await db.retailerShop(a))!.business_id,(await db.retailerShop(b))!.business_id);
});
test("operational simulation, partial cash, stale proposal, receipt and compensating reversal",async()=>{
  const shop=await db.createShop("Account","",50000),id=await db.createInvoice(shop,"PARTIAL",20000,today);
  const owner=await db.createUser("rc-owner","test","admin");
  const p=await db.recordCashPaymentAtomic(id,5000,"CASH","counted","rc-cash");
  assert.ok(p.ok);if(!p.ok)return;
  const proposal=await retailerAgreement(shop,id,"propose",10000,today,1,"");
  assert.equal(proposal.status,201);
  assert.equal((await db.confirmCashPaymentAtomic(p.paymentId,2)).ok,false);
  assert.equal((await db.confirmCashPaymentAtomic(p.paymentId,1)).ok,true);
  assert.equal((await db.previewSimulation(1,id,"correct","fake")).status,403);
  assert.equal((await db.confirmCurrentBalance(shop,id,20000,1,"")).status,409);
  assert.equal((await retailerAgreement(shop,id,"confirm",0,"",1,proposal.proposal!)).status,409);
  assert.equal(await db.paidTotalForInvoice(id),5000);
  const cashProof=(await db.recentEvidence(1,shop))[0];assert.equal((await db.verifyReceipt(cashProof.code))?.kind,"payment");
  assert.equal((await db.reverseAllocation(1,owner,p.paymentId,"Owner identified wrong allocation")).status,200);
  assert.equal(await db.paidTotalForInvoice(id),0);
  assert.equal((await db.verifyReceipt(cashProof.code))?.amended,true);
  assert.equal((await db.confirmCashPaymentAtomic(p.paymentId)).ok,false);
});
test("dated relief into a full week pauses the obligation, duplicate delivery is inert",async()=>{
  const shop=await db.createShop("Delivery","",10000),id=await db.createInvoice(shop,"D1",10000,today);
  const date=new Date(today+"T00:00:00Z");const sunday=addDaysISO(today,(7-date.getUTCDay())%7);
  const monday=addDaysISO(sunday,1),other=await db.createInvoice(shop,"D2",10000,monday);
  const lock=await db.lockPromiseAtomic(id,10000,sunday);assert.ok(lock.ok);if(!lock.ok)return;
  assert.ok((await db.lockPromiseAtomic(other,10000,monday)).ok);
  const args={promiseId:lock.promiseId,deliveryDate:today,expected:addDaysISO(today,-1),products:"rice",price:10,evidence:"full delivery counted",partial:false,key:"delivery-one"};
  const res=await db.confirmDeliveryCommand(1,"staff",args);
  assert.equal(res.status,201);assert.equal(res.shift?.collectionHold,true);
  assert.equal((await db.confirmDeliveryCommand(1,"staff",args)).status,200);
  assert.equal((await db.tenantInvoice(id,1))?.status,"DELIVERY_REVIEW");
  assert.equal(await db.lockedTotalForShop(shop,monday),10000);
  assert.equal((await db.verifyReceipt(lock.reference))?.amended,true);
});
test("retailer read-back, one consumption, decline, wrong relationship and reconfirmation",async()=>{
  const a=await db.createShop("Portal A","",10000),b=await db.createShop("Portal B","",10000);
  const id=await db.createInvoice(a,"AGREE",10000,today);
  assert.equal((await retailerAgreement(b,id,"propose",100,today,1,"")).status,404);
  const first=await retailerAgreement(a,id,"propose",100,today,1,"");
  const latest=await retailerAgreement(a,id,"propose",200,today,1,"");
  assert.equal((await retailerAgreement(a,id,"confirm",0,"",1,first.proposal!)).status,409);
  const results=await Promise.all([1,2].map(()=>retailerAgreement(a,id,"confirm",0,"",1,latest.proposal!)));
  assert.ok(results.every(r=>r.status===201 && r.reference===results[0].reference));
  assert.equal((await db.verifyReceipt(results[0].reference!))?.provenance,"retailer-link");
  assert.equal((await retailerAgreement(a,id,"decline",0,"",1,"")).status,200);
  assert.equal((await db.lockPromiseAtomic(id,200,today)).ok,false);
});
test("browser stop persists before another turn and a staff attestation has its own provenance",async()=>{
  const shop=await db.createShop("Voice","",50000),id=await db.createInvoice(shop,"VOICE",15000,today);
  const staff={id:await db.createUser("browser-rc","test","staff"),distributorId:1};
  await db.setPermission(shop,true,{channel:"retailer-link",capturedBy:"retailer"});
  const result=await browserTurn(staff,id,"",0,"আর কল করবেন না",false);
  assert.equal(result.action?.type,"STOP");
  assert.equal((await browserTurn(staff,id,"",0,"হ্যাঁ",false)).status,403);
  assert.equal((await db.listPromises(1)).filter((p:{invoice_id:number})=>p.invoice_id===id).length,0);
  assert.equal(consentKind({channel:"retailer-phone",calls_allowed:1,consent_version:"1",consent_granted_at:new Date().toISOString()}),"attested");
  assert.equal(hasCallConsent({channel:"seed-demo",calls_allowed:1,consent_version:"demo-1",consent_granted_at:new Date().toISOString()}),false);
  assert.equal(interpretTurn("না, দশ না, দুই হাজার",today).intent,"clarify");
});

test("a second-market reader changes formatting without changing the BDT agreement",async()=>{
  const shop=await db.createShop("Locale fixture","",150000);
  const id=await db.createInvoice(shop,"LOCALE-1",125000,today);
  const lock=await db.lockPromiseAtomic(id,105000,today,{source:"staff",key:"locale-one"});
  assert.ok(lock.ok);
  const snapshot=await db.verifyReceipt(lock.reference);
  assert.equal(snapshot?.amount,105000);
  for(const locale of ["bn-BD","en-IN"]){
    const display=new Intl.NumberFormat(locale,{style:"currency",currency:"BDT",currencyDisplay:"code"}).format(snapshot!.amount);
    assert.ok(display.includes("BDT"));
    assert.deepEqual(await db.verifyReceipt(lock.reference),snapshot);
  }
});
