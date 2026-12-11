import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { reverseAllocation,reviewReversal } from "@/lib/db";
export async function POST(req:Request){
  const owner=await requireAdminUser(req);if(owner instanceof Response)return owner;
  const csrf=requireCsrf(req);if(csrf)return csrf;
  const body=await req.json().catch(()=>null),reason=String(body?.reason??"").trim();
  if(!Number.isSafeInteger(body?.paymentId)||!reason||reason.length>500)return NextResponse.json({error:"Allocation and reason are required"},{status:400});
  const result=body.action==="review"?await reviewReversal(owner.distributorId,owner.id,body.paymentId,body.amount,reason):await reverseAllocation(owner.distributorId,owner.id,body.paymentId,reason);
  return NextResponse.json(result,{status:result.status});
}
