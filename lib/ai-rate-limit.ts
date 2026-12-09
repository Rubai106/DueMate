// Per-session rate + size limits for the AI call endpoints
// (v0.11.0, Phase 3 item 3b): /api/call/respond, /api/call/asr and
// /api/call/tts. The browser LiveCall demo and the Twilio phone call
// both go through these routes, so the limits are deliberately
// generous for a human demo and only bite on abuse.
//
// RATE — 30 requests per 10 minutes, per staff session, per
// endpoint. The key is the SHA-256 of the session token (the raw
// token is never stored — see lib/auth.ts sessionKeyForRequest), so
// one staff member's demo cannot eat another's quota, and a
// signed-out (or never signed-in) caller never reaches the counter
// at all: requireStaff runs first in every route. Counters live in
// the ai_rate_limits table; the check-and-increment is one
// transaction with SELECT ... FOR UPDATE on the counter row, so
// concurrent turns cannot both slip under the cap. Over the limit
// answers 429 with a plain message and a Retry-After header.
//
// SIZE — audio uploads are capped at 10 MB (a 413 when the uploaded
// file is bigger; the Content-Length pre-check allows 64 KB of
// multipart framing above that, so a 10 MB file is never rejected
// for its envelope), JSON bodies at 64 KB, and khata images for OCR
// at 10 MB (same shape: Content-Length pre-check, then the parsed
// file's own size — v0.17.0, F-04). /api/call/audio is NOT
// limited here: it stays public by design — Twilio fetches it with
// no session cookie, and its 16-hex content-hash id is the bearer
// token (see v0.10.1 security fix 4 / README).

import { withTx } from "./db.ts";
import { sessionKeyForRequest } from "./auth.ts";

/** Requests allowed per session per endpoint per window. */
export const AI_RATE_LIMIT_MAX = 30;
/** Window length in milliseconds (10 minutes). */
export const AI_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
/** Largest audio upload accepted by /api/call/asr (10 MB). */
export const AI_MAX_AUDIO_BYTES = 10 * 1024 * 1024;
/** Largest khata image accepted by /api/import/ocr (10 MB, v0.17.0 F-04). */
export const OCR_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Multipart framing slack for the OCR Content-Length pre-check (same 64 KB as audio). */
export const OCR_CONTENT_LENGTH_SLACK = 64 * 1024;
/** Multipart framing slack for the Content-Length pre-check: the
 *  envelope around the audio file, so the pre-check never rejects a
 *  file the exact-size check would accept. */
export const AI_AUDIO_CONTENT_LENGTH_SLACK = 64 * 1024;
/** Largest JSON body accepted by /api/call/respond and /api/call/tts. */
export const AI_MAX_JSON_BODY_BYTES = 64 * 1024;

export interface AiRateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number; // epoch ms when the current window ends
}

/** Check-and-increment for one session + endpoint. `now` is exposed
 *  so tests can move the clock instead of waiting 10 minutes.
 *
 *  Postgres (v0.18.0): one transaction with SELECT ... FOR UPDATE on
 *  the counter row — the same serialisation the old BEGIN IMMEDIATE
 *  gave. The deny path writes nothing, so a flood cannot push the
 *  window further out. */
export async function checkAiRateLimit(
  sessionKey: string,
  endpoint: string,
  now: number = Date.now()
): Promise<AiRateLimitResult> {
  return await withTx(async (client) => {
    const res = await client.query(
      "SELECT window_start, count FROM ai_rate_limits WHERE session_hash = $1 AND endpoint = $2 FOR UPDATE",
      [sessionKey, endpoint]
    );
    const row = res.rows[0] as { window_start: number; count: number } | undefined;
    if (!row || now - row.window_start >= AI_RATE_LIMIT_WINDOW_MS) {
      // No row yet, or the window expired: start a fresh window.
      await client.query(
        `INSERT INTO ai_rate_limits (session_hash, endpoint, window_start, count) VALUES ($1, $2, $3, 1)
         ON CONFLICT(session_hash, endpoint) DO UPDATE SET window_start = excluded.window_start, count = 1`,
        [sessionKey, endpoint, now]
      );
      return { allowed: true, remaining: AI_RATE_LIMIT_MAX - 1, resetAt: now + AI_RATE_LIMIT_WINDOW_MS };
    }
    if (row.count >= AI_RATE_LIMIT_MAX) {
      // Over the limit: deny WITHOUT incrementing, so a flood cannot
      // push the window further out.
      return { allowed: false, remaining: 0, resetAt: row.window_start + AI_RATE_LIMIT_WINDOW_MS };
    }
    await client.query("UPDATE ai_rate_limits SET count = count + 1 WHERE session_hash = $1 AND endpoint = $2", [
      sessionKey,
      endpoint,
    ]);
    return {
      allowed: true,
      remaining: AI_RATE_LIMIT_MAX - (row.count + 1),
      resetAt: row.window_start + AI_RATE_LIMIT_WINDOW_MS,
    };
  });
}

/** The 429 a caller gets over the limit: a plain message, plus
 *  Retry-After in seconds so a client can wait instead of guessing. */
export function aiRateLimitResponse(resetAt: number): Response {
  const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  return new Response(
    JSON.stringify({ error: "Too many requests — please wait a few minutes and try again." }),
    {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(retryAfter) },
    }
  );
}

/** Returns null when the request is within its session's limit for
 *  this endpoint, otherwise the 429 Response the route should return
 *  directly. Call AFTER requireStaff: with no session there is no
 *  key, and an unauthenticated request must answer 401, never 429. */
export async function requireAiRateLimit(req: Request, endpoint: string): Promise<Response | null> {
  const key = sessionKeyForRequest(req);
  if (!key) return null;
  const result = await checkAiRateLimit(key, endpoint);
  return result.allowed ? null : aiRateLimitResponse(result.resetAt);
}

/** Read a JSON body with a byte cap. Returns { body } on success —
 *  body is null when the JSON is unparseable, exactly like
 *  req.json().catch(() => null) — or { response } with the 413 the
 *  route should return when the body is too large. The
 *  Content-Length header is checked first so an oversized body is
 *  refused without reading it. */
export async function readJsonBodyWithLimit(
  req: Request,
  maxBytes: number = AI_MAX_JSON_BODY_BYTES
): Promise<{ body: unknown } | { response: Response }> {
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    return { response: aiBodyTooLargeResponse() };
  }
  const text = await req.text().catch(() => null);
  if (text === null) return { body: null };
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    return { response: aiBodyTooLargeResponse() };
  }
  try {
    return { body: JSON.parse(text) as unknown };
  } catch {
    return { body: null };
  }
}

/** The 413 for an oversized request body. */
export function aiBodyTooLargeResponse(): Response {
  return new Response(JSON.stringify({ error: "request body too large" }), {
    status: 413,
    headers: { "Content-Type": "application/json" },
  });
}
