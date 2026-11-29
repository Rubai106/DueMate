import { NextResponse } from "next/server";
import { staffPinConfigured, checkPin, staffCookie } from "@/lib/auth";

export const runtime = "nodejs";

// Staff unlock: POST { pin }. On success sets an HttpOnly cookie holding
// only a hash of the PIN. No PIN is stored or logged here.
export async function POST(req: Request) {
  if (!staffPinConfigured()) {
    return NextResponse.json(
      { error: "no staff PIN is configured — set DUEMATE_STAFF_PIN in .env first" },
      { status: 400 }
    );
  }
  const body = await req.json().catch(() => null);
  const pin = String(body?.pin ?? "");
  if (!pin || !checkPin(pin)) {
    return NextResponse.json({ error: "wrong PIN" }, { status: 401 });
  }
  const res = NextResponse.json({ staff: true });
  res.headers.set("Set-Cookie", staffCookie(pin));
  return res;
}
