import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const runtime = "nodejs";

// Bangla text → speech (gTTS, free, no key). Short call replies only.
// Prefers the gtts vendored inside the app (vendor/bin/gtts-cli, installed
// with pip --target) so the zip runs without a system install.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const text = String(body?.text ?? "").trim().slice(0, 400);
  if (!text) return NextResponse.json({ error: "text is required" }, { status: 400 });
  const out = path.join(tmpdir(), `tts-${Date.now()}.mp3`);
  const vendored = path.join(process.cwd(), "vendor", "bin", "gtts-cli");
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        vendored,
        ["-l", "bn", "-o", out, text],
        {
          timeout: 30000,
          env: { ...process.env, PYTHONPATH: path.join(process.cwd(), "vendor") },
        },
        (err) => (err ? reject(err) : resolve())
      );
    });
    const mp3 = await readFile(out);
    return new NextResponse(new Uint8Array(mp3), {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Voice unavailable" }, { status: 502 });
  } finally {
    await unlink(out).catch(() => {});
  }
}
