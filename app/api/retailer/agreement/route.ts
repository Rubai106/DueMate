import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { shopWorkspace } from "@/lib/db";
import { retailerAgreement } from "@/lib/retailer-agreements";
export async function POST(req:Request) {
  const actor=await requireRetailer(req); if(actor instanceof Response) return actor;
  const csrf=requireCsrf(req);if(csrf)return csrf;
  const bkWs = await shopWorkspace(actor.shopId);
  const bkGate = bkWs ? await bookkeepingGate(bkWs.distributor_id) : { ok: false, status: 404, error: "shop not found" };
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body=await req.json().catch(()=>null);
  if(!Number.isSafeInteger(body?.invoiceId)) return NextResponse.json({error:"Invoice required"},{status:400});
  const result=await retailerAgreement(actor.shopId,body.invoiceId,String(body.action),parseTakaInput(body.amount),String(body.date??""),Number(body.balanceVersion),String(body.reference??""));
  return NextResponse.json(result,{status:result.status});
}
