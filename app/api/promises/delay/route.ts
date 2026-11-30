import { NextResponse } from "next/server";
import { listPromises, listInvoices, listShops, getShopRule, setPromiseDelay, updateInvoiceDueDate, getDeliveryById } from "@/lib/db";
import { shiftDueDate, applyDeliveryRule } from "@/lib/rules";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Two-Way Promise: lateness is DERIVED from a confirmed delivery
// record, never from a caller-supplied number of days (v0.11.0, Phase 2
// item 2e). The endpoint takes a deliveryId, loads that delivery, and
// computes late days as actual delivery_date minus the AGREED
// expected_delivery_date, floored at 0 — an early delivery is not
// negative lateness. The payment date then shifts following the shop's
// own delivery rule (days per late day, capped at a maximum), computed
// from the original date, and the shift also moves the invoice's
// due_date — the promise and the ledger agree.
//
// The old `days` parameter is REMOVED: a request that supplies `days`
// gets 400, with or without a deliveryId — a caller-supplied lateness
// was the hole this change closes, so it is not accepted in any form.
// A delivery with no agreed date recorded (expected_delivery_date
// empty — deliveries recorded before that field existed) also gets 400:
// lateness cannot be derived without an agreed date to measure
// against; record the delivery again with its agreed date.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const promiseId = Number(body?.promiseId);
  const deliveryId = Number(body?.deliveryId);
  if (body && Object.prototype.hasOwnProperty.call(body, "days")) {
    return NextResponse.json(
      { error: "days is no longer accepted — lateness is derived from the delivery record (pass deliveryId)" },
      { status: 400 }
    );
  }
  if (!promiseId || !deliveryId) {
    return NextResponse.json({ error: "promiseId and deliveryId are required" }, { status: 400 });
  }
  const promise = listPromises().find((p) => p.id === promiseId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  // A delay shift belongs to a live promise on a live invoice (v0.11.2,
  // review item 2d): shifting a closed promise — or one whose invoice
  // already settled — would rewrite a dead promise's dates. Both are
  // 409, not silent accepts.
  if (promise.status !== "LOCKED") {
    return NextResponse.json({ error: `promise is already ${promise.status.toLowerCase()}` }, { status: 409 });
  }
  const invoice = listInvoices().find((i) => i.id === promise.invoice_id);
  if (invoice && invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const delivery = getDeliveryById(deliveryId);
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
  const lateDays = Math.max(
    0,
    Math.round(
      (new Date(delivery.delivery_date + "T00:00:00Z").getTime() -
        new Date(expected + "T00:00:00Z").getTime()) / 86400000
    )
  );
  const shop = invoice ? listShops().find((s) => s.id === invoice.shop_id) : undefined;
  const rule = shop ? getShopRule(shop.id) : { shiftPerLateDay: 1, maxShiftDays: 7 };
  const shiftDays = applyDeliveryRule(lateDays, rule);
  const effectiveDate = shiftDueDate(promise.promised_date, shiftDays);
  setPromiseDelay(promiseId, lateDays);
  if (invoice) updateInvoiceDueDate(invoice.id, effectiveDate);
  return NextResponse.json({
    promiseId,
    deliveryId,
    deliveryDate: delivery.delivery_date,
    expectedDeliveryDate: expected,
    originalDate: promise.promised_date,
    effectiveDate,
    daysLate: lateDays,
    shiftDays,
    rule,
  });
}
