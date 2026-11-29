import { NextResponse } from "next/server";
import { buildMediaTwiml, mediaStreamUrl, validateTwilioSignature } from "@/lib/twilio";

export const runtime = "nodejs";

// The TwiML Twilio fetches for a live-duplex (Media Streams) call: one
// <Stream> pointing at the bridge (server/media-bridge.mjs). No Gather
// loop — the bridge talks and listens over the WebSocket in real time,
// through the same brain (lib/call.ts) and the same promise/dispute/stop
// rules as the Gather loop. This route changes no state; it only serves
// the document. Without MEDIA_STREAM_URL it answers 503 — the outbound
// route already checks this before placing the call, so reaching this
// 503 means the bridge was unconfigured after the call was placed.
function respond(req: Request, params: Record<string, string>) {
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
  return new NextResponse(buildMediaTwiml(streamUrl), {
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
