import { NextResponse } from "next/server";
import { getMePayload } from "@/lib/auth";

export const runtime = "nodejs";

// GET /api/auth/me — who is signed in, if anyone. The UI uses this to
// show the login state and to tell a first-time user they must change
// their password before staff routes answer.
export async function GET(req: Request) {
  return NextResponse.json(await getMePayload(req));
}
