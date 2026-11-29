// Twilio voice calls, server-only. Plain fetch + Basic auth against the
// Twilio REST API — no Twilio SDK dependency. No credential is ever
// hardcoded: everything comes from the environment, and without it the
// call routes answer 503 instead of pretending a call happened.
import { createHmac } from "node:crypto";

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

export function twilioConfig(): TwilioConfig | null {
  const accountSid = process.env.TWILIO_ACCOUNT_SID ?? "";
  const authToken = process.env.TWILIO_AUTH_TOKEN ?? "";
  const fromNumber = process.env.TWILIO_PHONE_NUMBER ?? "";
  if (!accountSid || !authToken || !fromNumber) return null;
  return { accountSid, authToken, fromNumber };
}

export function twilioConfigured(): boolean {
  return twilioConfig() !== null;
}

/** Bangladeshi shop numbers are stored as 017…, 88017… or +88017….
 *  Twilio needs E.164: +88017…. Returns null when the number is unusable. */
export function toE164BD(phone: string): string | null {
  const digits = phone.replace(/[\s\-()]/g, "");
  if (digits.startsWith("+8801") && digits.length === 14) return digits;
  if (digits.startsWith("8801") && digits.length === 13) return "+" + digits;
  if (digits.startsWith("01") && digits.length === 11) return "+880" + digits.slice(1);
  return null;
}

/** The deployed public URL Twilio must reach (TwiML + audio + status).
 *  NEXT_PUBLIC_APP_URL wins; otherwise the request's own origin is used
 *  (works on the deployed host, useless on localhost — Twilio cannot
 *  reach a laptop). */
export function appBaseUrl(req: Request): string {
  const env = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  if (env) return env;
  return new URL(req.url).origin;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function twimlDoc(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

function playOrSay(audioUrl: string | null, sayText: string): string {
  return audioUrl
    ? `<Play>${escapeXml(audioUrl)}</Play>`
    : `<Say language="bn-BD">${escapeXml(sayText)}</Say>`;
}

function gatherBlock(actionUrl: string): string {
  return (
    `<Gather input="speech" language="bn-BD" speechTimeout="auto" action="${escapeXml(actionUrl)}" method="POST">` +
    `<Say language="bn-BD">আপনার উত্তর শুনছি।</Say></Gather>` +
    `<Say language="bn-BD">শুনতে পেলাম না। পরে আবার চেষ্টা করব। ধন্যবাদ।</Say><Hangup/>`
  );
}

/** First turn: play the greeting (or speak it when no audio file
 *  exists), then listen. The Gather posts the retailer's speech back
 *  to `actionUrl`. */
export function buildGreetingTwiml(audioUrl: string | null, sayText: string, actionUrl: string): string {
  return twimlDoc(playOrSay(audioUrl, sayText) + gatherBlock(actionUrl));
}

/** Later turn: play the reply (or speak it), then listen again. */
export function buildTurnTwiml(audioUrl: string | null, sayText: string, actionUrl: string): string {
  return twimlDoc(playOrSay(audioUrl, sayText) + gatherBlock(actionUrl));
}

/** The public WebSocket URL of the Media Streams bridge
 *  (server/media-bridge.mjs), e.g. wss://host:8080/media. Null when the
 *  bridge is not configured — live media streaming is then a clean 503,
 *  never a pretend call. */
export function mediaStreamUrl(): string | null {
  const url = (process.env.MEDIA_STREAM_URL ?? "").trim();
  return url || null;
}

/** TwiML for a live-duplex call: instead of the Gather loop, Twilio
 *  opens a Media Stream to the bridge, which talks and listens over the
 *  WebSocket in real time. When a stream token is given it is passed as
 *  a <Parameter> — the bridge verifies it against the token minted for
 *  this call at outbound time and closes the socket on mismatch, so a
 *  bare CallSid alone can never impersonate Twilio (see
 *  server/media-bridge.mjs). No token means no parameter, and the bridge
 *  rejects the stream. */
export function buildMediaTwiml(streamUrl: string, streamToken?: string | null): string {
  const param = streamToken
    ? `<Parameter name="streamToken" value="${escapeXml(streamToken)}"/>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Stream url="${escapeXml(streamUrl)}">${param}</Stream></Response>`;
}

/** End of call: play a closing line, then hang up. */
export function buildClosingTwiml(audioUrl: string | null, fallbackText: string): string {
  const play = audioUrl ? `<Play>${escapeXml(audioUrl)}</Play>` : `<Say language="bn-BD">${escapeXml(fallbackText)}</Say>`;
  return twimlDoc(play + `<Hangup/>`);
}

/** Place an outbound call. Returns Twilio's Call SID and status.
 *  Throws on any Twilio error — the caller turns it into a 502. */
export async function placeCall(
  cfg: TwilioConfig,
  to: string,
  twimlUrl: string,
  statusCallbackUrl: string
): Promise<{ sid: string; status: string }> {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${cfg.accountSid}/Calls.json`;
  const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString("base64");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      To: to,
      From: cfg.fromNumber,
      Url: twimlUrl,
      Method: "POST",
      StatusCallback: statusCallbackUrl,
      StatusCallbackMethod: "POST",
      StatusCallbackEvent: "initiated ringing answered completed",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Twilio call failed (${res.status}): ${data?.message ?? "unknown error"}` +
        (data?.code ? ` [code ${data.code}]` : "")
    );
  }
  if (typeof data?.sid !== "string") throw new Error("Twilio call failed: no Call SID returned");
  return { sid: data.sid, status: typeof data?.status === "string" ? data.status : "queued" };
}

// Twilio signs every webhook with HMAC-SHA1 of the full URL plus the
// sorted POST parameters, base64-encoded in the X-Twilio-Signature
// header. Validate it on every webhook. When Twilio is configured, a
// missing or invalid signature is a forgery — the request is refused.
// Only when Twilio is NOT configured at all (local development, no keys)
// is the check skipped, because there is no auth token to check against.
// A missing header must NEVER pass when keys are set: anyone could fake
// a call turn and lock promises or open disputes just by omitting it.
export function validateTwilioSignature(url: string, params: Record<string, string>, signature: string | null): boolean {
  const cfg = twilioConfig();
  if (!cfg) return true;
  if (!signature) return false;
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  const expected = createHmac("sha1", cfg.authToken).update(data).digest("base64");
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
