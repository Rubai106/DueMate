import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { assignConfirmedCash } from "@/lib/db";

export async function POST(req: Request) {
  const owner = await requireAdminUser(req);
  if (owner instanceof Response) return owner;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!body || ![body.paymentId,body.invoiceId,body.amount,body.version].every(
    n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647
  ) || reason.length < 4 || reason.length > 300 || reason.includes("\0"))
    return Response.json({error:"Choose a payment and invoice and enter a reason (4–300 characters)."},{status:400});
  const result = await assignConfirmedCash(owner.distributorId,owner.id,{...body,reason});
  return Response.json(result,{status:result.error ? 409 : 200});
}
