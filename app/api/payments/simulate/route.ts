import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { previewSimulation } from "@/lib/db";

export const runtime="nodejs";
export async function POST(req:Request) {
  if (process.env.NODE_ENV==="production" || process.env.DUEMATE_DEMO_DATASET!=="true")
    return NextResponse.json({error:"Simulation requires a disposable development demo"},{status:403});
  const staff=await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf=requireCsrf(req); if(csrf) return csrf;
  const body=await req.json().catch(()=>null);
  if (!Number.isSafeInteger(body?.invoiceId)) return NextResponse.json({error:"Invoice required"},{status:400});
  const result=await previewSimulation(staff.distributorId,body.invoiceId,body.mode==="wrong"?"wrong":"correct",String(body.idempotencyKey??body.mode??"correct").slice(0,100));
  return NextResponse.json(result,{status:result.status});
}
