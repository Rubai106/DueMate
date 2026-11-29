import { NextResponse } from "next/server";
import { listPromises, listInvoices, listShops, getShopRule, setPromiseDelay, updateInvoiceDueDate } from "@/lib/db";
import { shiftDueDate, applyDeliveryRule } from "@/lib/rules";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Two-Way Promise: record how late the delivery was; the payment date
// shifts following the shop's own delivery rule (days per late day, capped
// at a maximum), computed from the original date. The shift now also moves
// the invoice's due_date — the promise and the ledger agree — instead of
// only changing a displayed date.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const promiseId = Number(body?.promiseId);
  const days = Number(body?.days);
  if (!promiseId || !Number.isFinite(days) || days < 0 || days > 30) {
    return NextResponse.json({ error: "promiseId and days (0–30) are required" }, { status: 400 });
  }
  const promise = listPromises().find((p) => p.id === promiseId);
  if (!promise) return NextResponse.json({ error: "promise not found" }, { status: 404 });
  const invoice = listInvoices().find((i) => i.id === promise.invoice_id);
  const shop = invoice ? listShops().find((s) => s.id === invoice.shop_id) : undefined;
  const rule = shop ? getShopRule(shop.id) : { shiftPerLateDay: 1, maxShiftDays: 7 };
  const shiftDays = applyDeliveryRule(days, rule);
  const effectiveDate = shiftDueDate(promise.promised_date, shiftDays);
  setPromiseDelay(promiseId, Math.floor(days));
  if (invoice) updateInvoiceDueDate(invoice.id, effectiveDate);
  return NextResponse.json({
    promiseId,
    originalDate: promise.promised_date,
    effectiveDate,
    daysLate: Math.floor(days),
    shiftDays,
    rule,
  });
}
