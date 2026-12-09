import { NextResponse } from "next/server";
import { getMePayload } from "@/lib/auth";

export const runtime = "nodejs";

// GET /api/auth/status — who is signed in, if anyone. Kept as an alias
// of /api/auth/me for the panels that used it before accounts landed.
export async function GET(req: Request) {
  return NextResponse.json(await getMePayload(req));
}
