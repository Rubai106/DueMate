import { NextResponse } from "next/server";
import { listInvoices, listPromises, recordDelivery } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Record a delivery against a locked promise: what was delivered, when,
// for how much, and the evidence (a note or a photo reference). This is the
// delivery half of a Two-Way Promise — the date shift in
// /api/promises/delay is computed from the rule, and the delivery record
// is what a person checks when the shift is questioned.
// `expectedDeliveryDate` (optional, yyyy-mm-dd) is the date the delivery
// was AGREED for: /api/promises/delay derives lateness as actual minus
// agreed, floored at 0. Without it the delivery is recorded but no delay
// can be derived from it.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const promiseId = Number(body?.promiseId);
  const deliveryDate = String(body?.deliveryDate ?? "").trim();
  const expectedDeliveryDate = String(body?.expectedDeliveryDate ?? "").trim();
  const products = String(body?.products ?? "").trim();
  const price = Number(body?.price ?? 0);
  const evidence = String(body?.evidence ?? "").trim();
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
  const promise = listPromises().find((p) => p.id === promiseId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  // A delivery belongs to a live promise on a live invoice (v0.11.2,
  // review item 2d): recording one after the promise closed — or after
  // the invoice settled — would move a dead promise's dates. Both are
  // 409, not silent accepts.
  if (promise.status !== "LOCKED") {
    return NextResponse.json({ error: `promise is already ${promise.status.toLowerCase()}` }, { status: 409 });
  }
  const invoice = listInvoices().find((i) => i.id === promise.invoice_id);
  if (invoice && invoice.status !== "OPEN") {
    return NextResponse.json({ error: `invoice is ${invoice.status.toLowerCase()}` }, { status: 409 });
  }
  const id = recordDelivery(promiseId, deliveryDate, products, price, evidence, expectedDeliveryDate || undefined);
  return NextResponse.json(
    { id, promiseId, message: `Delivery recorded for ${promise.invoice_number}: ${products} on ${deliveryDate}.` },
    { status: 201 }
  );
}
