import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listShops } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { runTesseract } from "@/lib/ocr";
import { draftFromLine, tsvLines } from "@/lib/khata-lines";
import {
  requireAiRateLimit,
  aiBodyTooLargeResponse,
  OCR_MAX_IMAGE_BYTES,
  OCR_CONTENT_LENGTH_SLACK,
} from "@/lib/ai-rate-limit";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Khata photo → draft rows. Real OCR (Tesseract, Bangla + English).
// Nothing is saved here — the human reviews every row, then confirms.
// Low-confidence or incomplete rows are flagged, never silently trusted.
//
// v0.11.16, tenant isolation (review P0): the shop-name matching
// below only ever sees the caller's distributor's shops, so another
// distributor's shop names never leak into the drafts.
//
// v0.17.0, F-04 hardening: the upload is capped at 10 MB (checked on
// Content-Length BEFORE the body is read, and again on the parsed
// file's own size — the same shape as /api/call/asr); the temp file
// carries a crypto-random name (the old Date.now()-based name
// collided for simultaneous uploads in the same millisecond, mixing
// one distributor's khata into another's OCR); Tesseract runs under
// a 60 s timeout that kills it outright; the temp file is removed in
// a finally, so no upload — success, failure, or crash — leaves a
// khata behind in the temp dir.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  // Per-session rate limit like ASR/TTS (v0.23.5): OCR spawns a
  // 60s Tesseract process, so it is the most expensive route to spam.
  const limited = await requireAiRateLimit(req, "ocr");
  if (limited) return limited;
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > OCR_MAX_IMAGE_BYTES + OCR_CONTENT_LENGTH_SLACK) {
    return aiBodyTooLargeResponse();
  }
  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "a photo file is required" }, { status: 400 });
  }
  if (file.size > OCR_MAX_IMAGE_BYTES) {
    return aiBodyTooLargeResponse();
  }
  const tmp = path.join(tmpdir(), `khata-${randomBytes(16).toString("hex")}.png`);
  let tsv: string | null;
  try {
    await writeFile(tmp, Buffer.from(await file.arrayBuffer()));
    tsv = await runTesseract(tmp);
  } finally {
    await unlink(tmp).catch(() => {});
  }
  if (tsv === null) {
    return NextResponse.json({ error: "OCR failed on this image" }, { status: 502 });
  }

  // One draft per line that is a ledger row; the name is only the words that
  // stand together as a name (lib/khata-lines.ts).
  const names = (await listShops(session.distributorId)).map((s) => s.name);
  const drafts = tsvLines(tsv).map((line) => draftFromLine(line, names)).filter((d) => d !== null);
  return NextResponse.json({ rows: drafts });
}
