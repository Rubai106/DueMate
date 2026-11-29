import { NextResponse } from "next/server";
import { listInvoices, listShops, getPermissions } from "@/lib/db";
import { canAskPayment } from "@/lib/rules";
import { groqTranscribe } from "@/lib/groq";
import { requireStaff } from "@/lib/auth";
import {
  requireAiRateLimit,
  aiBodyTooLargeResponse,
  AI_MAX_AUDIO_BYTES,
  AI_AUDIO_CONTENT_LENGTH_SLACK,
} from "@/lib/ai-rate-limit";

export const runtime = "nodejs";

// Speech → text for the live call (Groq Whisper, Bangla). Same guards as
// the conversation endpoint: disputed or do-not-call means no call at all.
//
// Abuse guard (v0.11.0, Phase 3 item 3b): staff session first, then a
// per-session rate limit (30 requests / 10 minutes, see
// lib/ai-rate-limit.ts), then a 10 MB audio cap — a larger upload
// answers 413, checked on Content-Length before the body is read and
// again on the parsed file's own size. A normal demo turn is a few
// seconds of speech, far under the cap.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const limited = requireAiRateLimit(req, "asr");
  if (limited) return limited;
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > AI_MAX_AUDIO_BYTES + AI_AUDIO_CONTENT_LENGTH_SLACK) {
    return aiBodyTooLargeResponse();
  }
  const form = await req.formData().catch(() => null);
  const audio = form?.get("audio");
  const invoiceId = Number(form?.get("invoiceId"));
  if (!(audio instanceof File) || !invoiceId) {
    return NextResponse.json({ error: "audio and invoiceId are required" }, { status: 400 });
  }
  if (audio.size > AI_MAX_AUDIO_BYTES) {
    return aiBodyTooLargeResponse();
  }
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  if (!canAskPayment(invoice.status === "DISPUTED")) {
    return NextResponse.json({ error: "Dispute open — the Gate blocks this call." }, { status: 409 });
  }
  const shop = listShops().find((s) => s.id === invoice.shop_id);
  const perms = getPermissions();
  if (shop && perms.get(shop.id) === false) {
    return NextResponse.json({ error: "No permission — calls blocked for this shop." }, { status: 403 });
  }
  try {
    const text = await groqTranscribe(Buffer.from(await audio.arrayBuffer()), audio.name || "audio.webm");
    return NextResponse.json({ text });
  } catch {
    return NextResponse.json({ error: "Could not hear that — try again." }, { status: 502 });
  }
}
