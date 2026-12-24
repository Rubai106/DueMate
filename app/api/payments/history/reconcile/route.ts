import { positiveInt } from "@/lib/api-helpers";
import {requireAdminUser} from "@/lib/auth";
import {requireCsrf} from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import {reconcileHistory} from "@/lib/historical-review";
import {NextResponse} from "next/server";

// Owner-only (v0.21.0): explicit reconciliation of an invoice whose
// historical payment review is complete. See migrations/0010.
export async function POST(req:Request){
  const actor=await requireAdminUser(req);
  if(actor instanceof Response)return actor;
  const csrf=requireCsrf(req);if(csrf)return csrf;
  const bkGate = await bookkeepingGate(actor.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const data=await req.json().catch(()=>null);
  const result=await reconcileHistory(actor.distributorId,actor.id,positiveInt(data?.invoiceId) ?? 0,String(data?.decision||""),String(data?.reason||""));
  return NextResponse.json(result,{status:result.status});
}
