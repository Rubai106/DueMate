import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { speechFilePath } from "@/lib/tts-audio";

export const runtime = "nodejs";

// GET /api/call/audio?id=… — Twilio <Play> fetches the MP3 by id. The id
// is a 16-hex content hash, so no path can be walked. A missing file is a
// 404 (the tmp dir may have been cleared on a host restart); the TwiML
// handler falls back to <Say> in that case.
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const file = speechFilePath(id);
  if (!file) return NextResponse.json({ error: "unknown audio id" }, { status: 404 });
  try {
    const mp3 = await readFile(file);
    return new NextResponse(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return NextResponse.json({ error: "audio not found" }, { status: 404 });
  }
}
