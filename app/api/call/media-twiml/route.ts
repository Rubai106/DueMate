import { NextResponse } from "next/server";
import { buildMediaTwiml, mediaStreamUrl, validateTwilioSignature } from "@/lib/twilio";
import { getCallBySid } from "@/lib/db";

export const runtime = "nodejs";

// The TwiML Twilio fetches for a live-duplex (Media Streams) call: one
// <Stream> pointing at the bridge (server/media-bridge.mjs). No Gather
// loop — the bridge talks and listens over the WebSocket in real time,
// through the same brain (lib/call.ts) and the same promise/dispute/stop
// rules as the Gather loop. This route changes no state; it only serves
// the document. Without MEDIA_STREAM_URL it answers 503 — the outbound
// route already checks this before placing the call, so reaching this
// 503 means the bridge was unconfigured after the call was placed.
//
// The <Stream> carries the per-call token minted when the call row was
// created (v0.10.1, security fix 5): Twilio forwards it as a custom
// parameter and the bridge verifies it before accepting the stream, so
// knowing a CallSid alone cannot impersonate Twilio. The token is read
// from the call row by the CallSid Twilio POSTs; a GET (no CallSid —
// Twilio itself POSTs) serves the Stream without a token, and the bridge
// rejects such a stream.
async function respond(req: Request, params: Record<string, string>): Promise<NextResponse> {
  const signature = req.headers.get("x-twilio-signature");
  if (!validateTwilioSignature(req.url, params, signature)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const streamUrl = mediaStreamUrl();
  if (!streamUrl) {
    return new NextResponse("Live media streaming is not configured — set MEDIA_STREAM_URL.", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    });
  }
  const callSid = params.CallSid ?? "";
  const streamToken = callSid ? (await getCallBySid(callSid))?.stream_token ?? null : null;
  return new NextResponse(buildMediaTwiml(streamUrl, streamToken), {
    headers: { "Content-Type": "text/xml" },
  });
}

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  form?.forEach((v, k) => {
    if (typeof v === "string") params[k] = v;
  });
  return respond(req, params);
}

export async function GET(req: Request) {
  return respond(req, {});
}
