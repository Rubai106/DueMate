import { randomUUID } from "node:crypto";
import { withTx,lockPromiseAtomic } from "./db.ts";
import { validatePromiseDate } from "./rules.ts";

export async function retailerAgreement(shopId:number,id:number,action:string,amount:number,date:string,version:number,ref:string) {
  return withTx(async c=>{
    // All commands touching policy and debt acquire these locks in the same order.
    const shop=(await c.query("SELECT business_id FROM shops WHERE id=$1 FOR NO KEY UPDATE",[shopId])).rows[0];
    if(!shop) return {status:404,error:"Invoice not found"};
    await c.query("SELECT id FROM businesses WHERE id=$1 FOR NO KEY UPDATE",[shop.business_id]);
    const inv=(await c.query("SELECT * FROM invoices WHERE id=$1 AND shop_id=$2 FOR UPDATE",[id,shopId])).rows[0];
    if(!inv) return {status:404,error:"Invoice not found"};
    await c.query("SELECT set_config('duemate.actor',$1,true)",["retailer:"+shopId]);
    if(["propose","confirm"].includes(action) && (await c.query("SELECT historical_hold FROM invoice_financial_state WHERE id=$1",[id])).rows[0]?.historical_hold) return {status:409,error:"Historical payment under review"};
    if(action==="confirm"){
      if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ref)) return {status:400,error:"Review the latest proposal"};
      const prop=(await c.query("SELECT * FROM retailer_proposals WHERE reference=$1 AND shop_id=$2 AND invoice_id=$3 FOR UPDATE",[ref,shopId,id])).rows[0];
      if(!prop || (!prop.consumed_by && (new Date(prop.expires_at).getTime()<=Date.now() || prop.balance_version!==inv.balance_version))) return {status:409,error:"Proposal expired or balance changed"};
      const held=["DELIVERY_REVIEW","RETAILER_HOLD"].includes(inv.status) && !prop.consumed_by;
      if(held) {
        await c.query("SAVEPOINT renegotiate");
        await c.query("UPDATE promises SET status='SUPERSEDED' WHERE invoice_id=$1 AND status IN ('REVIEW','LOCKED')",[id]);
        await c.query("UPDATE instalment_plans SET status='CLOSED' WHERE invoice_id=$1 AND status IN ('REVIEW','LOCKED','TO_ARRANGE')",[id]);
        await c.query("UPDATE invoices SET status='OPEN' WHERE id=$1",[id]);
      }
      const lock=await lockPromiseAtomic(id,prop.amount,prop.promised_date,{source:"retailer-link",shopId,key:ref,expectedVersion:held?undefined:prop.balance_version},c);
      if(!lock.ok) {
        if(held) await c.query("ROLLBACK TO SAVEPOINT renegotiate");
        return {status:409,error:lock.error,nextAction:"human_review"};
      }
      await c.query("UPDATE retailer_proposals SET consumed_by=$1 WHERE reference=$2",[lock.promiseId,ref]);
      return {status:201,reference:lock.reference,amount:prop.amount,date:prop.promised_date,currency:"BDT"};
    }
    // v0.23.5: validate the action (and, for propose, amount/date)
    // BEFORE expiring the pending proposal — an invalid action used
    // to destroy a valid proposal the retailer could still confirm.
    if(!["propose","decline","human"].includes(action))
      return {status:400,error:"Unknown action"};
    if(inv.status!=="OPEN" && !(action==="propose" && ["DELIVERY_REVIEW","RETAILER_HOLD"].includes(inv.status)))
      return {status:409,error:"Invoice is closed or under review"};
    if(inv.balance_version!==version) return {status:409,error:"Review the current balance"};
    const remaining=Number(inv.amount)-Number(inv.credited_total??0)-Number((await c.query("SELECT coalesce(sum(amount),0) AS n FROM allocated_payments WHERE invoice_id=$1",[id])).rows[0].n);
    if(action==="propose" && (validatePromiseDate(date) || !Number.isSafeInteger(amount) || amount<1 || amount>remaining))
      return {status:400,error:"Check the whole taka amount and date"};
    await c.query("UPDATE retailer_proposals SET expires_at=now() WHERE shop_id=$1 AND invoice_id=$2 AND consumed_by IS NULL AND expires_at>now()",[shopId,id]);
    if(action==="decline"||action==="human"){
      await c.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1",[id]);
      await c.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,$2)",[id,action==="decline"?"Retailer declined. Collection paused.":"Retailer requested human help. Collection paused."]);
      return {status:200,hold:true};
    }

    const reference=randomUUID();
    await c.query("INSERT INTO retailer_proposals(reference,shop_id,invoice_id,amount,promised_date,balance_version,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')",[reference,shopId,id,amount,date,version]);
    return {status:201,proposal:reference,amount,date,currency:"BDT"};
  });
}
