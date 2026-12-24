import { positiveInt } from "@/lib/api-helpers";
import { tenantInvoice, tenantPromise } from "@/lib/db";
import { NextResponse } from "next/server";
import { listPromises, listInvoices, getDeliveryById, applyDeliveryShift } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Two-Way Promise: lateness is DERIVED from a confirmed delivery
// record, never from a caller-supplied number of days (v0.11.0, Phase 2
// item 2e). The endpoint takes a deliveryId, loads that delivery, and
// applies the shift through applyDeliveryShift (lib/db.ts) — the same
// computation /api/deliveries/confirm now runs the moment a delivery is
// recorded (v0.11.8, gap 1). This endpoint stays for deliveries recorded
// before the auto-shift existed, and re-applying is idempotent: the
// shift is always computed from the promise's original promised date.
//
// The old `days` parameter is REMOVED: a request that supplies `days`
// gets 400, with or without a deliveryId — a caller-supplied lateness
// was the hole this change closes, so it is not accepted in any form.
// A delivery with no agreed date recorded (expected_delivery_date
// empty — deliveries recorded before that field existed) also gets 400:
// lateness cannot be derived without an agreed date to measure
// against; record the delivery again with its agreed date.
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
  const deliveryId = positiveInt(body?.deliveryId) ?? 0;
  if (body && Object.prototype.hasOwnProperty.call(body, "days")) {
    return NextResponse.json(
      { error: "days is no longer accepted — lateness is derived from the delivery record (pass deliveryId)" },
      { status: 400 }
    );
  }
  if (!promiseId || !deliveryId) {
    return NextResponse.json({ error: "promiseId and deliveryId are required" }, { status: 400 });
  }
  const promise = await tenantPromise(promiseId,session.distributorId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  // A delay shift belongs to a live promise on a live invoice (v0.11.2,
  // review item 2d): shifting a closed promise — or one whose invoice
  // already settled — would rewrite a dead promise's dates. Both are
  // 409, not silent accepts.
  if (promise.status !== "LOCKED") {
    return NextResponse.json({ error: `promise is already ${promise.status.toLowerCase()}` }, { status: 409 });
  }
  const invoice = await tenantInvoice(promise.invoice_id,session.distributorId);
  if (invoice && invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const delivery = await getDeliveryById(deliveryId);
  if (!delivery) return NextResponse.json({ error: "delivery not found" }, { status: 404 });
  if (delivery.promise_id !== promiseId) {
    return NextResponse.json({ error: "delivery does not belong to this promise" }, { status: 400 });
  }
  const expected = delivery.expected_delivery_date?.trim() ?? "";
  if (!expected || !/^\d{4}-\d{2}-\d{2}$/.test(expected)) {
    return NextResponse.json(
      { error: "delivery has no agreed delivery date — record the delivery with its agreed date first" },
      { status: 400 }
    );
  }
  const shift = await applyDeliveryShift(promiseId, deliveryId);
  return NextResponse.json({
    promiseId,
    deliveryId,
    deliveryDate: delivery.delivery_date,
    expectedDeliveryDate: expected,
    originalDate: shift.originalDate,
    effectiveDate: shift.effectiveDate,
    daysLate: shift.daysLate,
    shiftDays: shift.shiftDays,
    rule: shift.rule,
  });
}
