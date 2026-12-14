import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { synthesizeSpeechFile, speechFilePath } from "@/lib/tts-audio";
import { requireStaffUser } from "@/lib/auth";
import { callingGate, callLimitGate } from "@/lib/workspace";
import { scrubProviderIdentifiers } from "@/lib/intelligence";
import { requireAiRateLimit, readJsonBodyWithLimit } from "@/lib/ai-rate-limit";
import { requireCsrf } from "@/lib/csrf";
import { recordUsage } from "@/lib/intelligence-db";
import { randomUUID } from "node:crypto";

export const runtime = "nodejs";

// Bangla text → speech (gTTS, free, no key). Short call replies only.
// Prefers the gtts vendored inside the app (vendor/bin/gtts-cli, installed
// with pip --target) so the zip runs without a system install.
// The audio is saved under a content-hash id (see lib/tts-audio.ts) so the
// same file can be served to Twilio's <Play> via GET /api/call/audio.
//
// Abuse guard (v0.11.0, Phase 3 item 3b): staff session first, then a
// per-session rate limit (30 requests / 10 minutes, see
// lib/ai-rate-limit.ts), then a 64 KB JSON body cap. Replies are
// already truncated to 400 characters, so a normal demo turn never
// comes near either limit.
export async function POST(req: Request) {
  const staff = await requireStaffUser(req);
  if (staff instanceof Response) return staff;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  // v0.21.1: speech synthesis sends text to an outside service as part of
  // an AI call — same approval gate as /api/call/respond.
  const gate = await callingGate(staff.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  // Monthly AI limit (lib/workspace.ts AI_USAGE_LIMIT_DEFINITION):
  // each TTS request records one provider_usage_events row.
  const aiLimit = await callLimitGate(staff.distributorId);
  if (!aiLimit.ok) return NextResponse.json({ error: aiLimit.error }, { status: aiLimit.status });
  const limited = await requireAiRateLimit(req, "tts");
  if (limited) return limited;
  const parsed = await readJsonBodyWithLimit(req);
  if ("response" in parsed) return parsed.response;
  const body = parsed.body as { text?: unknown } | null;
  // AI privacy: this route has no shop/invoice context, so the text
  // is pattern-scrubbed (phone-like and invoice-like strings become
  // generic references) before it leaves for synthesis. Amounts and
  // dates survive. Exact shop-name scrubbing happens upstream in
  // the chat path (lib/call.ts), which has the context.
  const text = scrubProviderIdentifiers(String(body?.text ?? "").trim().slice(0, 400));
  if (!text) return NextResponse.json({ error: "text is required" }, { status: 400 });
  try {
    const id = await synthesizeSpeechFile(text);
    // Meter synthesis for AI-cost completeness: gTTS is a known-free
    // provider (no key, no charge), recorded as such — never as an
    // unknown-cost event. Best-effort; speech stands either way.
    try {
      await recordUsage({
        distributorId: staff.distributorId, provider: "gtts", model: "gtts",
        feature: "browser_negotiation", requestType: "tts", success: true,
        idempotencyKey: randomUUID(),
      });
    } catch { /* metering is best-effort */ }
    const file = speechFilePath(id) as string;
    const mp3 = await readFile(file);
    return new NextResponse(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch {
    try {
      await recordUsage({
        distributorId: staff.distributorId, provider: "gtts", model: "gtts",
        feature: "browser_negotiation", requestType: "tts", success: false,
        idempotencyKey: randomUUID(),
      });
    } catch { /* metering is best-effort */ }
    return NextResponse.json({ error: "Voice unavailable" }, { status: 502 });
  }
}
