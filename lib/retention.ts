// Call-data retention (v0.12.2, ~73 plan Batch 1, audit E §14 F8).
//
// The audit found call transcripts (`calls.history`) and TTS audio
// files kept indefinitely with no retention, expiry, or deletion code
// and no retailer erasure path. This module is the fix:
//
//   * Retention period: 90 days. The audit states NO period, so this
//     is a team choice, recorded here and in FIX_REPORT.md: 90 days
//     matches the server's own 90-day promise horizon
//     (MAX_PROMISE_DAYS_AHEAD, lib/rules.ts) and is long enough for a
//     dispute or a promise to close and be checked, short enough that
//     old conversations do not sit around forever. Groq's own
//     troubleshooting logs are 30 days (see the privacy note); the
//     90 days here is DueMate's own storage, not Groq's.
//   * What is deleted: the transcript CONTENT only. The `calls` row
//     itself stays — status, outcome, duration, and created date are
//     the audit log of the fact a call happened, and deleting the row
//     would erase that a call ever took place. Scrubbing sets
//     `history` to '[]'; the row keeps saying the call happened.
//   * TTS audio: the synthesised MP3s under os.tmpdir()/duemate-tts
//     are content-hash files; files older than the period are deleted
//     by modification time. Only files named like a TTS id
//     (16 hex chars + .mp3) are ever touched.
//   * When the job runs: on server start (instrumentation.ts, never
//     during a build) and on demand from the admin route
//     POST /api/admin/retention/run. A retailer can delete their own
//     transcripts sooner from their page
//     (POST /api/retailer/delete-calls). All three paths call the
//     functions below, so the behaviour is one place, tested once.
import { readdir, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getDb } from "./db.ts";

/** Call transcripts and TTS audio older than this are deleted. */
export const CALL_RETENTION_DAYS = 90;

/** The TTS audio directory (same as lib/tts-audio.ts). */
export function ttsAudioDir(): string {
  return path.join(tmpdir(), "duemate-tts");
}

/** Cutoff as a SQLite datetime string ('YYYY-MM-DD HH:MM:SS', UTC):
 *  anything created before this instant is older than the period.
 *  `now` is injectable so tests can pin the boundary exactly. */
export function retentionCutoffISO(now: Date = new Date()): string {
  const cutoff = new Date(now.getTime() - CALL_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  return cutoff.toISOString().slice(0, 19).replace("T", " ");
}

/** Scrub the transcripts of calls older than the retention period:
 *  their `history` becomes '[]' and the row otherwise stays untouched
 *  (status, outcome, duration, created date are the audit log).
 *  Returns how many transcripts were scrubbed. Calls already empty
 *  are not counted. */
export function scrubOldCallTranscripts(now: Date = new Date()): number {
  const cutoff = retentionCutoffISO(now);
  const info = getDb()
    .prepare("UPDATE calls SET history = '[]' WHERE created_at < ? AND history != '[]'")
    .run(cutoff);
  return Number(info.changes);
}

/** Scrub every transcript for one shop — the retailer's own erasure
 *  path (POST /api/retailer/delete-calls). Returns how many
 *  transcripts were scrubbed. The call rows stay, as above. */
export function scrubCallHistoryForShop(shopId: number): number {
  const info = getDb()
    .prepare("UPDATE calls SET history = '[]' WHERE shop_id = ? AND history != '[]'")
    .run(shopId);
  return Number(info.changes);
}

/** Delete TTS audio files older than the retention period, by file
 *  modification time. Only files named like a TTS id
 *  (16 lowercase hex chars + .mp3) are ever deleted; anything else in
 *  the directory is left alone, and a missing directory deletes
 *  nothing. Returns how many files were deleted. */
export async function deleteOldTtsAudio(now: Date = new Date(), dir: string = ttsAudioDir()): Promise<number> {
  const cutoffMs = now.getTime() - CALL_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return 0;
  }
  let deleted = 0;
  for (const name of names) {
    if (!/^[a-f0-9]{16}\.mp3$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const info = await stat(file);
      if (info.mtimeMs < cutoffMs) {
        await unlink(file);
        deleted += 1;
      }
    } catch {
      // Vanished between listing and deleting, or unreadable — the
      // next run retries it. Never fail the whole job for one file.
    }
  }
  return deleted;
}

/** The retention job: scrub old transcripts, delete old TTS audio.
 *  Returns the counts. Never throws for a missing audio directory;
 *  a database failure propagates to the caller (the startup caller
 *  logs it and carries on — a retention failure must never block
 *  boot; the admin route returns it as a 500). */
export async function runRetentionCleanup(now: Date = new Date()): Promise<{
  transcriptsScrubbed: number;
  audioDeleted: number;
}> {
  const transcriptsScrubbed = scrubOldCallTranscripts(now);
  const audioDeleted = await deleteOldTtsAudio(now);
  return { transcriptsScrubbed, audioDeleted };
}
