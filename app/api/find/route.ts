import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { findRecords } from "@/lib/find";

export const runtime = "nodejs";

/** Shops and bills for the "Find" box. Only the signed-in person's workspace. */
export async function GET(req: Request) {
  const user = await requireStaffUser(req);
  if (user instanceof Response) return user;
  return NextResponse.json(await findRecords(user.distributorId, new URL(req.url).searchParams.get("q") ?? ""), { headers: { "Cache-Control": "no-store" } });
}
