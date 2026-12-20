import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { requireAiRateLimit } from "@/lib/ai-rate-limit";
import { groqChatWithUsage, GROQ_CHAT_MODEL } from "@/lib/groq";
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
      { ok: false, error: "GROQ_API_KEY is not set on the server — there is nothing to test. Set it in the host environment, then retry." },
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
    try {
      await finalizeAiUsage(reservation.reservationId!, { success: false });
    } catch { /* reservation still counts */ }
    const detail = e instanceof Error ? e.message : "unknown error";
    return NextResponse.json(
      {
        ok: false,
        error: `Groq did not answer (${detail}). Check GROQ_API_KEY on the server (rotated or revoked keys fail like this), then retry the test. Practice and speech stay unavailable until a test succeeds; everything else works without it.`,
      },
      { status: 502 }
    );
  }
}
