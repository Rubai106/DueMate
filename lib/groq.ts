// Groq access for the live call. The API key is read from the GROQ_API_KEY
// environment variable (set it in .env — never commit a real key).
// Models verified live on this account 2026-11-29: chat openai/gpt-oss-120b,
// transcription whisper-large-v3 (the llama models are not on this account).

export const GROQ_CHAT_MODEL = "openai/gpt-oss-120b";
export const GROQ_ASR_MODEL = "whisper-large-v3";
const CHAT_MODEL = GROQ_CHAT_MODEL;
const ASR_MODEL = GROQ_ASR_MODEL;

// v0.17.0, final transformation, audit F-02 — Groq timeouts: a hung
// provider must never hang a call turn or an ASR request forever.
// Chat gets ~30 s, transcription ~60 s (audio uploads are slower);
// the abort surfaces as a TimeoutError, which the callers' existing
// catch maps to 502 ("The AI line is unavailable right now." /
// "Could not hear that — try again."). The timeoutMs override exists
// so tests can prove the abort fires without waiting the full 30/60 s.
export const GROQ_CHAT_TIMEOUT_MS = 30_000;
export const GROQ_ASR_TIMEOUT_MS = 60_000;

// v0.26.0 — honest failures. Every non-OK answer becomes a GroqError
// with a kind, so callers can tell an invalid key (401/403) from a rate
// limit, a provider outage, a timeout or no network, and Settings and
// Practice can say the same thing. The key itself never appears in an
// error, a log line or a response.
export type GroqErrorKind = "auth" | "rate_limit" | "server" | "network" | "timeout" | "bad_response" | "not_configured";

export class GroqError extends Error {
  kind: GroqErrorKind;
  status: number | null;
  /** Seconds until Groq says it will answer again (a 429 only). */
  retryAfter: number | null = null;
  constructor(kind: GroqErrorKind, status: number | null, message: string) {
    super(message);
    this.name = "GroqError";
    this.kind = kind;
    this.status = status;
  }
}

export const GROQ_AUTH_FIX =
  "Groq authentication failed. Your API key may be invalid or expired. Add a fresh GROQ_API_KEY in Render → your service → Environment, then redeploy or restart the service.";

/** One plain sentence per failure kind (no key, no raw provider body). */
export function groqFailureMessage(kind: GroqErrorKind | null | undefined): string {
  switch (kind) {
    case "auth": return GROQ_AUTH_FIX;
    case "rate_limit": return "Groq is rate-limiting this key right now (HTTP 429). Wait a minute and retry; the key itself is fine.";
    case "server": return "Groq's service returned an error (HTTP 5xx). This is on Groq's side — retry in a few minutes.";
    case "timeout": return "Groq did not answer in time. Check the server's internet connection and retry.";
    case "network": return "The server could not reach Groq (network error). Check the server's internet connection or firewall, then retry.";
    case "bad_response": return "Groq answered with something DueMate could not read. Retry; if it keeps happening the model may have changed.";
    case "not_configured": return "GROQ_API_KEY is not set on the server. Add it in Render → your service → Environment, then redeploy or restart.";
    default: return "The reason was not recorded for this older failure. Retry the test to check the key now.";
  }
}

export function classifyGroqStatus(status: number): GroqErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "server";
  return "bad_response";
}

/** Map anything thrown around a Groq request to a kind. */
export function groqErrorKind(e: unknown): GroqErrorKind {
  if (e instanceof GroqError) return e.kind;
  const name = (e as { name?: string } | null)?.name ?? "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  if (e instanceof TypeError) return "network"; // fetch() rejects with TypeError on DNS/connection failure
  const msg = e instanceof Error ? e.message : "";
  if (/GROQ_API_KEY is not set/.test(msg)) return "not_configured";
  return "network";
}

/** Base URL: overridable only so the test suite can point at a local
 *  stub server (tests/groq-errors-0260.test.ts). Never set in production. */
function base(): string {
  return (process.env.GROQ_API_BASE ?? "https://api.groq.com").replace(/\/+$/, "");
}

function apiKey(): string {
  const key = process.env.GROQ_API_KEY;
  if (!key?.trim()) throw new GroqError("not_configured", null, "GROQ_API_KEY is not set");
  return key;
}

export async function groqChatWithUsage(
  messages: { role: string; content: string }[],
  // v0.19.0, item B5 — temperature is overridable: the call
  // negotiation passes 0.2 (steady, not creative), everything else
  // keeps the 0.4 default.
  opts?: { timeoutMs?: number; temperature?: number; maxTokens?: number }
): Promise<{text:string;inputTokens:number|null;outputTokens:number|null;model:string}> {
  const res = await fetch(`${base()}/openai/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    },
    body: JSON.stringify({ model: CHAT_MODEL, messages, temperature: opts?.temperature ?? 0.4, ...(opts?.maxTokens ? { max_tokens: opts.maxTokens } : {}) }),
    signal: AbortSignal.timeout(opts?.timeoutMs ?? GROQ_CHAT_TIMEOUT_MS),
  });
  if (!res.ok) throw new GroqError(classifyGroqStatus(res.status), res.status, `groq chat ${res.status}`);
  const data = await res.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new GroqError("bad_response", res.status, "groq chat: unexpected response");
  return { text, inputTokens: data?.usage?.prompt_tokens ?? null, outputTokens: data?.usage?.completion_tokens ?? null, model: CHAT_MODEL };
}

// The one model on the free plan that reads pictures (checked against the
// account's own model list on 2026-12-25). Groq replaces models often, so the
// name can be changed without a release.
export const groqVisionModel = () => process.env.GROQ_VISION_MODEL?.trim() || "qwen/qwen3.8-27b";
export const GROQ_VISION_TIMEOUT_MS = 45_000;

/** How long a 429 asks us to wait, in seconds: the header, else the "try
 *  again in 1m2.5s" in the message. null when it does not say. */
export function retryAfterSeconds(header: string | null, message: string): number | null {
  if (header && Number(header) > 0) return Number(header);
  const m = /try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(ms|s))?/i.exec(message);
  const s = m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + (m[4] === "ms" ? Number(m[3]) / 1000 : Number(m[3] ?? 0)) : 0;
  return s > 0 ? s : null;
}

/** Ask the model to read one picture. `cut` is true when the answer ran into
 *  the length limit, so a caller never takes half a page for a whole one. A
 *  short "slow down" is waited out once; anything longer is an error. */
export async function groqReadImage(o: { system: string; user: string; image: Buffer; mime: string; maxTokens: number; timeoutMs?: number; maxWaitSeconds?: number }
): Promise<{ text: string; cut: boolean; inputTokens: number | null; outputTokens: number | null; model: string }> {
  const model = groqVisionModel();
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${base()}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      body: JSON.stringify({ model, temperature: 0, max_completion_tokens: o.maxTokens, reasoning_effort: "none", messages: [
        { role: "system", content: o.system },
        { role: "user", content: [{ type: "text", text: o.user }, { type: "image_url", image_url: { url: `data:${o.mime};base64,${o.image.toString("base64")}` } }] },
      ] }),
      signal: AbortSignal.timeout(o.timeoutMs ?? GROQ_VISION_TIMEOUT_MS),
    });
    if (!res.ok) {
      const e = new GroqError(classifyGroqStatus(res.status), res.status, `groq vision ${res.status}`);
      if (res.status === 429) e.retryAfter = retryAfterSeconds(res.headers.get("retry-after"), await res.text().catch(() => ""));
      if (attempt === 0 && e.retryAfter !== null && e.retryAfter <= (o.maxWaitSeconds ?? 20)) { await new Promise((r) => setTimeout(r, e.retryAfter! * 1000 + 250)); continue; }
      throw e;
    }
    const data = await res.json().catch(() => null), choice = data?.choices?.[0], text = choice?.message?.content;
    if (typeof text !== "string") throw new GroqError("bad_response", res.status, "groq vision: unexpected response");
    return { text, cut: choice.finish_reason === "length", inputTokens: data?.usage?.prompt_tokens ?? null, outputTokens: data?.usage?.completion_tokens ?? null, model };
  }
}

export interface GroqTranscription {
  text: string;
  /** Provider-reported audio duration in seconds, or null when the
   *  response carries none. Unknown stays null — never zero. */
  audioSeconds: number | null;
  model: string;
}

/** Parse a Whisper response body. Duration is read only from fields
 *  the provider actually supplies (verbose_json `duration`, or a
 *  usage block); anything absent or non-positive is unknown (null). */
export function parseTranscriptionResponse(data: unknown): GroqTranscription {
  const d = data as { text?: unknown; duration?: unknown; usage?: { duration?: unknown; audio_seconds?: unknown } } | null;
  if (typeof d?.text !== "string") throw new Error("groq asr: unexpected response");
  const raw = d.duration ?? d.usage?.duration ?? d.usage?.audio_seconds;
  const secs = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
  return { text: d.text, audioSeconds: secs, model: ASR_MODEL };
}

export async function groqTranscribeWithUsage(
  audio: Buffer,
  filename: string,
  opts?: { timeoutMs?: number }
): Promise<GroqTranscription> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)]), filename);
  form.append("model", ASR_MODEL);
  form.append("language", "bn");
  // verbose_json is what carries the provider-measured duration;
  // plain json returns text only and duration would stay unknown.
  form.append("response_format", "verbose_json");
  const res = await fetch(`${base()}/openai/v1/audio/transcriptions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    },
    body: form,
    signal: AbortSignal.timeout(opts?.timeoutMs ?? GROQ_ASR_TIMEOUT_MS),
  });
  if (!res.ok) throw new GroqError(classifyGroqStatus(res.status), res.status, `groq asr ${res.status}`);
  return parseTranscriptionResponse(await res.json());
}

export async function groqTranscribe(
  audio: Buffer,
  filename: string,
  opts?: { timeoutMs?: number }
): Promise<string> {
  return (await groqTranscribeWithUsage(audio, filename, opts)).text;
}

export async function groqChat(messages:{role:string;content:string}[],opts?:{timeoutMs?:number;temperature?:number}):Promise<string>{return (await groqChatWithUsage(messages,opts)).text;}
