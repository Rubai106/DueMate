import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { assignConfirmedCash, assignConfirmedCashSplit } from "@/lib/db";

const positiveInt = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

export async function POST(req: Request) {
  const owner = await requireAdminUser(req);
  if (owner instanceof Response) return owner;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(owner.distributorId);
  if (!bkGate.ok) return Response.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      reason.length < 4 || reason.length > 300 || reason.includes("\0"))
    return Response.json({error:"Choose a payment and invoice and enter a reason (4–300 characters)."},{status:400});

  // Split allocation (v0.22.3): {paymentId, amount, reason, requestKey,
  // lines:[{invoiceId, version, amount}]}. amount is the receipt total
  // (optimistic check); lines may sum to less, leaving a remainder.
  if (Array.isArray(body.lines)) {
    const requestKey = typeof body.requestKey === "string" ? body.requestKey : "";
    const lines = body.lines as Record<string, unknown>[];
    const valid = positiveInt(body.paymentId) && positiveInt(body.amount) &&
      /^[A-Za-z0-9_-]{8,100}$/.test(requestKey) &&
      lines.length >= 1 && lines.length <= 50 &&
      lines.every(l => l && typeof l === "object" && !Array.isArray(l) &&
        positiveInt(l.invoiceId) && positiveInt(l.version) && positiveInt(l.amount) &&
        Object.keys(l).every(k => ["invoiceId","version","amount"].includes(k))) &&
      new Set(lines.map(l => l.invoiceId)).size === lines.length &&
      Object.keys(body).every(k => ["paymentId","amount","reason","requestKey","lines"].includes(k));
    if (!valid)
      return Response.json({error:"Enter a positive whole-taka amount for each invoice, once per invoice."},{status:400});
    const result = await assignConfirmedCashSplit(owner.distributorId, owner.id, {
      paymentId: body.paymentId, amount: body.amount, reason, requestKey,
      lines: lines.map(l => ({invoiceId: l.invoiceId as number, version: l.version as number, amount: l.amount as number})),
    });
    return Response.json(result,{status:"error" in result && result.error ? 409 : 200});
  }

  if (![body.paymentId,body.invoiceId,body.amount,body.version].every(positiveInt))
    return Response.json({error:"Choose a payment and invoice and enter a reason (4–300 characters)."},{status:400});
  const result = await assignConfirmedCash(owner.distributorId,owner.id,{...body,reason});
  return Response.json(result,{status:result.error ? 409 : 200});
}
