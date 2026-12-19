import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { speechFilePath } from "@/lib/tts-audio";

export const runtime = "nodejs";

// GET /api/call/audio?id=… — Twilio <Play> fetches the MP3 by id. The id
// is a 16-hex content hash, so no path can be walked. A missing file is a
// 404 (the tmp dir may have been cleared on a host restart); the TwiML
// handler falls back to <Say> in that case.
//
// DELIBERATELY PUBLIC (v0.10.1, security fix 1): Twilio's media servers
// fetch this URL with NO session cookie — session-guarding it would make
// every real phone call answer 401 and play no audio. The 16-hex id is
// the bearer token: 64 bits of unguessable, single-purpose, content-bound
// randomness (the file only exists if that exact text was synthesised),
// and the route serves nothing but that one MP3. The browser live-call
// routes (respond/asr/tts) ARE staff-guarded; the media bridge never
// calls this route over HTTP at all (it transcodes the MP3 file
// directly).
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const file = speechFilePath(id);
  if (!file) return NextResponse.json({ error: "unknown audio id" }, { status: 404 });
  try {
    const mp3 = await readFile(file);
    return new NextResponse(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=3600" },
    });
  } catch {
    return NextResponse.json({ error: "audio not found" }, { status: 404 });
  }
}
