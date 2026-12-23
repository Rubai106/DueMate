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
import { getPool } from "./db.ts";

/** Call transcripts and TTS audio older than this are deleted. */
export const CALL_RETENTION_DAYS = 90;

/** An AI call heard a dispute that is not on the bill yet: staff must still read it. */
const WAITING = "coalesce(outcome='dispute' AND review='open' AND protected_at IS NULL, false)";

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
 *  are not counted. The cutoff string ('YYYY-MM-DD HH:MM:SS', UTC)
 *  is parsed by Postgres in the session timezone (GMT on Neon), the
 *  same timezone the test seed writes created_at in — so the
 *  strictly-older-than-cutoff boundary holds exactly. */
export async function scrubOldCallTranscripts(now: Date = new Date()): Promise<number> {
  const cutoff = retentionCutoffISO(now);
  const res = await getPool().query(
    "UPDATE calls SET history = '[]' WHERE created_at < $1::timestamptz AND history != '[]'",
    [cutoff]
  );
  return res.rowCount ?? 0;
}

/** Scrub every transcript for one shop — the retailer's own erasure
 *  path (POST /api/retailer/delete-calls). Returns how many
 *  transcripts were scrubbed. The call rows stay, as above. */
export async function scrubCallHistoryForShop(shopId: number): Promise<number> {
  const res = await getPool().query(
    "UPDATE calls SET history = '[]' WHERE shop_id = $1 AND history != '[]'",
    [shopId]
  );
  await getPool().query("DELETE FROM browser_negotiations WHERE invoice_id IN (SELECT id FROM invoices WHERE shop_id=$1)",[shopId]);
  // AI test calls: the same promise. The result (a date, a dispute) stays. The
  // words of a dispute that is not on the bill yet stay until it is.
  const ai = await getPool().query(
    `UPDATE ai_calls SET transcript=NULL, outcome_words=CASE WHEN ${WAITING} THEN outcome_words END WHERE shop_id=$1 AND ended_at IS NOT NULL AND (transcript IS NOT NULL OR (outcome_words IS NOT NULL AND NOT (${WAITING})))`, [shopId]);
  return (res.rowCount ?? 0) + (ai.rowCount ?? 0);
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
  // AI calls too, here as well as in sweepAiCalls: that one stops running when
  // the feature is switched off, and the words must still go after 90 days.
  const ai = await getPool().query("UPDATE ai_calls SET transcript=NULL, outcome_words=NULL WHERE ended_at < $1::timestamptz AND (transcript IS NOT NULL OR outcome_words IS NOT NULL)", [retentionCutoffISO(now)]);
  const transcriptsScrubbed = await scrubOldCallTranscripts(now) + (ai.rowCount ?? 0);
  const audioDeleted = await deleteOldTtsAudio(now);
  await getPool().query("DELETE FROM browser_negotiations WHERE expires_at<now()");
  await getPool().query(`INSERT INTO maintenance_runs(job,last_success,result) VALUES('retention',now(),$1) ON CONFLICT(job)
    DO UPDATE SET last_success=excluded.last_success,result=excluded.result`,[JSON.stringify({transcriptsScrubbed,audioDeleted})]);
  return { transcriptsScrubbed, audioDeleted };
}
