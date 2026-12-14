import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { synthesizeSpeechFile, speechFilePath } from "@/lib/tts-audio";
import { requireStaffUser } from "@/lib/auth";
import { callingGate, callLimitGate, reserveAiUsage, finalizeAiUsage } from "@/lib/workspace";
import { listShops } from "@/lib/db";
import { scrubProviderIdentifiers } from "@/lib/intelligence";
import { requireAiRateLimit, readJsonBodyWithLimit } from "@/lib/ai-rate-limit";
import { requireCsrf } from "@/lib/csrf";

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
  const aiLimit = await callLimitGate(staff.distributorId);
  if (!aiLimit.ok) return NextResponse.json({ error: aiLimit.error }, { status: aiLimit.status });
  const limited = await requireAiRateLimit(req, "tts");
  if (limited) return limited;
  const parsed = await readJsonBodyWithLimit(req);
  if ("response" in parsed) return parsed.response;
  const body = parsed.body as { text?: unknown } | null;
  // AI privacy (v0.23.4): exact-identity scrubbing, not just
  // patterns. Every shop name and phone in this workspace is
  // scrubbed from the text before it leaves for synthesis, on top
  // of the phone/invoice pattern safety net — a reply containing a
  // retailer's exact shop name never reaches gTTS. Amounts and
  // dates survive: they are negotiation-necessary.
  let text = String(body?.text ?? "").trim().slice(0, 400);
  if (!text) return NextResponse.json({ error: "text is required" }, { status: 400 });
  for (const shop of await listShops(staff.distributorId)) {
    text = scrubProviderIdentifiers(text, { shopName: shop.name, phone: shop.phone });
  }
  text = scrubProviderIdentifiers(text);
  // Atomic AI usage reservation: counts against the monthly cap
  // before synthesis; refused = no provider call.
  const reservation = await reserveAiUsage(staff.distributorId, {
    provider: "gtts", model: "gtts", feature: "browser_negotiation", requestType: "tts",
  });
  if (!reservation.ok) return NextResponse.json({ error: reservation.error }, { status: reservation.status });
  try {
    const id = await synthesizeSpeechFile(text);
    // Finalize the reservation (gTTS is known-free; the row exists
    // for cap + cost completeness). A finalize failure leaves the
    // reservation counting — speech stands either way.
    try { await finalizeAiUsage(reservation.reservationId!, { success: true }); } catch {}
    const file = speechFilePath(id) as string;
    const mp3 = await readFile(file);
    return new NextResponse(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch {
    try { await finalizeAiUsage(reservation.reservationId!, { success: false }); } catch {}
    return NextResponse.json({ error: "Voice unavailable" }, { status: 502 });
  }
}
