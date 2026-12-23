import { NextResponse } from "next/server";
import { claimAiCall, reportAiCall, stationAllowed } from "@/lib/ai-call/calls";

export const runtime = "nodejs";

// The calling station (labs/ai-call) only ever calls out to this address, so
// it needs no open port. Its secret header is its sign-in; there is no
// browser session here, so there is nothing for a CSRF token to protect.
// Unset or short secret: always refused.
export async function POST(req: Request) {
  if (!stationAllowed(req.headers.get("x-ai-call-secret"))) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const text = await req.text();
  if (text.length > 100_000) return NextResponse.json({ error: "Too large." }, { status: 413 });
  let body: Record<string, unknown>;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "Malformed report." }, { status: 400 }); }
  if (body?.action === "claim") return NextResponse.json({ call: await claimAiCall(body.waits === "phone" || body.waits === "caller" ? body.waits : null) });
  if (body?.action !== "report") return NextResponse.json({ error: "Malformed report." }, { status: 400 });
  const out = await reportAiCall(body);
  return NextResponse.json(out, { status: out.status });
}
