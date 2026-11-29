import { NextResponse } from "next/server";
import { listShops, listInvoices, createShop, createInvoice } from "@/lib/db";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Save the human-confirmed rows. New shop names create shops (default cap
// ৳50,000, which the retailer can change). Duplicate invoice numbers are
// skipped and reported, never overwritten.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const rows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: "rows are required" }, { status: 400 });
  }
  const shops = listShops();
  const shopByName = new Map(shops.map((s) => [s.name.toLowerCase(), s.id]));
  const existingNumbers = new Set(listInvoices().map((i) => i.number.toUpperCase()));
  let created = 0;
  const skipped: string[] = [];

  for (const r of rows) {
    const shopName = String(r.shopName ?? "").trim();
    const number = String(r.number ?? "").trim().toUpperCase();
    const amount = Number(r.amount);
    const dueDate = String(r.dueDate ?? "");
    if (!shopName || !number || !Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      skipped.push(number || shopName || "row");
      continue;
    }
    if (existingNumbers.has(number)) {
      skipped.push(number);
      continue;
    }
    let shopId = shopByName.get(shopName.toLowerCase());
    if (!shopId) {
      shopId = createShop(shopName, "", 50000);
      shopByName.set(shopName.toLowerCase(), shopId);
    }
    createInvoice(shopId, number, amount, dueDate);
    existingNumbers.add(number);
    created++;
  }
  return NextResponse.json({ created, skipped });
}
