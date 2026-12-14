import { NextResponse } from "next/server";
import { getPool, listPromises,tenantInvoice,lockPromiseAtomic } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

export async function GET(req:Request) {
  const staff=await requireStaffUser(req); if(staff instanceof Response) return staff;
  const invoiceId=Number(new URL(req.url).searchParams.get("invoiceId"));
  if (!invoiceId) return NextResponse.json(await listPromises(staff.distributorId));
  if(!await tenantInvoice(invoiceId,staff.distributorId)) return NextResponse.json({error:"invoice not found"},{status:404});
  return NextResponse.json({invoiceId,options:[],nextAction:"retailer_review"});
}
export async function POST(req:Request) {
  const staff=await requireStaffUser(req); if(staff instanceof Response) return staff;
  const csrf=requireCsrf(req); if(csrf) return csrf;
  const bkGate = await bookkeepingGate(staff.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body=await req.json().catch(()=>null);
  const amount=Number(body?.amount),invoiceId=Number(body?.invoiceId),date=String(body?.promisedDate??"");
  if (!Number.isSafeInteger(invoiceId)||!Number.isSafeInteger(amount)||amount<=0 || !date)
    return NextResponse.json({error:"Invoice, whole taka amount and date required"},{status:400});
  if(!await tenantInvoice(invoiceId,staff.distributorId)) return NextResponse.json({error:"invoice not found"},{status:404});
  const attempts=await getPool().query(`INSERT INTO command_windows(invoice_id,actor_id,attempts) VALUES($1,$2,1)
    ON CONFLICT(invoice_id,actor_id) DO UPDATE SET attempts=CASE WHEN command_windows.started<now()-interval '10 minutes' THEN 1 ELSE command_windows.attempts+1 END,
    started=CASE WHEN command_windows.started<now()-interval '10 minutes' THEN now() ELSE command_windows.started END RETURNING attempts`,[invoiceId,staff.id]);
  if(attempts.rows[0].attempts>6) return NextResponse.json({error:"Ask the retailer for a private review"},{status:429});
  const lock=await lockPromiseAtomic(invoiceId,amount,date,{distributorId:staff.distributorId,source:"staff",key:body?.idempotencyKey?String(body.idempotencyKey).slice(0,100):undefined});
  if(!lock.ok) return NextResponse.json({error:lock.error,allowed:false,nextStep:"Ask the retailer whether they want human review.",options:[]},
    {status:lock.error==="invoice not found"?404:/exceeds the outstanding|date|days from today|past/i.test(lock.error)?400:409});
  return NextResponse.json({id:lock.promiseId,allowed:true,amount,currency:"BDT",promisedDate:date,reference:lock.reference,
    message:`Staff recorded ${formatTaka(amount)} on ${date}. Reference ${lock.reference}.`,options:[]},{status:201});
}
