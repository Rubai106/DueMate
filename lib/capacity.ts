import { randomBytes, createHash } from "node:crypto";
import { getPool, withTx } from "./db.ts";

const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
export async function capacityScope(shopId:number) {
  const result=await getPool().query(`SELECT b.weekly_cap,count(m.id)::int AS members FROM shops own
    JOIN businesses b ON b.id=own.business_id JOIN shops m ON m.business_id=b.id
    WHERE own.id=$1 GROUP BY b.id`,[shopId]);
  return result.rows[0] as {weekly_cap:number;members:number}|undefined;
}
/** A high-entropy invitation represents one authenticated relationship's consent.
 * The receiving relationship must confirm the displayed policy before joining. */
export async function capacityMembership(shopId:number,action:string,token:string,expectedCap:number,reason:string) {
  if (!reason || reason.length>300) return {status:400,error:"A reason is required"};
  if (!["invite","inspect","accept","unlink"].includes(action)) return {status:400,error:"Unknown action"};
  if ((action==="accept" || action==="inspect") && !/^[a-f0-9]{40}$/.test(token)) return {status:404,error:"Invitation unavailable"};
  return withTx(async c=>{
    const invitation=(action==="accept"||action==="inspect")?(await c.query(`SELECT * FROM capacity_invitations WHERE token_hash=$1
      AND expires_at>now() AND consumed_at IS NULL`,[digest(token)])).rows[0]:null;
    if ((action==="accept"||action==="inspect") && (!invitation || invitation.shop_id===shopId)) return {status:404,error:"Invitation unavailable"};
    const relationships=(await c.query("SELECT id,business_id FROM shops WHERE id=ANY($1::int[]) ORDER BY id FOR NO KEY UPDATE",[[shopId,...(invitation?[invitation.shop_id]:[])]] )).rows;
    const own=relationships.find(row=>row.id===shopId);
    if(!own) return {status:404,error:"Relationship unavailable"};
    const policies=(await c.query("SELECT * FROM businesses WHERE id=ANY($1::int[]) ORDER BY id FOR NO KEY UPDATE",[relationships.map(r=>r.business_id)])).rows;
    const policy=policies.find(p=>p.id===own.business_id);
    const log=async(id:number,kind:string,details:object)=>c.query(`INSERT INTO capacity_events(shop_id,business_id,kind,actor,reason,details)
      VALUES($1,$2,$3,'retailer-link',$4,$5)`,[shopId,id,kind,reason,JSON.stringify(details)]);
    if(action==="invite"){
      if((await c.query("SELECT count(*)::int AS n FROM shops WHERE business_id=$1",[policy.id])).rows[0].n!==1)
        return {status:409,error:"Only two previously private relationships may share a limit"};
      const raw=randomBytes(20).toString("hex");
      await c.query("INSERT INTO capacity_invitations(token_hash,shop_id,business_id,policy_version,expires_at) VALUES($1,$2,$3,$4,now()+interval '15 minutes')",[digest(raw),shopId,policy.id,policy.version]);
      await log(policy.id,"invite",{version:policy.version});
      return {status:201,token:raw,weeklyCap:policy.weekly_cap};
    }
    if(action==="unlink"){
      const members=await c.query("SELECT id FROM shops WHERE business_id=$1",[policy.id]);
      if(members.rowCount===1) return {status:200,scope:"private"};
      const next=(await c.query("INSERT INTO businesses(weekly_cap) VALUES($1) RETURNING id",[policy.weekly_cap])).rows[0];
      await c.query("UPDATE businesses SET version=version+1 WHERE id=$1",[policy.id]);
      await c.query("UPDATE shops SET business_id=$1 WHERE id=$2",[next.id,shopId]);
      await log(next.id,"unlink",{priorBusiness:policy.id,cap:policy.weekly_cap});
      return {status:200,scope:"private"};
    }
    const source=policies.find(p=>p.id===invitation.business_id);
    if(!source || (await c.query("SELECT count(*)::int AS n FROM shops WHERE business_id=$1",[source.id])).rows[0].n!==1 || relationships.find(r=>r.id===invitation.shop_id)?.business_id!==source.id || source.version!==invitation.policy_version ||
      (await c.query("SELECT count(*)::int AS n FROM shops WHERE business_id=$1",[policy.id])).rows[0].n!==1)
      return {status:409,error:"Policy or membership changed. Request a new invitation."};
    if(action==="inspect") return {status:200,weeklyCap:source.weekly_cap,currency:"BDT"};
    if(process.env.DUEMATE_DISABLE_LINKING==="true" || source.id===policy.id || expectedCap!==source.weekly_cap)
      return {status:409,error:"Review the proposed capacity scope"};
    const excess=await c.query(`SELECT 1 FROM promises p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id
      WHERE s.business_id=ANY($1::int[]) AND i.status='OPEN' AND p.status='LOCKED'
      AND p.promised_date >= (now() AT TIME ZONE 'Asia/Dhaka')::date
      GROUP BY date_trunc('week',p.promised_date::timestamp) HAVING sum(p.amount)>$2 LIMIT 1`,[[policy.id,source.id],source.weekly_cap]);
    if(excess.rowCount) return {status:409,error:"Existing agreements need a private review before linking"};
    await c.query("UPDATE shops SET business_id=$1 WHERE id=$2",[source.id,shopId]);
    await c.query("UPDATE capacity_invitations SET consumed_at=now() WHERE token_hash=$1",[digest(token)]);
    await c.query("UPDATE businesses SET version=version+1 WHERE id=ANY($1::int[])",[[policy.id,source.id]]);
    await log(source.id,"linked",{priorBusiness:policy.id,cap:source.weekly_cap,grantingRelationship:invitation.shop_id});
    return {status:200,scope:"shared",weeklyCap:source.weekly_cap};
  });
}
