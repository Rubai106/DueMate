import { positiveInt } from "@/lib/api-helpers";
import {requireAdminUser} from "@/lib/auth";
import {requireCsrf} from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import {decideHistory} from "@/lib/historical-review";
import {NextResponse} from "next/server";

export async function POST(req:Request){
  const actor=await requireAdminUser(req);
  if(actor instanceof Response)return actor;
  const csrf=requireCsrf(req);if(csrf)return csrf;
  const bkGate = await bookkeepingGate(actor.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const data=await req.json().catch(()=>null);
  const result=await decideHistory(actor.distributorId,actor.id,positiveInt(data?.id) ?? 0,String(data?.decision||""),String(data?.support||"").trim(),String(data?.identity||""));
  return NextResponse.json(result,{status:result.status});
}
