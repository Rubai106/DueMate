import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { retailerAgreement } from "@/lib/retailer-agreements";
export async function POST(req:Request) {
  const actor=await requireRetailer(req); if(actor instanceof Response) return actor;
  const csrf=requireCsrf(req);if(csrf)return csrf;
  const body=await req.json().catch(()=>null);
  if(!Number.isSafeInteger(body?.invoiceId)) return NextResponse.json({error:"Invoice required"},{status:400});
  const result=await retailerAgreement(actor.shopId,body.invoiceId,String(body.action),Number(body.amount),String(body.date??""),Number(body.balanceVersion),String(body.reference??""));
  return NextResponse.json(result,{status:result.status});
}
