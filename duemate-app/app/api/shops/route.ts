import { NextResponse } from "next/server";
import { createShop, listShops } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(listShops());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  const weeklyCap = Number(body?.weeklyCap ?? 50000);
  if (!Number.isFinite(weeklyCap) || weeklyCap < 0)
    return NextResponse.json({ error: "weeklyCap must be a non-negative number" }, { status: 400 });
  const id = createShop(name, String(body?.phone ?? ""), weeklyCap);
  return NextResponse.json({ id }, { status: 201 });
}
