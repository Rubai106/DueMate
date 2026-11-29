// Groq access for the live call. The API key is read from the GROQ_API_KEY
// environment variable (set it in .env — never commit a real key).
// Models verified live on this account 2026-11-29: chat openai/gpt-oss-120b,
// transcription whisper-large-v3 (the llama models are not on this account).

const CHAT_MODEL = "openai/gpt-oss-120b";
const ASR_MODEL = "whisper-large-v3";

function apiKey(): string {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");
  return key;
}

export async function groqChat(messages: { role: string; content: string }[]): Promise<string> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    },
    body: JSON.stringify({ model: CHAT_MODEL, messages, temperature: 0.4 }),
  });
  if (!res.ok) throw new Error(`groq chat ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new Error("groq chat: unexpected response");
  return text;
}

export async function groqTranscribe(audio: Buffer, filename: string): Promise<string> {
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
  });
  if (!res.ok) throw new Error(`groq asr ${res.status}`);
  const data = await res.json();
  if (typeof data?.text !== "string") throw new Error("groq asr: unexpected response");
  return data.text;
}
