import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { requireAiRateLimit } from "@/lib/ai-rate-limit";
import { groqChatWithUsage, GROQ_CHAT_MODEL, GroqError, groqErrorKind, groqFailureMessage } from "@/lib/groq";
import { reserveAiUsage, finalizeAiUsage } from "@/lib/workspace";

export const runtime = "nodejs";

// Settings → "Retry test" / "Test connection" for AI assistance
// (Groq). The integrations row used to report "The last request
// failed" with no way to re-check short of running a practice
// conversation. This sends ONE minimal chat request (no shop or
// retailer data — a fixed ping), records it as a provider usage
// event exactly like a practice turn (reserve → finalize, counts 1
// against the monthly AI cap), so a successful test flips the
// Settings row back to Active and a failed one refreshes the
// failure date. Owner-only + CSRF + the AI rate limit, like every
// other provider-spending route. The key itself is never returned.
export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const limited = await requireAiRateLimit(req, "groq-test");
  if (limited) return limited;
  if (!(process.env.GROQ_API_KEY ?? "").trim()) {
    return NextResponse.json(
      { ok: false, kind: "not_configured", error: groqFailureMessage("not_configured") },
      { status: 409 }
    );
  }
  const reservation = await reserveAiUsage(session.distributorId, {
    provider: "groq", model: GROQ_CHAT_MODEL, feature: "settings_test", requestType: "chat",
  });
  if (!reservation.ok) {
    return NextResponse.json({ ok: false, error: reservation.error }, { status: reservation.status });
  }
  try {
    const result = await groqChatWithUsage(
      [{ role: "user", content: "Reply with the single word: OK" }],
      { timeoutMs: 15_000, temperature: 0, maxTokens: 8 }
    );
    let recorded = false;
    try {
      recorded = await finalizeAiUsage(reservation.reservationId!, {
        success: true, model: result.model,
        inputTokens: result.inputTokens, outputTokens: result.outputTokens,
      });
    } catch { /* reservation still counts; the test itself succeeded */ }
    return NextResponse.json({
      ok: true,
      // Only claim the status row flipped when the outcome was
      // actually recorded — a failed finalize leaves the row
      // 'reserved', which the status derivation ignores.
      message: recorded
        ? `Groq answered (${result.model}). AI assistance is working — the row above now shows the successful test.`
        : `Groq answered (${result.model}). AI assistance is working, but the result could not be recorded, so the row above may not update — retry the test to refresh it.`,
    });
  } catch (e) {
    // v0.26.0: say WHY it failed. A 401/403 is an invalid or expired key
    // (exact fix: a fresh key in Render's environment, then restart); a
    // 429, 5xx, timeout or network failure is not the key's fault. The
    // kind is recorded so Settings and Practice show the same state.
    const kind = groqErrorKind(e);
    try {
      await finalizeAiUsage(reservation.reservationId!, { success: false, errorKind: kind });
    } catch { /* reservation still counts */ }
    const status = e instanceof GroqError && e.status ? e.status : null;
    return NextResponse.json(
      { ok: false, kind, providerStatus: status, error: groqFailureMessage(kind) },
      { status: 502 } // a provider failure, never 401: that would read as "your session expired"
    );
  }
}
