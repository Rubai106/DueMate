import {requireAdminUser} from "@/lib/auth";
import {requireCsrf} from "@/lib/csrf";
import {decideHistory} from "@/lib/historical-review";
import {NextResponse} from "next/server";

export async function POST(req:Request){
  const actor=await requireAdminUser(req);
  if(actor instanceof Response)return actor;
  const csrf=requireCsrf(req);if(csrf)return csrf;
  const data=await req.json().catch(()=>null);
  const result=await decideHistory(actor.distributorId,actor.id,Number(data?.id),String(data?.decision||""),String(data?.support||"").trim(),String(data?.identity||""));
  return NextResponse.json(result,{status:result.status});
}
