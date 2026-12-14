import { NextResponse } from "next/server";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { shopWorkspace } from "@/lib/db";
import { capacityMembership } from "@/lib/capacity";
export async function POST(req:Request){
  const actor=await requireRetailer(req); if(actor instanceof Response) return actor;
  const csrf=requireCsrf(req); if(csrf)return csrf;
  const bkWs = await shopWorkspace(actor.shopId);
  const bkGate = bkWs ? await bookkeepingGate(bkWs.distributor_id) : { ok: false, status: 404, error: "shop not found" };
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const data=await req.json().catch(()=>null);
  const result=await capacityMembership(actor.shopId,String(data?.action),String(data?.token??""),Number(data?.expectedCap),String(data?.reason??"").trim());
  return NextResponse.json(result,{status:result.status});
}
