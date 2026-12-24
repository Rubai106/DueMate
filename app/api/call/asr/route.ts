import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { canPhoneCall } from "@/lib/call";
import { practiceBillBlock } from "@/lib/browser-turns";
import { groqTranscribeWithUsage , groqErrorKind, GROQ_AUTH_FIX } from "@/lib/groq";
import { requireStaffUser } from "@/lib/auth";
import { callingGate, callLimitGate, reserveAiUsage, finalizeAiUsage } from "@/lib/workspace";
import { tenantInvoice } from "@/lib/db";
import {
  requireAiRateLimit,
  aiBodyTooLargeResponse,
  AI_MAX_AUDIO_BYTES,
  AI_AUDIO_CONTENT_LENGTH_SLACK,
} from "@/lib/ai-rate-limit";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Speech → text for the live call (Groq Whisper, Bangla). The shared
// call gate (lib/call.ts canPhoneCall) runs BEFORE any uploaded audio
// reaches Groq: the invoice must exist and be OPEN with no open
// dispute, and the shop must have an explicit call-permission record
// — a missing record is blocked, exactly like the outbound path, so
// no audio is ever transcribed for a shop that never consented or an
// invoice that is settled / disputed / closed.
//
// Abuse guard (v0.11.0, Phase 3 item 3b): staff session first, then a
// per-session rate limit (30 requests / 10 minutes, see
// lib/ai-rate-limit.ts), then a 10 MB audio cap — a larger upload
// answers 413, checked on Content-Length before the body is read and
// again on the parsed file's own size. A normal demo turn is a few
// seconds of speech, far under the cap.
//
// v0.11.16, tenant isolation (review P0): the invoice must belong to
// the caller's distributor — another distributor's invoice answers
// 404 before the gate or any audio reaches Groq.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  // v0.21.1: speech transcription is part of AI calling and spends the
  // provider budget, so it sits behind the same approval gate as
  // /api/call/respond — an unapproved trial or suspended workspace is
  // refused before any audio is read or sent anywhere.
  const workspaceGate = await callingGate(session.distributorId);
  if (!workspaceGate.ok) {
    return NextResponse.json({ error: workspaceGate.error }, { status: workspaceGate.status });
  }
  // Cheap pre-check so a capped workspace is refused before audio
  // is read; reserveAiUsage below is the atomic authority.
  const aiLimit = await callLimitGate(session.distributorId);
  if (!aiLimit.ok) return NextResponse.json({ error: aiLimit.error }, { status: aiLimit.status });
  const limited = await requireAiRateLimit(req, "asr");
  if (limited) return limited;
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > AI_MAX_AUDIO_BYTES + AI_AUDIO_CONTENT_LENGTH_SLACK) {
    return aiBodyTooLargeResponse();
  }
  const form = await req.formData().catch(() => null);
  const audio = form?.get("audio");
  const invoiceId = positiveInt(form?.get("invoiceId")) ?? 0;
  if (!(audio instanceof File) || !invoiceId) {
    return NextResponse.json({ error: "Choose the invoice and record the audio first." }, { status: 400 });
  }
  if (audio.size > AI_MAX_AUDIO_BYTES) {
    return aiBodyTooLargeResponse();
  }
  if (!(await tenantInvoice(invoiceId, session.distributorId))) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  // v0.26.2: same practice hard-block as /api/call/respond — a held,
  // disputed or settled bill is refused before any audio reaches
  // Groq (canPhoneCall alone missed open-dispute/human-help/
  // historical holds on a still-OPEN bill).
  const billBlock = await practiceBillBlock(invoiceId);
  if (billBlock) {
    return NextResponse.json({ error: billBlock }, { status: 409 });
  }
  const gate = await canPhoneCall(invoiceId,true);
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }
  // Atomic AI usage reservation (v0.23.4): counts against the
  // monthly cap before any audio is sent; refused = no provider
  // call, audio never leaves.
  const reservation = await reserveAiUsage(session.distributorId, {
    provider: "groq", model: "whisper-large-v3", feature: "browser_negotiation", requestType: "asr",
  });
  if (!reservation.ok) {
    return NextResponse.json({ error: reservation.error }, { status: reservation.status });
  }
  try {
    // AI privacy: the client-supplied filename never leaves — it can
    // carry a shop or invoice name. Only a generic name with the
    // audio extension (Whisper's format hint) is sent. The audio
    // itself is the retailer's own speech and cannot be scrubbed
    // before transcription; that residual is inherent to ASR.
    const ext = /\.(webm|wav|mp3|m4a|ogg|mp4|mpeg|mpga|flac)$/i.exec(audio.name ?? "")?.[1]?.toLowerCase() ?? "webm";
    const result = await groqTranscribeWithUsage(Buffer.from(await audio.arrayBuffer()), `audio.${ext}`);
    // Finalize with the provider-reported audio duration. Absent
    // duration stays null (unknown) — never recorded as zero. A
    // finalize failure leaves the reservation counting.
    try {
      await finalizeAiUsage(reservation.reservationId!, {
        success: true, model: result.model, audioSeconds: result.audioSeconds,
      });
    } catch {}
    return NextResponse.json({ text: result.text, audioSeconds: result.audioSeconds });
  } catch (e) {
    const kind = groqErrorKind(e);
    try { await finalizeAiUsage(reservation.reservationId!, { success: false, errorKind: kind }); } catch {}
    return NextResponse.json({ error: kind === "auth" ? GROQ_AUTH_FIX : "Could not hear that — try again.", errorKind: kind }, { status: 502 });
  }
}
