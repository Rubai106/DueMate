// Groq access for the live call. The API key is read from the GROQ_API_KEY
// environment variable (set it in .env — never commit a real key).
// Models verified live on this account 2026-11-29: chat openai/gpt-oss-120b,
// transcription whisper-large-v3 (the llama models are not on this account).

const CHAT_MODEL = "openai/gpt-oss-120b";
const ASR_MODEL = "whisper-large-v3";

// v0.17.0, final transformation, audit F-02 — Groq timeouts: a hung
// provider must never hang a call turn or an ASR request forever.
// Chat gets ~30 s, transcription ~60 s (audio uploads are slower);
// the abort surfaces as a TimeoutError, which the callers' existing
// catch maps to 502 ("The AI line is unavailable right now." /
// "Could not hear that — try again."). The timeoutMs override exists
// so tests can prove the abort fires without waiting the full 30/60 s.
export const GROQ_CHAT_TIMEOUT_MS = 30_000;
export const GROQ_ASR_TIMEOUT_MS = 60_000;

function apiKey(): string {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");
  return key;
}

export async function groqChat(
  messages: { role: string; content: string }[],
  // v0.19.0, item B5 — temperature is overridable: the call
  // negotiation passes 0.2 (steady, not creative), everything else
  // keeps the 0.4 default.
  opts?: { timeoutMs?: number; temperature?: number }
): Promise<string> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    },
    body: JSON.stringify({ model: CHAT_MODEL, messages, temperature: opts?.temperature ?? 0.4 }),
    signal: AbortSignal.timeout(opts?.timeoutMs ?? GROQ_CHAT_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`groq chat ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new Error("groq chat: unexpected response");
  return text;
}

export async function groqTranscribe(
  audio: Buffer,
  filename: string,
  opts?: { timeoutMs?: number }
): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)]), filename);
  form.append("model", ASR_MODEL);
  form.append("language", "bn");
  form.append("response_format", "json");
  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    },
    body: form,
    signal: AbortSignal.timeout(opts?.timeoutMs ?? GROQ_ASR_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`groq asr ${res.status}`);
  const data = await res.json();
  if (typeof data?.text !== "string") throw new Error("groq asr: unexpected response");
  return data.text;
}
