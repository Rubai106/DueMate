import { getPool, withTx } from "./db.ts";

export async function historicalCases(tenant:number) {
  return (await getPool().query(`SELECT h.id,h.payment_id,h.reason,h.decision,h.support,h.snapshot,h.posting_id,
    i.number,i.amount AS face,f.accounting_remainder,f.collectible,u.username AS reviewer,h.decided_at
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
      posting=(await c.query("INSERT INTO payments(invoice_id,amount,source,reference,matched) VALUES($1,$2,'HISTORICAL_ALLOCATION',$3,true) RETURNING id",
        [item.invoice_id,item.snapshot.amount,trx])).rows[0].id;
    } else if(decision==="reverse" && posting){
      await c.query("UPDATE payments SET matched=false WHERE id=$1",[posting]);
      await c.query("INSERT INTO allocation_reversals(payment_id,actor,reason,original_amount) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[posting,owner,support,item.snapshot.amount]);
    }
    const next=decision==="reverse"?"pending":decision;
    await c.query("INSERT INTO historical_decisions(case_id,owner_id,before_state,after_state,support,posting_id) VALUES($1,$2,$3,$4,$5,$6)",[id,owner,item.decision,next,support,posting]);
    await c.query("UPDATE historical_cases SET decision=$2,owner_id=$3,support=$4,posting_id=$5,decided_at=now() WHERE id=$1",[id,next,owner,support,next==="pending"?null:posting]);
    if(item.invoice_id) await c.query("UPDATE invoices SET balance_version=balance_version+1 WHERE id=$1",[item.invoice_id]);
    return {status:200,caseId:id,decision:next};
  });
}
