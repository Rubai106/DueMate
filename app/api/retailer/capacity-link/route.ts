import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { capacityMembership } from "@/lib/capacity";
export async function POST(req:Request){
  const actor=await requireRetailer(req); if(actor instanceof Response) return actor;
  const csrf=requireCsrf(req); if(csrf)return csrf;
  const data=await req.json().catch(()=>null);
  const result=await capacityMembership(actor.shopId,String(data?.action),String(data?.token??""),Number(data?.expectedCap),String(data?.reason??"").trim());
  return NextResponse.json(result,{status:result.status});
}
