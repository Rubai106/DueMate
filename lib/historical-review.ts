import { getPool, withTx, settleInvoice, recheckKeptPromisesTx } from "./db.ts";
import { dhakaTodayISO } from "./dates.ts";

export async function historicalCases(tenant:number) {
  return (await getPool().query(`SELECT h.id,h.payment_id,h.reason,h.decision,h.support,h.snapshot,h.posting_id,
    h.invoice_id,i.number,i.amount AS face,f.accounting_remainder,f.collectible,f.allocated_total,f.stored_status,
    f.historical_stage,f.historical_reconciliation,f.written_off,u.username AS reviewer,h.decided_at
    FROM historical_cases h LEFT JOIN invoices i ON i.id=h.invoice_id LEFT JOIN invoice_financial_state f ON f.id=i.id
    LEFT JOIN users u ON u.id=h.owner_id WHERE h.tenant_id=$1 ORDER BY h.id`,[tenant])).rows;
}

export async function decideHistory(tenant:number, owner:number,id:number,decision:string,support:string,identity:string) {
  if(process.env.DUEMATE_DISABLE_HISTORY_DECISIONS==="true") return {status:503,error:"Historical decisions are paused"};
  if(!Number.isSafeInteger(id) || !["substantiated","nonoperational","insufficient","correction","reverse"].includes(decision) ||
    support.trim().length<4 || support.length>500 || identity.length>100) return {status:400,error:"Choose a decision and enter its supporting reference"};
  return withTx(async c=>{
    const item=(await c.query("SELECT * FROM historical_cases WHERE id=$1 AND tenant_id=$2 FOR UPDATE",[id,tenant])).rows[0];
    if(!item) return {status:404,error:"Case not found"};
    if(item.decision===decision && item.support===support) {
      if(decision==="substantiated" && !(await c.query("SELECT 1 FROM historical_provider_claims WHERE case_id=$1 AND transaction_id=$2",[id,identity.trim().toUpperCase()])).rowCount)
        return {status:409,error:"Decision already recorded with a different provider identity"};
      return {status:200,caseId:id,decision};
    }
    if(item.decision!=="pending" && decision!=="reverse") return {status:409,error:"Reverse the previous decision before making another"};
    if(decision==="reverse" && item.decision==="pending") return {status:409,error:"No decision to reverse"};
    if(item.invoice_id) await c.query("SELECT id FROM invoices WHERE id=$1 FOR UPDATE",[item.invoice_id]);
    let posting=item.posting_id;
    if(decision==="substantiated"){
      const trx=identity.trim().toUpperCase();
      if(!item.invoice_id || item.snapshot.source!=="BKASH" || !item.snapshot.matched || !/^[A-Z0-9-]{4,100}$/.test(trx) ||
        (item.snapshot.provider_transaction && item.snapshot.provider_transaction.toUpperCase()!==trx))
        return {status:409,error:"Confirm the original matched bKash payment, invoice and provider transaction identity"};
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,47))",[trx]);
      const used=await c.query(`SELECT 1 FROM provider_postings WHERE environment='operational' AND upper(trim(transaction_id))=$1
        UNION ALL SELECT 1 FROM historical_provider_claims WHERE (transaction_id=$1 AND case_id<>$2) OR (case_id=$2 AND transaction_id<>$1)`,[trx,id]);
      if(used.rowCount) return {status:409,error:"Provider transaction already recognized"};
      const state=(await c.query("SELECT accounting_remainder FROM invoice_financial_state WHERE id=$1",[item.invoice_id])).rows[0];
      if(item.snapshot.amount>Number(state.accounting_remainder)) return {status:409,error:"Amount exceeds accounting remainder"};
      await c.query("INSERT INTO historical_provider_claims VALUES($1,$2) ON CONFLICT DO NOTHING",[trx,id]);
      // v0.28.0 (FIN-11): the money keeps the original payment's date; the
      // column default was the UTC date, yesterday until 06:00 Dhaka.
      const paid=(await c.query("SELECT paid_at::text AS day FROM payments WHERE id=$1",[item.payment_id])).rows[0];
      posting=(await c.query("INSERT INTO payments(invoice_id,amount,source,reference,matched,paid_at) VALUES($1,$2,'HISTORICAL_ALLOCATION',$3,true,$4) RETURNING id",
        [item.invoice_id,item.snapshot.amount,trx,paid?.day??dhakaTodayISO()])).rows[0].id;
    } else if(decision==="reverse" && posting){
      await c.query("UPDATE payments SET matched=false WHERE id=$1",[posting]);
      await c.query("INSERT INTO allocation_reversals(payment_id,actor,reason,original_amount,created_at) VALUES($1,$2,$3,$4,clock_timestamp()) ON CONFLICT DO NOTHING",[posting,owner,support,item.snapshot.amount]);
    }
    const next=decision==="reverse"?"pending":decision;
    await c.query("INSERT INTO historical_decisions(case_id,owner_id,before_state,after_state,support,posting_id) VALUES($1,$2,$3,$4,$5,$6)",[id,owner,item.decision,next,support,posting]);
    await c.query("UPDATE historical_cases SET decision=$2,owner_id=$3,support=$4,posting_id=$5,decided_at=now() WHERE id=$1",[id,next,owner,support,next==="pending"?null:posting]);
    if(item.invoice_id) await c.query("UPDATE invoices SET balance_version=balance_version+1 WHERE id=$1",[item.invoice_id]);
    // v0.21.0: a substantiation that brings an OPEN invoice's verified
    // remainder to zero settles it (same rule as reviewReversal); nothing
    // else is settled or reopened implicitly.
    // v0.28.0 (FIN-12): decided again as anything but substantiated after a
    // reversal — a promise that money kept is checked again.
    if(item.invoice_id && !["pending","substantiated"].includes(next)) await recheckKeptPromisesTx(c,item.invoice_id,String(owner));
    if(item.invoice_id && next==="substantiated"){
      const after=(await c.query("SELECT stored_status,accounting_remainder,historical_hold FROM invoice_financial_state WHERE id=$1",[item.invoice_id])).rows[0];
      if(after.stored_status==="OPEN" && Number(after.accounting_remainder)===0 && !after.historical_hold) await settleInvoice(item.invoice_id,c);
    }
    return {status:200,caseId:id,decision:next};
  });
}

// Historical reconciliation (v0.21.0, P0). Lock order, shared with
// decideHistory: historical case rows (by id) first, then the invoice row.
// Every reconciliation is an explicit owner decision with a reason; it never
// edits payments, cases or decisions, and never changes the invoice face value.
export type ReconcileResult = {status:number;error?:string;decision?:string;invoiceStatus?:string;remainder?:number};
export async function reconcileHistory(tenant:number,owner:number,invoiceId:number,decision:string,reason:string):Promise<ReconcileResult> {
  if(process.env.DUEMATE_DISABLE_HISTORY_DECISIONS==="true") return {status:503,error:"Historical decisions are paused"};
  reason=String(reason??"").trim();
  if(!Number.isSafeInteger(invoiceId) || !["reopen","write_off"].includes(decision) || reason.length<4 || reason.length>500)
    return {status:400,error:"Choose reopen or write off and enter the reason for this decision"};
  return withTx(async c=>{
    const cases=(await c.query(`SELECT h.id,h.decision FROM historical_cases h JOIN invoices i ON i.id=h.invoice_id JOIN shops s ON s.id=i.shop_id
      WHERE h.invoice_id=$1 AND s.distributor_id=$2 ORDER BY h.id FOR UPDATE OF h`,[invoiceId,tenant])).rows;
    if(!cases.length) return {status:404,error:"No historical review for this invoice"};
    const inv=(await c.query("SELECT id,status FROM invoices WHERE id=$1 FOR UPDATE",[invoiceId])).rows[0];
    const st=(await c.query("SELECT * FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0];
    const seq=Number((await c.query(`SELECT coalesce(max(d.id),0) AS seq FROM historical_decisions d JOIN historical_cases h ON h.id=d.case_id WHERE h.invoice_id=$1`,[invoiceId])).rows[0].seq);
    const prior=(await c.query("SELECT decision,reason FROM historical_reconciliations WHERE invoice_id=$1 AND decision_seq=$2",[invoiceId,seq])).rows[0];
    if(prior) return prior.decision===decision && prior.reason===reason
      ? {status:200,decision,invoiceStatus:(await c.query("SELECT status FROM invoices WHERE id=$1",[invoiceId])).rows[0].status,remainder:Number(st.accounting_remainder)}
      : {status:409,error:"A reconciliation decision is already recorded for these review outcomes"};
    if(st.historical_stage!=="reconciliation") return {status:409,error:st.historical_stage==="investigating"
      ? "Decide every historical case before reconciling the invoice" : "This invoice does not need historical reconciliation"};
    if(!["OPEN","SETTLED"].includes(inv.status)) return {status:409,error:"Resolve the current invoice protection before reconciling"};
    if((await c.query("SELECT 1 FROM disputes WHERE invoice_id=$1 AND status='OPEN'",[invoiceId])).rowCount)
      return {status:409,error:"Resolve the open dispute before reconciling"};
    const remainder=Math.max(0,Number(st.accounting_remainder));
    if(decision==="reopen" && remainder===0) return {status:409,error:"Nothing remains to collect; record a write-off decision instead"};
    const after=decision==="reopen"?"OPEN":"SETTLED";
    await c.query(`INSERT INTO historical_reconciliations(invoice_id,owner_id,decision,reason,decision_seq,face,allocated,remainder,before_status,after_status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[invoiceId,owner,decision,reason,seq,st.amount,st.allocated_total,remainder,inv.status,after]);
    if(after==="SETTLED" && inv.status!=="SETTLED") await settleInvoice(invoiceId,c);
    if(after==="OPEN") await c.query("UPDATE invoices SET status='OPEN' WHERE id=$1",[invoiceId]);
    await c.query("UPDATE invoices SET balance_version=balance_version+1 WHERE id=$1",[invoiceId]);
    await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'historical reconciliation',$3)",[invoiceId,String(owner),
      JSON.stringify({decision,reason,decisionSeq:seq,face:st.amount,verifiedAllocated:Number(st.allocated_total),remainder,before:inv.status,after,
        cases:cases.map(x=>({id:x.id,decision:x.decision}))})]);
    return {status:200,decision,invoiceStatus:after,remainder};
  });
}
