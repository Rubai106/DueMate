import { getPool, withTx, openDispute, setPermission, DISPUTE_CATEGORIES, type DisputeCategory } from "./db.ts";
import { validatePromiseDate } from "./rules.ts";
import { recordContact } from "./intelligence-db.ts";

export async function latestReviews(tenant:number, ids:number[]) {
  const {rows} = await getPool().query(`SELECT DISTINCT ON(invoice_id) invoice_id,result,
    review_on::text AS date, (created_at AT TIME ZONE 'Asia/Dhaka')::date::text AS recorded
    FROM follow_up_reviews WHERE distributor_id=$1 AND invoice_id=ANY($2::int[])
    ORDER BY invoice_id,id DESC`, [tenant,ids]);
  return new Map(rows.map(r=>[Number(r.invoice_id),{result:String(r.result),date:r.date as string|null,recorded:String(r.recorded)}]));
}

// A staff observation cannot grant consent, dial, allocate money or lock terms.
export async function saveReview(tenant:number, actor:number, raw:unknown) {
  const b = raw as Record<string,unknown> | null;
  const bad = (error:string,status=400)=>({error,status});
  if (!b || ![b.invoiceId,b.version].every(n=>typeof n==="number" && Number.isInteger(n) && n>0 && n<=2147483647)
    || typeof b.key!=="string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(b.key)
    || typeof b.result!=="string" || !["missed","callback","proposal","help","stop","dispute"].includes(b.result))
    return bad("Choose an invoice and an outcome.");
  const {invoiceId,version,key,result}=b;
  const category = result==="dispute" ? b.category as DisputeCategory : null;
  const detail = result==="dispute" && typeof b.detail==="string" ? b.detail.trim() : null;
  const date = ["callback","missed"].includes(result) ? b.date : null;
  if(result==="dispute" && (!category || !DISPUTE_CATEGORIES.includes(category) || !detail ||
    detail.length<4 || detail.length>300 || detail.includes("\0"))) return bad("Choose a dispute type and describe the issue in 4–300 characters.");
  if(["callback","missed"].includes(result) && (typeof date!=="string" || validatePromiseDate(date)))
    return bad("Choose a valid upcoming review date.");
  return withTx(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["review:"+tenant+":"+actor+":"+key]);
    const prior=(await c.query(`SELECT invoice_id,balance_version,result,category,detail,review_on::text AS date
      FROM follow_up_reviews WHERE distributor_id=$1 AND actor_id=$2 AND request_key=$3`,[tenant,actor,key])).rows[0];
    if(prior) return prior.invoice_id===invoiceId && prior.balance_version===version && prior.result===result &&
      prior.category===category && prior.detail===detail && prior.date===date
      ? {status:200,duplicate:true} : bad("This submission already has a different result. Refresh.",409);
    const shop=(await c.query(`SELECT s.id FROM shops s JOIN invoices i ON i.shop_id=s.id
      WHERE i.id=$1 AND s.distributor_id=$2 AND i.distributor_id=$2 FOR UPDATE OF s`,[invoiceId,tenant])).rows[0];
    if(!shop) return bad("Invoice unavailable.",404);
    await c.query("SELECT id FROM invoices WHERE id=$1 FOR UPDATE",[invoiceId]);
    const state=(await c.query("SELECT status,balance_version FROM invoice_financial_state WHERE id=$1",[invoiceId])).rows[0];
    if(result!=="stop" && (state.status!=="OPEN" || state.balance_version!==version))
      return bad("Invoice changed or collection paused. Refresh before recording.",409);
    const who="staff:"+actor;
    if(result==="stop") await setPermission(shop.id,false,{capturedBy:who,channel:"staff-toggle"},c);
    if(result==="dispute") await openDispute(Number(invoiceId),detail!,category!,c);
    if(result==="help" || result==="dispute"){
      await c.query("UPDATE retailer_proposals SET expires_at=now() WHERE invoice_id=$1 AND consumed_by IS NULL AND expires_at>now()",[invoiceId]);
      await c.query("UPDATE browser_negotiations SET stopped=true,confirmed=false,proposal=NULL WHERE invoice_id=$1",[invoiceId]);
    }
    if(result==="help"){
      await c.query("UPDATE invoices SET status='RETAILER_HOLD' WHERE id=$1",[invoiceId]);
      await c.query("INSERT INTO escalations(invoice_id,summary) VALUES($1,'Staff reported a request for human help. Collection paused.')",[invoiceId]);
    }
    await c.query(`INSERT INTO follow_up_reviews
      (invoice_id,distributor_id,actor_id,request_key,balance_version,result,category,detail,review_on)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[invoiceId,tenant,actor,key,version,result,category,detail,date]);
    // Count the reported attempt conservatively, even a missed call.
    await recordContact(tenant,shop.id,Number(invoiceId),"follow_up",who,"reported","staff report: "+result,c);
    if(result==="stop") await recordContact(tenant,shop.id,Number(invoiceId),"contact_withdrawn",who,"withdrawn","staff report",c);
    return {status:201,duplicate:false};
  });
}
