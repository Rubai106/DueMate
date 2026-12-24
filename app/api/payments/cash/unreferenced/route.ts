import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { legacyCashKey } from "@/lib/db";
import { createHash, randomUUID } from "node:crypto";
import { listShops, recordUnreferencedCashAtomic } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Cash received OFFLINE with no invoice to attach it to (v0.11.13).
// Someone hands over cash — a prepayment, or money for work not yet
// invoiced — and staff record the amount and the shop. Same rule as
// the invoice Cash block: the payment is stored UNMATCHED (matched =
// 0) and counts for nothing until the owner confirms it at POST
// /api/payments/cash/confirm, which flips it to matched so it counts
// in the collected totals. It never settles an invoice, because there
// is none — and it stays listed as unreferenced cash until then.
//
// Same idempotency contract as the invoice cash route: the client
// supplies an idempotency key as the `Idempotency-Key` header or the
// `idempotencyKey` body field (header wins); a repeat submission with
// the same key returns the ORIGINAL result without inserting a second
// row. A key reused for a different shop or amount is a 409.
//
// v0.11.16, tenant isolation (review P0): the shop must belong to the
// caller's distributor — another distributor's shop answers 404, the
// same as a missing one.
export async function POST(req: Request) {
  const sessionUser = await requireStaffUser(req);
  if (sessionUser instanceof Response) return sessionUser;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(sessionUser.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId) ?? 0;
  const amount = parseTakaInput(body?.amount);
  if (!shopId || !Number.isInteger(amount) || amount <= 0 || amount>2147483647) {
    return NextResponse.json({ error: "Choose the shop and enter the amount in whole taka." }, { status: 400 });
  }
  const shop = (await listShops(sessionUser.distributorId)).find((s) => s.id === shopId);
  if (!shop) return NextResponse.json({ error: "shop not found" }, { status: 404 });
  const headerKey = (req.headers.get("idempotency-key") ?? "").trim();
  const bodyKey = String(body?.idempotencyKey ?? "").trim();
  const idempotencyKey = headerKey || bodyKey || randomUUID();
  if(idempotencyKey.length>200) return NextResponse.json({error:"Command key exceeds 200 characters"},{status:400});
  const legacy = await legacyCashKey(sessionUser.distributorId,sessionUser.username,"unreferenced",idempotencyKey);
  const scopedKey=legacy ? idempotencyKey : "rc2:" + createHash("sha256").update(JSON.stringify([sessionUser.distributorId,sessionUser.id,"unreferenced",idempotencyKey])).digest("hex");
  const result = await recordUnreferencedCashAtomic(
    shopId,
    amount,
    `CASH · recorded by ${sessionUser.username} · unreferenced (${shop.name})`,
    scopedKey
  );
  if (!result.ok) {
    const status = result.reason === "shop not found" ? 404 : 409;
    return NextResponse.json({ error: result.reason }, { status });
  }
  return NextResponse.json(
    {
      outcome: result.duplicate ? "existing" : "pending",
      paymentId: result.paymentId,
      duplicate: result.duplicate,
      idempotencyKey,
      recordedBy: sessionUser.username,
      shopId,
      shopName: shop.name,
      amount: result.amount,
      message: result.duplicate
        ? "Already recorded. Check Settlement for the current allocation state."
        : "Recorded — waiting for the owner to confirm. No invoice balance has changed.",
    },
    { headers: { "Idempotency-Key": idempotencyKey } }
  );
}
