import { NextResponse } from "next/server";
import { listInvoices, listPromises, recordDelivery, applyDeliveryShift } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { validateEvidenceNote, formatEvidenceNote } from "@/lib/delivery-evidence";
import { requireCsrf } from "@/lib/csrf";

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
  const body = await req.json().catch(() => null);
  const promiseId = Number(body?.promiseId);
  const deliveryDate = String(body?.deliveryDate ?? "").trim();
  const expectedDeliveryDate = String(body?.expectedDeliveryDate ?? "").trim();
  const products = String(body?.products ?? "").trim();
  const price = Number(body?.price ?? 0);
  const evidenceType = body?.evidenceType === "photo" ? "photo" : "note";
  if (!promiseId || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
    return NextResponse.json(
      { error: "promiseId and deliveryDate (yyyy-mm-dd) are required" },
      { status: 400 }
    );
  }
  if (expectedDeliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedDeliveryDate)) {
    return NextResponse.json(
      { error: "expectedDeliveryDate must be yyyy-mm-dd" },
      { status: 400 }
    );
  }
  if (!products || !Number.isFinite(price) || price < 0) {
    return NextResponse.json(
      { error: "products and a non-negative price are required" },
      { status: 400 }
    );
  }
  const promise = (await listPromises(session.distributorId)).find((p) => p.id === promiseId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  // A delivery belongs to a live promise on a live invoice (v0.11.2,
  // review item 2d): recording one after the promise closed — or after
  // the invoice settled — would move a dead promise's dates. Both are
  // 409, not silent accepts.
  if (promise.status !== "LOCKED") {
    return NextResponse.json({ error: `promise is already ${promise.status.toLowerCase()}` }, { status: 409 });
  }
  const invoice = (await listInvoices(session.distributorId)).find((i) => i.id === promise.invoice_id);
  if (invoice && invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  // Evidence (v0.15.0, Batch 4, audit J-P1-11): a structured note
  // first (the product UI always sends it — the form will not record
  // without what, how many and condition); legacy free text second
  // (older callers + tests). Neither is a refusal at this layer: a
  // delivery recorded with no evidence at all is stored with empty
  // evidence and flagged "No evidence recorded" wherever deliveries
  // render — that is the J requirement, not a 400. A note that IS
  // sent but is missing a field is refused, so a half-filled note
  // never lands as a complete one. This runs after the tenant check
  // above, so another distributor's promise still answers 404 first.
  const legacyEvidence = String(body?.evidence ?? "").trim();
  let evidence = legacyEvidence;
  if (body?.evidenceNote !== undefined && body?.evidenceNote !== null) {
    const checked = validateEvidenceNote(body.evidenceNote);
    if (!checked.ok) {
      return NextResponse.json({ error: checked.error }, { status: 400 });
    }
    evidence = formatEvidenceNote(checked.note);
  }
  const id = await recordDelivery(promiseId, deliveryDate, products, price, evidence, expectedDeliveryDate || undefined, evidenceType);
  // Gap 1 (v0.11.8): the shift happens here, on confirm — when the
  // delivery has an agreed date, the due date moves in this same call.
  const shift = expectedDeliveryDate ? await applyDeliveryShift(promiseId, id) : null;
  return NextResponse.json(
    {
      id,
      promiseId,
      message: `Delivery recorded for ${promise.invoice_number}: ${products} on ${deliveryDate}.`,
      ...(shift ? { shift } : {}),
    },
    { status: 201 }
  );
}
