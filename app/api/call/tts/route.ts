import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { synthesizeSpeechFile, speechFilePath } from "@/lib/tts-audio";
import { requireStaff } from "@/lib/auth";

export const runtime = "nodejs";

// Bangla text → speech (gTTS, free, no key). Short call replies only.
// Prefers the gtts vendored inside the app (vendor/bin/gtts-cli, installed
// with pip --target) so the zip runs without a system install.
// The audio is saved under a content-hash id (see lib/tts-audio.ts) so the
// same file can be served to Twilio's <Play> via GET /api/call/audio.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const text = String(body?.text ?? "").trim().slice(0, 400);
  if (!text) return NextResponse.json({ error: "text is required" }, { status: 400 });
  try {
    const id = await synthesizeSpeechFile(text);
    const file = speechFilePath(id) as string;
    const mp3 = await readFile(file);
    return new NextResponse(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Voice unavailable" }, { status: 502 });
  }
}
