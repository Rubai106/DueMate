import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { saveReview } from "@/lib/follow-up";

export async function POST(req: Request) {
  const user=await requireStaffUser(req);
  if(user instanceof Response) return user;
  const csrf=requireCsrf(req);
  if(csrf) return csrf;
  const body=await req.json().catch(()=>null);
  // Suspension must never prevent a stop request.
  if(body?.result!=="stop"){
    const gate=await bookkeepingGate(user.distributorId);
    if(!gate.ok) return Response.json({error:gate.error},{status:gate.status});
  }
  const response=await saveReview(user.distributorId,user.id,body);
  return Response.json(response,{status:response.status});
}
