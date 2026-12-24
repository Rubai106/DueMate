import { NextResponse } from "next/server";
import { parseTakaInput } from "@/lib/format";
import { confirmDeliveryCommand } from "@/lib/db";
import { isRealCalendarDate } from "@/lib/importRows";
import { createHash } from "node:crypto";
import { requireStaffUser } from "@/lib/auth";
import { validateEvidenceNote, formatEvidenceNote } from "@/lib/delivery-evidence";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";
import { dhakaToday, positiveInt } from "@/lib/api-helpers";

export const runtime = "nodejs";

// Record a delivery against a locked promise: what was delivered, when,
// for how much, and the evidence. Evidence is a REQUIRED structured
// note (v0.15.0, Batch 4, audit J-P1-11) — what was delivered, how
// many, in what condition — sent as `evidenceNote` { what, qty,
// condition } and stored as JSON in deliveries.evidence, with
// `evidenceType` 'note' (default) or 'photo' (the PNG itself is
// attached afterwards at POST /api/deliveries/[id]/photo). A plain
// `evidence` string is still accepted for older callers — it is stored
// as legacy free text — but the product UI never sends it. A call with
// neither records the delivery with empty evidence, and the promise
// shows "No evidence recorded" — that flag, not a refusal, is the J
// requirement. A note that IS sent but is missing a field is refused,
// so a half-filled note never lands as a complete one.
// of a Two-Way Promise — and since v0.11.8 (gap 1) the date shift is
// applied HERE, in the same call, when the delivery carries an agreed
// date: lateness is derived from the delivery record (actual minus
// agreed, floored at 0) and the invoice's due date moves under the
// shop's rule, via applyDeliveryShift (lib/db.ts) — the same
// computation /api/promises/delay runs for older deliveries. No staff
// second step: confirming the delivery IS the shift. Without an agreed
// date the delivery is recorded but nothing can be derived from it,
// so no shift is applied (the response carries no `shift`).
// `expectedDeliveryDate` (optional, yyyy-mm-dd) is the date the delivery
// was AGREED for: /api/promises/delay derives lateness as actual minus
// agreed, floored at 0. Without it the delivery is recorded but no delay
// can be derived from it.
//
// v0.11.16, tenant isolation (review P0): the promise — and the invoice
// behind it — must belong to the caller's distributor. Another
// distributor's promise answers 404, the same as a missing one.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const promiseId = positiveInt(body?.promiseId) ?? 0;
  const deliveryDate = String(body?.deliveryDate ?? "").trim();
  const expectedDeliveryDate = String(body?.expectedDeliveryDate ?? "").trim();
  const products = String(body?.products ?? "").trim();
  const price = parseTakaInput(body?.price ?? 0);
  const evidenceType = body?.evidenceType === "photo" ? "photo" : "note";
  if (!promiseId || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
    return NextResponse.json(
      { error: "Choose the promise and enter the delivery date as yyyy-mm-dd." },
      { status: 400 }
    );
  }
  if (expectedDeliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedDeliveryDate)) {
    return NextResponse.json(
      { error: "Enter the agreed delivery date as yyyy-mm-dd." },
      { status: 400 }
    );
  }
  if (!products || !Number.isFinite(price) || price < 0) {
    return NextResponse.json(
      { error: "Enter what was delivered and its price in whole taka." },
      { status: 400 }
    );
  }
  const legacyEvidence = String(body?.evidence ?? "").trim();
  let evidence = legacyEvidence;
  if (body?.evidenceNote !== undefined && body?.evidenceNote !== null) {
    const checked = validateEvidenceNote(body.evidenceNote);
    if (!checked.ok) {
      return NextResponse.json({ error: checked.error }, { status: 400 });
    }
    evidence = formatEvidenceNote(checked.note);
  }
  if (isRealCalendarDate(deliveryDate) && deliveryDate > dhakaToday())
    return NextResponse.json({ error: "The delivery date is in the future. A delivery can only be recorded after it happens - check the date." }, { status: 400 });
  if(!isRealCalendarDate(deliveryDate) || (expectedDeliveryDate && !isRealCalendarDate(expectedDeliveryDate)) ||
    !Number.isSafeInteger(price) || price>2147483647 || products.length>500 || evidence.length>3000)
    return NextResponse.json({error:"Check the dates, whole taka price and evidence length"},{status:400});
  const key=String(body.idempotencyKey??createHash("sha256").update(JSON.stringify([deliveryDate,expectedDeliveryDate,products,price,evidence,body.partial===true,body.previousDeliveryId??null])).digest("hex"));
  if(!key || key.length>100) return NextResponse.json({error:"Invalid request key"},{status:400});
  const result=await confirmDeliveryCommand(session.distributorId,session.username,{promiseId,deliveryDate,expected:expectedDeliveryDate,products,price,evidence,
    partial:body.partial===true,prior:body.previousDeliveryId,key});
  return NextResponse.json(result,{status:result.status});
}
