import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/auth";
import { runRetentionCleanup, CALL_RETENTION_DAYS } from "@/lib/retention";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Call-data retention, on demand (v0.12.2, ~73 plan Batch 1, audit E
// §14 F8). Admin only. Runs the same job the server runs at startup:
// transcripts older than CALL_RETENTION_DAYS are scrubbed (the call
// rows stay as the audit log) and TTS audio older than the period is
// deleted. Returns the counts so the admin can see what happened.
// v0.28.0 (AUTH-4): platform admin only — the job runs for every workspace.
export async function POST(req: Request) {
  const admin = await requirePlatformAdmin(req);
  if (admin) return admin;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  try {
    const result = await runRetentionCleanup();
    return NextResponse.json({
      retentionDays: CALL_RETENTION_DAYS,
      transcriptsScrubbed: result.transcriptsScrubbed,
      audioDeleted: result.audioDeleted,
      message:
        result.transcriptsScrubbed === 0 && result.audioDeleted === 0
          ? `Nothing to delete — no call transcripts or audio older than ${CALL_RETENTION_DAYS} days.`
          : `Deleted ${result.transcriptsScrubbed} old call transcript(s) and ${result.audioDeleted} old audio file(s). Call records themselves stay — only the words are gone.`,
    });
  } catch (e) {
    return NextResponse.json(
      { error: `Retention cleanup failed: ${e instanceof Error ? e.message : "unknown error"}` },
      { status: 500 }
    );
  }
}
