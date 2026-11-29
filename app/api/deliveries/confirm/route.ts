import { NextResponse } from "next/server";
import { listPromises, recordDelivery } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Record a delivery against a locked promise: what was delivered, when,
// for how much, and the evidence (a note or a photo reference). This is the
// delivery half of a Two-Way Promise — the date shift in
// /api/promises/delay is computed from the rule, and the delivery record
// is what a person checks when the shift is questioned.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const promiseId = Number(body?.promiseId);
  const deliveryDate = String(body?.deliveryDate ?? "").trim();
  const products = String(body?.products ?? "").trim();
  const price = Number(body?.price ?? 0);
  const evidence = String(body?.evidence ?? "").trim();
  if (!promiseId || !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
    return NextResponse.json(
      { error: "promiseId and deliveryDate (yyyy-mm-dd) are required" },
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
  const id = recordDelivery(promiseId, deliveryDate, products, price, evidence);
  return NextResponse.json(
    { id, promiseId, message: `Delivery recorded for ${promise.invoice_number}: ${products} on ${deliveryDate}.` },
    { status: 201 }
  );
}
