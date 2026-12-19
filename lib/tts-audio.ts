// Bangla text → MP3 file, shared by the browser TTS route and the phone
// call. Twilio's <Play> needs a public MP3 URL, so the audio is saved
// under a content-hash id in the OS temp dir and served back by
// GET /api/call/audio?id=…. Same text always maps to the same file, so a
// repeated greeting is synthesised once. Files live in os.tmpdir() and
// may vanish on a host restart — callers treat a missing file as a 404
// and fall back to <Say>, never as a crash.
import { createHmac,randomBytes,randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

let fallbackSecret: string | null = null;

export function audioIdForText(text: string): string {
  // v0.24.0: keyed with a server secret. An unkeyed hash let anyone who
  // guessed a phrase (a template with an amount) confirm and fetch it.
  // When RETAILER_LINK_SECRET is unset (local dev only; production
  // refuses to boot without it) the key is a random per-process
  // secret — never a known constant, which anyone could recompute.
  // Ids minted under the fallback stop matching after a restart,
  // which callers already handle as a missing file.
  const secret = process.env.RETAILER_LINK_SECRET?.trim()
    || (fallbackSecret ??= randomBytes(32).toString("hex"));
  return createHmac("sha256", secret).update(text).digest("hex").slice(0, 16);
}

export function speechFilePath(id: string): string | null {
  if (!/^[a-f0-9]{16}$/.test(id)) return null;
  return path.join(tmpdir(), "duemate-tts", `${id}.mp3`);
}

/** The gTTS command. The vendored script by default; DUEMATE_GTTS_CLI
 *  (test-only) points at a stand-in so the retry/failure paths can be
 *  proven without Google. */
function gttsCliPath(): string {
  return process.env.DUEMATE_GTTS_CLI ?? path.join(process.cwd(), "vendor", "bin", "gtts-cli");
}

// v0.19.0, item B6 — TTS resilience (open P2-05): Google answers gTTS
// with 429 when it is busy, and the old code failed the whole turn on
// the first 429. A 429 / 5xx / network failure is worth retrying with
// backoff; anything else (missing Python, a bad invocation) fails
// fast — retrying it would only waste the call. The error text is
// matched on the CLI's stderr, which carries the Google status.
const RETRYABLE_TTS_RE = /429|too many requests|50[0-9]|502|503|504|ECONNRESET|ETIMEDOUT|timed out|network|temporary/i;

export interface SynthesizeOptions {
  /** Attempts in total, default 3 (one try + two retries). */
  maxAttempts?: number;
  /** Base backoff between attempts in ms, default 1000 — doubled each
   *  retry (1 s, then 2 s). DUEMATE_TTS_RETRY_DELAY_MS overrides it
   *  (tests use a small value so the retry path proves fast). */
  retryDelayMs?: number;
}

function runGtts(text: string, out: string): Promise<void> {
  const vendored = gttsCliPath();
  return new Promise<void>((resolve, reject) => {
    // v0.12.3 (E2E defect 1): the vendored file is mode 644 on GitHub —
    // snapshot pushes never preserve the executable bit — so it must
    // run through the Python interpreter, never by direct exec: execFile
    // on the script itself fails EACCES on every fresh clone. python3
    // is provisioned in the Dockerfile, so it is present wherever the
    // app runs. Do NOT "fix" this with chmod +x: the bit would pass
    // locally and break again on the next push.
    execFile(
      process.platform==="win32"?"python":"python3",
      [vendored, "-l", "bn", "-o", out, text],
      {
        timeout: 30000,
        env: { ...process.env, PYTHONPATH: path.join(process.cwd(), "vendor") },
      },
      (err, _stdout, stderr) => {
        if (!err) return resolve();
        const detail = String(stderr ?? "").trim();
        reject(new Error(`gTTS failed${detail ? `: ${detail}` : `: ${err.message}`}`));
      }
    );
  });
}

/** Synthesise Bangla text with the vendored gTTS and return its id.
 *  Reuses the file when the same text was synthesised before. Retries
 *  a 429 / 5xx / network failure with backoff (see above) and throws
 *  when the voice is unavailable — never a fake file: callers continue
 *  as text instead of pretending audio exists. */
export async function synthesizeSpeechFile(text: string, opts?: SynthesizeOptions): Promise<string> {
  const id = audioIdForText(text);
  const out = speechFilePath(id) as string;
  try {
    await access(out);
    return id;
  } catch {
    // Not synthesised yet — fall through.
  }
  await mkdir(path.dirname(out), { recursive: true });
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 3);
  // v0.24.0 (lint): the old trailing `?? 1000` could never apply — a
  // non-numeric env value produced NaN (no backoff between retries).
  const envDelay = Number(process.env.DUEMATE_TTS_RETRY_DELAY_MS ?? 1000);
  const baseDelay = opts?.retryDelayMs ?? (Number.isFinite(envDelay) && envDelay >= 0 ? envDelay : 1000);
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const pending=out+"."+randomUUID()+".tmp";
      try {
        await runGtts(text,pending);
        if ((await stat(pending)).size===0) throw Error("TTS produced no audio");
        await rename(pending,out);
        return id;
      } finally { await rm(pending,{force:true}); }
    } catch (err) {
      lastError = err;
      const retryable = RETRYABLE_TTS_RE.test(err instanceof Error ? err.message : String(err));
      if (!retryable || attempt === maxAttempts - 1) throw err;
      await new Promise((r) => setTimeout(r, baseDelay * 2 ** attempt));
    }
  }
  throw lastError;
}

/** The clean fallback entry point (v0.19.0, item B6): the synthesised
 *  id, or null when the voice is unavailable after retries. Callers
 *  use null to mean "continue as text" —
 *  never silence, never a fake MP3. */
export async function synthesizeSpeechFileOrNull(
  text: string,
  opts?: SynthesizeOptions
): Promise<string | null> {
  try {
    return await synthesizeSpeechFile(text, opts);
  } catch {
    return null;
  }
}
