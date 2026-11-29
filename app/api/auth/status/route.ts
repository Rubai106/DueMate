import { NextResponse } from "next/server";
import { staffPinConfigured, staffLoggedIn } from "@/lib/auth";

export const runtime = "nodejs";

// GET /api/auth/status — is this browser staff-unlocked, and is a PIN even
// configured? The UI uses this to show the PIN prompt or demo-mode note.
export async function GET(req: Request) {
  return NextResponse.json({
    staff: staffLoggedIn(req),
    pinConfigured: staffPinConfigured(),
  });
}
