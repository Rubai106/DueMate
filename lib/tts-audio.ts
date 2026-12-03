// Bangla text → MP3 file, shared by the browser TTS route and the phone
// call. Twilio's <Play> needs a public MP3 URL, so the audio is saved
// under a content-hash id in the OS temp dir and served back by
// GET /api/call/audio?id=…. Same text always maps to the same file, so a
// repeated greeting is synthesised once. Files live in os.tmpdir() and
// may vanish on a host restart — callers treat a missing file as a 404
// and fall back to <Say>, never as a crash.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export function audioIdForText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export function speechFilePath(id: string): string | null {
  if (!/^[a-f0-9]{16}$/.test(id)) return null;
  return path.join(tmpdir(), "duemate-tts", `${id}.mp3`);
}

/** Synthesise Bangla text with the vendored gTTS and return its id.
 *  Reuses the file when the same text was synthesised before. Throws
 *  when the voice is unavailable (no Python, no network to Google). */
export async function synthesizeSpeechFile(text: string): Promise<string> {
  const id = audioIdForText(text);
  const out = speechFilePath(id) as string;
  try {
    await access(out);
    return id;
  } catch {
    // Not synthesised yet — fall through.
  }
  await mkdir(path.dirname(out), { recursive: true });
  const vendored = path.join(process.cwd(), "vendor", "bin", "gtts-cli");
  // v0.12.3 (E2E defect 1): the vendored file is mode 644 on GitHub —
  // snapshot pushes never preserve the executable bit — so it must
  // run through the Python interpreter, never by direct exec: execFile
  // on the script itself fails EACCES on every fresh clone. python3
  // is provisioned in the Dockerfile, so it is present wherever the
  // app runs. Do NOT "fix" this with chmod +x: the bit would pass
  // locally and break again on the next push.
  await new Promise<void>((resolve, reject) => {
    execFile(
      "python3",
      [vendored, "-l", "bn", "-o", out, text],
      {
        timeout: 30000,
        env: { ...process.env, PYTHONPATH: path.join(process.cwd(), "vendor") },
      },
      (err) => (err ? reject(err) : resolve())
    );
  });
  return id;
}
