import { NextResponse } from "next/server";
import { listShops, listInvoices, createShop, createInvoice } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { isRealCalendarDate } from "@/lib/importRows";

export const runtime = "nodejs";

// Save the human-confirmed rows. New shop names create shops (default cap
// ৳50,000, which the retailer can change). Duplicate invoice numbers are
// skipped and reported, never overwritten. A row that fails validation —
// including an impossible due date (2026-02-31 is not a real calendar
// date, v0.11.16 review item 6) — is NOT saved: it is listed in
// `errors` with its reason, so a malformed row fails clearly instead
// of being silently accepted. `skipped` stays the plain identifier
// list the ImportPanel already renders; `errors` carries the reasons.
//
// v0.11.16, tenant isolation (review P0): every row lands in the
// caller's distributor — new shops are created there, and a shop name
// or invoice number that already exists under ANOTHER distributor is
// never matched or overwritten: a name match only counts inside this
// distributor, and an invoice number that exists anywhere else is
// skipped (invoice numbers are globally unique, so the insert would
// fail — it is reported as a skip, never a crash).
export async function POST(req: Request) {
  const session = requireStaffUser(req);
  if (session instanceof Response) return session;
  const body = await req.json().catch(() => null);
  const rows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: "rows are required" }, { status: 400 });
  }
  const shops = listShops(session.distributorId);
  const shopByName = new Map(shops.map((s) => [s.name.toLowerCase(), s.id]));
  const existingNumbers = new Set(listInvoices(session.distributorId).map((i) => i.number.toUpperCase()));
  let created = 0;
  const skipped: string[] = [];
  const errors: { row: string; error: string }[] = [];

  for (const r of rows) {
    const shopName = String(r.shopName ?? "").trim();
    const number = String(r.number ?? "").trim().toUpperCase();
    const amount = Number(r.amount);
    const dueDate = String(r.dueDate ?? "");
    const label = number || shopName || "row";
    let error: string | null = null;
    if (!shopName) error = "shop name is required";
    else if (!number) error = "invoice number is required";
    else if (!Number.isFinite(amount) || amount <= 0) error = "amount must be a positive number";
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) error = "dueDate must be a real date in yyyy-mm-dd form";
    else if (!isRealCalendarDate(dueDate)) error = `dueDate "${dueDate}" is not a real calendar date`;
    if (error) {
      skipped.push(label);
      errors.push({ row: label, error });
      continue;
    }
    if (existingNumbers.has(number)) {
      skipped.push(number);
      errors.push({ row: number, error: `invoice ${number} already exists — skipped, never overwritten` });
      continue;
    }
    let shopId = shopByName.get(shopName.toLowerCase());
    if (!shopId) {
      shopId = createShop(shopName, "", 50000, session.distributorId);
      shopByName.set(shopName.toLowerCase(), shopId);
    }
    try {
      createInvoice(shopId, number, amount, dueDate);
    } catch {
      // The number exists under another distributor (numbers are
      // globally unique): skip it like any other duplicate, never
      // overwrite it and never crash the batch.
      skipped.push(number);
      errors.push({ row: number, error: `invoice ${number} already exists — skipped, never overwritten` });
      continue;
    }
    existingNumbers.add(number);
    created++;
  }
  return NextResponse.json({ created, skipped, errors });
}
