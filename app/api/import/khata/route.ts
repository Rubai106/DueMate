import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { requireAiRateLimit, aiBodyTooLargeResponse, OCR_CONTENT_LENGTH_SLACK } from "@/lib/ai-rate-limit";
import { GroqError, groqErrorKind, groqFailureMessage, groqVisionModel } from "@/lib/groq";
import { imageType, KHATA_IMAGE_MAX_BYTES, readKhataPhoto } from "@/lib/khata-read";
import { finalizeAiUsage, KHATA_PAGES_PER_DAY, khataPagesLeftToday, khataReaderGate, reserveAiUsage } from "@/lib/workspace";

export const runtime = "nodejs";

// Khata photo → a page of rows, read by the AI (Groq). Staff press "Read with
// AI" after seeing where the photo goes. The photo stays in memory for this
// one request: it is not written to disk or the database. Neither the file's
// name nor this workspace's shop list is sent with it. Nothing is saved here:
// a person checks the rows, then /api/import/confirm writes them.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const gate = await khataReaderGate(session.distributorId);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const limited = await requireAiRateLimit(req, "khata");
  if (limited) return limited;
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > KHATA_IMAGE_MAX_BYTES + OCR_CONTENT_LENGTH_SLACK) return aiBodyTooLargeResponse();
  const file = (await req.formData().catch(() => null))?.get("photo");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a photo first." }, { status: 400 });
  if (file.size > KHATA_IMAGE_MAX_BYTES) return aiBodyTooLargeResponse();
  const image = Buffer.from(await file.arrayBuffer()), mime = imageType(image);
  if (!mime) return NextResponse.json({ error: "That file is not a JPG, PNG or WebP picture." }, { status: 400 });

  if (await khataPagesLeftToday(session.distributorId) === 0) return NextResponse.json({ error: `Your business has read ${KHATA_PAGES_PER_DAY} pages with AI today, the most for one day. Try again tomorrow, or read it on our own server.` }, { status: 429 });
  const usage = await reserveAiUsage(session.distributorId, { provider: "groq", model: groqVisionModel(), feature: "khata_photo", requestType: "chat" });
  if (!usage.ok) return NextResponse.json({ error: usage.error }, { status: usage.status });
  try {
    const { page, cut, model, inputTokens, outputTokens } = await readKhataPhoto(image, mime);
    try { await finalizeAiUsage(usage.reservationId!, { success: true, model, inputTokens, outputTokens }); } catch { /* the reservation still counts */ }
    // Half a page must never pass for a whole one.
    if (cut) return NextResponse.json({ error: "This page has too many lines to read at once. Take one photo of the top half and one of the bottom half." }, { status: 422 });
    return NextResponse.json({ page });
  } catch (e) {
    const kind = groqErrorKind(e), wait = e instanceof GroqError ? e.retryAfter : null;
    try { await finalizeAiUsage(usage.reservationId!, { success: false, errorKind: kind }); } catch { /* the reservation still counts */ }
    // Status and model only: never the key, the photo or what was on it.
    console.error(`[khata-photo] ${kind} status=${e instanceof GroqError ? e.status : "none"} model=${groqVisionModel()}`);
    const error = kind === "bad_response" ? "The AI reader could not read this photo. Nothing was saved. If it keeps happening, the AI model may have changed: ask whoever runs this server to check GROQ_VISION_MODEL." : kind !== "rate_limit" ? (kind === "auth" ? groqFailureMessage(kind) : "The AI reader did not answer. Nothing was saved. Try again.")
      : wait !== null && wait > 90 ? `The AI reader has used up its free pages for now. Try again in about ${Math.ceil(wait / 60)} minutes.` : "The AI reader is busy. Wait a minute, then try again.";
    return NextResponse.json({ error, errorKind: kind }, { status: kind === "rate_limit" ? 503 : 502 });
  }
}
