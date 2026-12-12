// v0.21.0 — historical payment regression matrix (P0).
//
// Accounting invariants checked throughout (see migrations/0010):
//  I1  allocated_total counts only qualifying allocations — never simulation,
//      legacy-review originals or written-off remainders.
//  I2  collectible > 0 only for a stored-OPEN invoice with no historical hold.
//  I3  a completed review never leaves an invoice without an owner action:
//      historical_stage='reconciliation' always admits reopen or write_off.
//  I4  no invoice is reopened or settled by a review decision alone; only an
//      explicit, reasoned owner reconciliation changes it (or a substantiation
//      that brings an OPEN invoice's verified remainder to exactly zero).
//  I5  original payments, cases and decisions are preserved; decisions and
//      reconciliations are append-only.
//  I6  a reconciliation is invalidated by any later case decision.
//  I7  tenants are isolated.
import {after,test} from "node:test";
import assert from "node:assert/strict";
import {createTestSchema,dropTestSchema,testDatabaseUrl} from "./pg-isolated-schema.mjs";
import {runMigrations} from "../scripts/migrate.mjs";

// Start from the pre-0004 schema so fixtures pass through the real upgrade
// path (item 23), then apply every migration including 0010.
const schema=await createTestSchema("hist_reconcile",3);
process.env.DUEMATE_TEST_SCHEMA=schema;
process.env.DUEMATE_PG_POOL_MAX="6";
const db=await import("../lib/db.ts");
const {decideHistory,reconcileHistory}=await import("../lib/historical-review.ts");
const pool=db.getPool();
after(async()=>{await db.closeDb();await dropTestSchema(schema)});

const shop=(await pool.query("INSERT INTO shops(name) VALUES('Matrix shop') RETURNING id")).rows[0].id;
const owner=await db.createUser("matrix-owner","fixture","admin");
type Pay=[number,string,boolean];
async function legacy(number:string,amount:number,status:string,pays:Pay[]){
  const id=(await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date,status) VALUES($1,$2,$3,current_date,$4) RETURNING id",[shop,number,amount,status])).rows[0].id;
  for(const [a,src,m] of pays) await pool.query("INSERT INTO payments(invoice_id,amount,source,reference,matched) VALUES($1,$2,$3,$4,$5)",[id,a,src,number+"-"+src,m]);
  return id as number;
}
// Pre-0004 fixtures. BKASH payments are tagged legacy-review by the 0004
// upgrade; STRIPE ones become simulation.
const F={
  sim:await legacy("SIM",8000,"SETTLED",[[8000,"STRIPE",true]]),
  full:await legacy("FULL",6000,"SETTLED",[[6000,"BKASH",true]]),
  mixed:await legacy("MIXED",8000,"SETTLED",[[5000,"BKASH",true],[3000,"STRIPE",true]]),
  multi:await legacy("MULTI",9000,"SETTLED",[[3000,"STRIPE",true],[3000,"STRIPE",true],[3000,"STRIPE",true]]),
  insuff:await legacy("INSUFF",5000,"OPEN",[[2000,"BKASH",true]]),
  corr:await legacy("CORR",5000,"SETTLED",[[5000,"STRIPE",true]]),
  rev:await legacy("REV",7000,"SETTLED",[[7000,"STRIPE",true]]),
  disp:await legacy("DISP",4000,"SETTLED",[[4000,"STRIPE",true]]),
  hold:await legacy("HOLD",4000,"OPEN",[[1000,"BKASH",true]]),
  race:await legacy("RACE",4000,"SETTLED",[[4000,"STRIPE",true]]),
  race2:await legacy("RACE2",6000,"SETTLED",[[3000,"STRIPE",true],[3000,"STRIPE",true]]),
  pay:await legacy("PAY",5000,"SETTLED",[[5000,"STRIPE",true]]),
};
await runMigrations({databaseUrl:testDatabaseUrl(),schema});
await pool.query("UPDATE dataset_settings SET disposable=false");

const st=async(id:number)=>(await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1",[id])).rows[0];
const cases=async(id:number)=>(await pool.query("SELECT id,snapshot FROM historical_cases WHERE invoice_id=$1 ORDER BY id",[id])).rows;
const originals=async(id:number)=>(await pool.query("SELECT amount,source,environment,matched FROM payments WHERE invoice_id=$1 AND source IN ('BKASH','STRIPE') ORDER BY id",[id])).rows;
const decide=(c:number,d:string,why="Owner checked the original statement",trx="")=>decideHistory(1,owner,c,d,why,trx);
const rec=(inv:number,d:string,why="Owner reviewed the evidence")=>reconcileHistory(1,owner,inv,d,why);

test("1+16 simulated payment on a settled invoice: completed review moves to reconciliation, write-off keeps it settled without counting money",async()=>{
  const before=await originals(F.sim);
  const [c]=await cases(F.sim);
  assert.equal((await st(F.sim)).historical_stage,"investigating");
  assert.equal((await decide(c.id,"nonoperational")).status,200);
  let s=await st(F.sim);
  assert.equal(s.status,"HISTORICAL_REVIEW");assert.equal(s.historical_stage,"reconciliation");
  assert.equal(Number(s.collectible),0);assert.equal(Number(s.allocated_total),0);
  const r=await rec(F.sim,"write_off","Preview payment; customer settled in person per 2025 khata");
  assert.equal(r.status,200);assert.equal(r.invoiceStatus,"SETTLED");
  s=await st(F.sim);
  assert.equal(s.historical_hold,false);assert.equal(s.status,"SETTLED");
  assert.equal(Number(s.allocated_total),0,"I1: written-off remainder is not collected money");
  assert.equal(Number(s.written_off),8000);assert.equal(Number(s.collectible),0);
  assert.equal(await db.paidTotalForInvoice(F.sim),0);
  assert.deepEqual(await originals(F.sim),before,"I5");
  const ev=(await pool.query("SELECT details FROM invoice_events WHERE invoice_id=$1 AND kind='historical reconciliation'",[F.sim])).rows;
  assert.equal(ev.length,1);assert.equal(ev[0].details.before,"SETTLED");assert.equal(ev[0].details.remainder,8000);
});

test("2 substantiated payment covering the face value needs no reconciliation",async()=>{
  const [c]=await cases(F.full);
  assert.equal((await decide(c.id,"substantiated","Statement line 14","FULL-TRX")).status,200);
  const s=await st(F.full);
  assert.equal(s.status,"SETTLED");assert.equal(s.historical_hold,false);assert.equal(s.historical_stage,null);
  assert.equal(Number(s.allocated_total),6000);
  assert.equal((await rec(F.full,"write_off")).status,409);
});

test("3+5+17 partial substantiation with a simulated remainder: owner reopens and only the verified remainder becomes collectible",async()=>{
  const cs=await cases(F.mixed);
  const b=cs.find(x=>x.snapshot.source==="BKASH")!,sim=cs.find(x=>x.snapshot.source==="STRIPE")!;
  const sub=await decide(b.id,"substantiated","Statement line 3","MIXED-TRX");assert.equal(sub.status,200,JSON.stringify(sub));
  assert.equal((await rec(F.mixed,"reopen")).status,409,"cannot reconcile while a case is pending");
  assert.equal((await decide(sim.id,"nonoperational")).status,200);
  const v0=Number((await st(F.mixed)).balance_version);
  assert.equal((await rec(F.mixed,"reopen","Retailer agrees 3000 was never paid")).status,200);
  const s=await st(F.mixed);
  assert.equal(s.status,"OPEN");assert.equal(Number(s.collectible),3000);assert.equal(Number(s.allocated_total),5000);
  assert.ok(Number(s.balance_version)>v0,"stale confirmations invalidated");
  assert.equal(Number(s.amount),8000,"face value unchanged");
});

test("4 multiple cases: one pending blocks reconciliation; all decided allows it",async()=>{
  const cs=await cases(F.multi);
  await decide(cs[0].id,"nonoperational");await decide(cs[1].id,"nonoperational");
  const r=await rec(F.multi,"write_off");
  assert.equal(r.status,409);assert.match(r.error!,/Decide every historical case/);
  assert.equal((await st(F.multi)).historical_stage,"investigating");
  await decide(cs[2].id,"nonoperational");
  assert.equal((await st(F.multi)).historical_stage,"reconciliation");
});

test("6 insufficient evidence on an open invoice holds collection until an explicit reopen",async()=>{
  const [c]=await cases(F.insuff);
  await decide(c.id,"insufficient","No statement found");
  let s=await st(F.insuff);
  assert.equal(s.historical_stage,"reconciliation");assert.equal(Number(s.collectible),0,"I2");
  assert.equal((await rec(F.insuff,"reopen","Retailer could not show proof; agreed to re-confirm")).status,200);
  s=await st(F.insuff);
  assert.equal(s.historical_hold,false);assert.equal(Number(s.collectible),5000);
});

test("7 refer for correction keeps the investigation open",async()=>{
  const [c]=await cases(F.corr);
  await decide(c.id,"correction","Reference typed wrong");
  assert.equal((await st(F.corr)).historical_stage,"investigating");
  assert.equal((await rec(F.corr,"write_off")).status,409);
});

test("8+11 reversal after reconciliation re-imposes the hold; a new decision needs a new reconciliation (I6)",async()=>{
  const [c]=await cases(F.rev);
  await decide(c.id,"nonoperational");
  assert.equal((await rec(F.rev,"write_off")).status,200);
  assert.equal((await st(F.rev)).historical_hold,false);
  assert.equal((await decide(c.id,"reverse","Found a possible bank record")).status,200);
  let s=await st(F.rev);
  assert.equal(s.historical_hold,true);assert.equal(s.historical_stage,"investigating");assert.equal(Number(s.written_off),0);
  await decide(c.id,"nonoperational","Bank record belonged to another invoice");
  s=await st(F.rev);
  assert.equal(s.historical_stage,"reconciliation");
  assert.equal((await rec(F.rev,"write_off","Second review")).status,200);
  assert.equal((await pool.query("SELECT count(*)::int n FROM historical_reconciliations WHERE invoice_id=$1",[F.rev])).rows[0].n,2,"both decisions kept");
});

test("9+10 repeated identical reconciliation is idempotent; a conflicting one is rejected",async()=>{
  assert.equal((await rec(F.rev,"write_off","Second review")).status,200);
  assert.equal((await rec(F.rev,"reopen","Changed my mind")).status,409);
  assert.equal((await pool.query("SELECT count(*)::int n FROM historical_reconciliations WHERE invoice_id=$1",[F.rev])).rows[0].n,2);
});

test("18 open dispute or retailer hold blocks reconciliation",async()=>{
  const [c]=await cases(F.disp);
  await decide(c.id,"nonoperational");
  await pool.query("INSERT INTO disputes(invoice_id,reason) VALUES($1,'Retailer disputes the old payment')",[F.disp]);
  const r=await rec(F.disp,"reopen");
  assert.equal(r.status,409);assert.match(r.error!,/dispute/);
  const [h]=await cases(F.hold);
  await decide(h.id,"insufficient","No record");
  await pool.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1",[F.hold]);
  assert.equal((await rec(F.hold,"reopen")).status,409);
  assert.equal(Number((await st(F.hold)).collectible),0);
});

test("20 explicit reopen followed by a verified cash payment settles normally",async()=>{
  const [c]=await cases(F.pay);
  await decide(c.id,"nonoperational");
  assert.equal((await rec(F.pay,"reopen","Customer acknowledged the debt")).status,200);
  const cash=await db.recordCashPaymentAtomic(F.pay,5000,"CASH","fixture","pay-after-reopen");
  assert.ok(cash.ok,JSON.stringify(cash));if(!cash.ok)return;
  assert.equal(Number((await st(F.pay)).allocated_total),0,"declaration is not an allocation");
  assert.equal((await db.confirmCashPaymentAtomic(cash.paymentId,1)).ok,true);
  const s=await st(F.pay);
  assert.equal(s.status,"SETTLED");assert.equal(Number(s.allocated_total),5000);assert.equal(Number(s.collectible),0);
});

test("21+22 other tenants and invalid input cannot reconcile",async()=>{
  assert.equal((await reconcileHistory(2,owner,F.multi,"write_off","Cross tenant attempt")).status,404);
  assert.equal((await reconcileHistory(1,owner,F.multi,"delete","bad")).status,400);
  assert.equal((await reconcileHistory(1,owner,F.multi,"write_off","  ")).status,400);
  assert.equal((await st(F.multi)).historical_stage,"reconciliation");
});

test("14 concurrent conflicting reconciliations on separate connections: exactly one wins",async()=>{
  const [c]=await cases(F.race);
  await decide(c.id,"nonoperational");
  const rs=await Promise.all([rec(F.race,"reopen","Owner A"),rec(F.race,"write_off","Owner B"),rec(F.race,"reopen","Owner A")]);
  const ok=rs.filter(r=>r.status===200);
  assert.ok(ok.length>=1 && rs.every(r=>[200,409].includes(r.status)),JSON.stringify(rs));
  assert.equal(new Set(ok.map(r=>r.decision)).size,1,"winner is a single decision");
  assert.equal((await pool.query("SELECT count(*)::int n FROM historical_reconciliations WHERE invoice_id=$1",[F.race])).rows[0].n,1);
});

test("15 concurrent case decision and reconciliation on one invoice: no deadlock, invariant I6 holds",async()=>{
  const [a,b]=await cases(F.race2);
  await decide(a.id,"nonoperational");
  const out=await Promise.all([decide(b.id,"nonoperational"),rec(F.race2,"write_off","Racing owner")]);
  assert.equal(out[0].status,200);
  assert.ok([200,409].includes(out[1].status));
  const s=await st(F.race2);
  const valid=(await pool.query(`SELECT 1 FROM historical_reconciliations r WHERE invoice_id=$1 AND decision_seq=
    (SELECT max(d.id) FROM historical_decisions d JOIN historical_cases h ON h.id=d.case_id WHERE h.invoice_id=$1)`,[F.race2])).rowCount;
  assert.equal(s.historical_hold,!valid,"hold is lifted iff a reconciliation matches the latest decision");
});

test("I5 decisions and reconciliations are append-only",async()=>{
  await assert.rejects(pool.query("UPDATE historical_reconciliations SET decision='reopen'"),/append-only/);
  await assert.rejects(pool.query("DELETE FROM historical_reconciliations"),/append-only/);
  await assert.rejects(pool.query("UPDATE historical_decisions SET support='x'"),/append-only/);
  await assert.rejects(pool.query("DELETE FROM historical_decisions"),/append-only/);
});

test("23+24 upgrade preserved every original legacy payment and no legacy source inflates collections",async()=>{
  const all=(await pool.query("SELECT environment,count(*)::int n FROM payments WHERE source IN ('BKASH','STRIPE') GROUP BY 1 ORDER BY 1")).rows;
  assert.deepEqual(all,[{environment:"legacy-review",n:4},{environment:"simulation",n:12}]);
  const leaked=(await pool.query("SELECT count(*)::int n FROM allocated_payments WHERE source IN ('BKASH','STRIPE')")).rows[0].n;
  assert.equal(leaked,0);
});

test("I3 no invoice in this fixture set is left trapped without an owner action",async()=>{
  const rows=(await pool.query("SELECT number,historical_stage,stored_status FROM invoice_financial_state WHERE historical_hold")).rows;
  for(const r of rows){
    const hasCaseAction=r.historical_stage==="investigating";
    const hasReconcile=r.historical_stage==="reconciliation";
    assert.ok(hasCaseAction||hasReconcile,`${r.number} held without a stage`);
  }
});
