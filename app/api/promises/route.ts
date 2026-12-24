import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { getPool, listPromises,tenantInvoice } from "@/lib/db";
import { recordProposal } from "@/lib/commitments";
import { requireStaffUser } from "@/lib/auth";
import { formatTaka } from "@/lib/format";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

export async function GET(req:Request) {
  const staff=await requireStaffUser(req); if(staff instanceof Response) return staff;
  const wanted=new URL(req.url).searchParams.get("invoiceId"), invoiceId=positiveInt(wanted);
  if (wanted && !invoiceId) return NextResponse.json({error:"Choose the invoice."},{status:400});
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
  const amount=parseTakaInput(body?.amount),invoiceId=positiveInt(body?.invoiceId) ?? 0,date=String(body?.promisedDate??"");
  if (!Number.isSafeInteger(invoiceId)||!Number.isSafeInteger(amount)||amount<=0 || !date)
    return NextResponse.json({error:"Invoice, whole taka amount and date required"},{status:400});
  if(!await tenantInvoice(invoiceId,staff.distributorId)) return NextResponse.json({error:"invoice not found"},{status:404});
  const attempts=await getPool().query(`INSERT INTO command_windows(invoice_id,actor_id,attempts) VALUES($1,$2,1)
    ON CONFLICT(invoice_id,actor_id) DO UPDATE SET attempts=CASE WHEN command_windows.started<now()-interval '10 minutes' THEN 1 ELSE command_windows.attempts+1 END,
    started=CASE WHEN command_windows.started<now()-interval '10 minutes' THEN now() ELSE command_windows.started END RETURNING attempts`,[invoiceId,staff.id]);
  if(attempts.rows[0].attempts>6) return NextResponse.json({error:"Ask the retailer for a private review"},{status:429});
  // v0.24.0 (Promise Lock): a staff entry is a PROPOSAL awaiting the
  // retailer's own confirmation — never a confirmed commitment. Every
  // lock rule (balance, weekly capacity, dispute gate, dates, one active
  // commitment) is checked now, so the retailer is never asked to confirm
  // terms that could not be locked; the commitment is created only when
  // the retailer confirms on their bill link or in person.
  const key=typeof body?.idempotencyKey==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.idempotencyKey)?body.idempotencyKey:undefined;
  const p=await recordProposal(staff.distributorId,staff.id,{invoiceId,amount,date,
    proposedBy:body?.proposedBy==="distributor"?"distributor":"retailer",retailerSaidYes:body?.retailerSaidYes===true,
    channel:"dashboard",note:typeof body?.note==="string"?body.note:"",key});
  if(p.status!==201 && p.status!==200) return NextResponse.json({error:p.error,allowed:false,nextStep:"Ask the retailer whether they want human review.",options:[]},
    {status:p.status});
  return NextResponse.json({proposalId:p.proposalId,allowed:true,state:"awaiting_retailer",amount,currency:"BDT",promisedDate:date,
    message:`Proposal recorded: ${formatTaka(amount)} by ${date}. It becomes a commitment only when the retailer confirms it on their bill link, or staff record the retailer's answer in person with the retailer present.`,
    options:[]},{status:p.status});
}
